package tr.com.cadviewer.config;

import java.time.Duration;
import java.util.Objects;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.retention")
public record RetentionProperties(
        boolean enabled,
        Duration sessionGrace,
        Duration shareGrace,
        Duration deletedProjectGrace,
        Duration inactiveCatalogGrace,
        Duration auditLogRetention) {
    public RetentionProperties {
        requirePositive("SESSION_RETENTION_GRACE", sessionGrace);
        requirePositive("SHARE_RETENTION_GRACE", shareGrace);
        requirePositive("DELETED_PROJECT_RETENTION", deletedProjectGrace);
        requirePositive("INACTIVE_CATALOG_RETENTION", inactiveCatalogGrace);
        requirePositive("AUDIT_LOG_RETENTION", auditLogRetention);
    }

    private static void requirePositive(String name, Duration value) {
        Duration duration = Objects.requireNonNull(value, name + " tanımlı olmalıdır.");
        if (duration.isZero() || duration.isNegative()) {
            throw new IllegalArgumentException(name + " sıfırdan büyük olmalıdır.");
        }
    }
}
