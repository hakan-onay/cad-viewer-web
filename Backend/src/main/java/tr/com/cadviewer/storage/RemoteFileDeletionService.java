package tr.com.cadviewer.storage;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class RemoteFileDeletionService {
    private static final Logger log = LoggerFactory.getLogger(RemoteFileDeletionService.class);
    private final JdbcTemplate jdbc;
    private final ObjectStorage storage;
    private final StorageKeyLock locks;
    private final TransactionTemplate transactions;

    public RemoteFileDeletionService(JdbcTemplate jdbc, ObjectStorage storage, StorageKeyLock locks,
            PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.locks = locks;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public void enqueue(String storageKey) {
        if (storageKey == null || storageKey.isBlank()) {
            return;
        }
        jdbc.update("""
                insert into remote_file_deletions(storage_key, created_at, next_attempt_at, attempt_count)
                values (?, current_timestamp, current_timestamp, 0)
                on conflict (storage_key) do nothing
                """, storageKey);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void enqueueForRetry(String storageKey) {
        enqueue(storageKey);
    }

    @Scheduled(initialDelayString = "${app.storage.ftp.cleanup-initial-delay:PT30S}",
            fixedDelayString = "${app.storage.ftp.cleanup-interval:PT5M}")
    public void deleteQueuedFiles() {
        List<PendingDeletion> pending = jdbc.query("""
                select storage_key, attempt_count
                  from remote_file_deletions
                 where next_attempt_at <= current_timestamp
                 order by created_at
                 limit 100
                """, (row, index) -> new PendingDeletion(row.getString(1), row.getInt(2)));

        for (PendingDeletion item : pending) {
            transactions.executeWithoutResult(status -> deleteOne(item));
        }
    }

    private void deleteOne(PendingDeletion item) {
        locks.lock(item.storageKey());
        if (isReferenced(item.storageKey())) {
            jdbc.update("delete from remote_file_deletions where storage_key = ?", item.storageKey());
            return;
        }
        try {
            storage.delete(item.storageKey());
            jdbc.update("delete from remote_file_deletions where storage_key = ?", item.storageKey());
        } catch (RuntimeException error) {
            int nextAttempt = item.attemptCount() + 1;
            long delaySeconds = Math.min(3600, 30L << Math.min(nextAttempt, 7));
            jdbc.update("""
                    update remote_file_deletions
                       set attempt_count = ?, next_attempt_at = ?, last_error = ?
                     where storage_key = ?
                    """, nextAttempt, Timestamp.from(Instant.now().plus(Duration.ofSeconds(delaySeconds))),
                    safeMessage(error), item.storageKey());
            log.warn("FTP dosya silme işlemi daha sonra yeniden denenecek. key={}, attempt={}",
                    item.storageKey(), nextAttempt);
        }
    }

    private boolean isReferenced(String storageKey) {
        Boolean referenced = jdbc.queryForObject("""
                select exists(select 1 from cad_file_blobs where storage_key = ?)
                    or exists(select 1 from companies where logo_storage_key = ?)
                    or exists(select 1 from company_sponsors where image_storage_key = ?)
                """, Boolean.class, storageKey, storageKey, storageKey);
        return Boolean.TRUE.equals(referenced);
    }

    private static String safeMessage(RuntimeException error) {
        String message = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
        return message.length() > 500 ? message.substring(0, 500) : message;
    }

    private record PendingDeletion(String storageKey, int attemptCount) {
    }
}
