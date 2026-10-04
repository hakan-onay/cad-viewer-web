package tr.com.cadviewer.storage;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class ManagedFileStorage {
    private static final Logger log = LoggerFactory.getLogger(ManagedFileStorage.class);
    private final ObjectStorage objects;
    private final RemoteFileDeletionService deletions;
    private final StorageKeyLock locks;

    public ManagedFileStorage(ObjectStorage objects, RemoteFileDeletionService deletions, StorageKeyLock locks) {
        this.objects = objects;
        this.deletions = deletions;
        this.locks = locks;
    }

    public String storeCad(UUID companyId, String sha256, CadFileFormat format,
            InputStream input, long size) {
        requireTransaction();
        String key = StorageKeyFactory.cad(companyId, sha256, format);
        locks.lock(key);
        boolean created = objects.put(key, input, size, sha256);
        if (created) {
            deleteOnRollback(key);
        }
        return key;
    }

    public String storeCompanyLogo(UUID companyId, byte[] bytes) {
        return storePng(StorageKeyFactory.companyLogo(companyId), bytes);
    }

    public String storeSponsor(UUID companyId, byte[] bytes) {
        return storePng(StorageKeyFactory.sponsor(companyId), bytes);
    }

    public String storeLegacyCompanyLogo(UUID companyId, byte[] bytes) {
        String hash = sha256(bytes);
        return storeDeterministicPng(StorageKeyFactory.legacyCompanyLogo(companyId, hash), bytes, hash);
    }

    public String storeLegacySponsor(UUID companyId, UUID sponsorId, byte[] bytes) {
        String hash = sha256(bytes);
        return storeDeterministicPng(StorageKeyFactory.legacySponsor(companyId, sponsorId, hash), bytes, hash);
    }

    public void stream(String key, OutputStream output) {
        objects.stream(key, output);
    }

    public byte[] readPng(String key, int maxBytes) {
        return objects.read(key, maxBytes);
    }

    /** Eski anahtar transaction ile birlikte kalıcı silme kuyruğuna girer. */
    public void retire(String key) {
        deletions.enqueue(key);
    }

    private String storePng(String key, byte[] bytes) {
        requireTransaction();
        locks.lock(key);
        boolean created = objects.put(key, new ByteArrayInputStream(bytes), bytes.length, sha256(bytes));
        if (!created) {
            throw new IllegalStateException("Yeni PNG anahtarı FTP deposunda zaten bulunuyor.");
        }
        deleteOnRollback(key);
        return key;
    }

    private String storeDeterministicPng(String key, byte[] bytes, String sha256) {
        requireTransaction();
        locks.lock(key);
        boolean created = objects.put(key, new ByteArrayInputStream(bytes), bytes.length, sha256);
        if (created) {
            deleteOnRollback(key);
        }
        return key;
    }

    private void deleteOnRollback(String key) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != TransactionSynchronization.STATUS_ROLLED_BACK) {
                    return;
                }
                try {
                    objects.delete(key);
                } catch (RuntimeException error) {
                    log.error("Geri alınan transaction sonrasında FTP dosyası temizlenemedi. key={}", key, error);
                    try {
                        deletions.enqueueForRetry(key);
                    } catch (RuntimeException queueError) {
                        log.error("Geri alma FTP temizliği kalıcı kuyruğa da yazılamadı. key={}", key, queueError);
                    }
                }
            }
        });
    }

    private static void requireTransaction() {
        if (!TransactionSynchronizationManager.isActualTransactionActive()
                || !TransactionSynchronizationManager.isSynchronizationActive()) {
            throw new IllegalStateException("Dosya yükleme işlemi aktif bir veritabanı transaction'ı gerektirir.");
        }
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }
}
