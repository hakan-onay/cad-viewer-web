package tr.com.cadviewer.storage;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** FTP anahtarı yükleme/silme yarışını transaction süresince seri hâle getirir. */
@Component
public class StorageKeyLock {
    private final JdbcTemplate jdbc;

    public StorageKeyLock(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void lock(String storageKey) {
        jdbc.query(
                "select pg_advisory_xact_lock(hashtextextended(?, 0))",
                statement -> statement.setString(1, storageKey),
                result -> {
                    // Transaction-scoped kilidin sonucunu tüketmek yeterlidir.
                });
    }
}
