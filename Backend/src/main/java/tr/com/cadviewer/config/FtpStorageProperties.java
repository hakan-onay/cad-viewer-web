package tr.com.cadviewer.config;

import java.time.Duration;
import java.util.Objects;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.storage.ftp")
public record FtpStorageProperties(
        String host,
        int port,
        String username,
        String password,
        String basePath,
        boolean tlsEnabled,
        boolean implicitTls,
        boolean passiveMode,
        boolean allowPlaintext,
        Duration connectTimeout,
        Duration dataTimeout,
        boolean legacyMigrationEnabled,
        int migrationBatchSize) {

    public FtpStorageProperties {
        host = required("FTP_HOST", host, 255);
        username = required("FTP_USERNAME", username, 255);
        password = required("FTP_PASSWORD", password, 1024);
        basePath = normalizeBasePath(basePath);

        if (port < 1 || port > 65_535) {
            throw new IllegalArgumentException("FTP_PORT 1-65535 arasında olmalıdır.");
        }
        if (implicitTls && !tlsEnabled) {
            throw new IllegalArgumentException("FTP_TLS_IMPLICIT yalnız TLS açıkken kullanılabilir.");
        }
        if (!tlsEnabled && !allowPlaintext) {
            throw new IllegalArgumentException(
                    "Düz FTP parolayı ve dosyayı şifrelemez. FTPS kullanın veya FTP_ALLOW_PLAINTEXT=true ile riski açıkça kabul edin.");
        }

        connectTimeout = positive("FTP_CONNECT_TIMEOUT", connectTimeout);
        dataTimeout = positive("FTP_DATA_TIMEOUT", dataTimeout);
        if (connectTimeout.compareTo(Duration.ofMinutes(2)) > 0) {
            throw new IllegalArgumentException("FTP_CONNECT_TIMEOUT en fazla 2 dakika olabilir.");
        }
        if (dataTimeout.compareTo(Duration.ofMinutes(30)) > 0) {
            throw new IllegalArgumentException("FTP_DATA_TIMEOUT en fazla 30 dakika olabilir.");
        }
        if (migrationBatchSize < 1 || migrationBatchSize > 100) {
            throw new IllegalArgumentException("FTP_MIGRATION_BATCH_SIZE 1-100 arasında olmalıdır.");
        }
    }

    @Override
    public String toString() {
        return "FtpStorageProperties[host=" + host + ", port=" + port
                + ", username=<redacted>, password=<redacted>, basePath=" + basePath
                + ", tlsEnabled=" + tlsEnabled + ", implicitTls=" + implicitTls
                + ", passiveMode=" + passiveMode + ", allowPlaintext=" + allowPlaintext
                + ", connectTimeout=" + connectTimeout + ", dataTimeout=" + dataTimeout
                + ", legacyMigrationEnabled=" + legacyMigrationEnabled
                + ", migrationBatchSize=" + migrationBatchSize + "]";
    }

    private static String required(String name, String value, int maxLength) {
        String normalized = value == null ? "" : value.trim();
        if (normalized.isBlank() || normalized.length() > maxLength
                || normalized.chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException(name + " tanımlı ve geçerli olmalıdır.");
        }
        return normalized;
    }

    private static Duration positive(String name, Duration value) {
        Duration duration = Objects.requireNonNull(value, name + " tanımlı olmalıdır.");
        if (duration.isZero() || duration.isNegative()) {
            throw new IllegalArgumentException(name + " sıfırdan büyük olmalıdır.");
        }
        return duration;
    }

    private static String normalizeBasePath(String value) {
        String normalized = value == null ? "" : value.trim().replace('\\', '/');
        normalized = normalized.replaceAll("^/+|/+$", "");
        if (normalized.isBlank() || normalized.length() > 300 || normalized.contains("..")
                || normalized.contains("//") || !normalized.matches("[A-Za-z0-9._/-]+")) {
            throw new IllegalArgumentException("FTP_BASE_PATH güvenli ve göreli bir klasör yolu olmalıdır.");
        }
        return normalized;
    }
}
