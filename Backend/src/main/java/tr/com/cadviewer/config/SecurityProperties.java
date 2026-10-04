package tr.com.cadviewer.config;

import java.time.Duration;
import java.util.List;
import java.util.Objects;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.security")
public record SecurityProperties(String issuer, String audience, String jwtSecretBase64, Duration accessTokenTtl,
        Duration refreshTokenTtl, String refreshCookieName, boolean secureCookie, List<String> allowedOrigins,
        int loginMaxAttempts, Duration accountLockDuration, boolean rateLimitEnabled, boolean rateLimitFailClosed,
        boolean turnstileEnabled, String turnstileSecret) {
    public SecurityProperties {
        issuer = required("JWT_ISSUER", issuer);
        audience = required("JWT_AUDIENCE", audience);
        refreshCookieName = required("REFRESH_COOKIE_NAME", refreshCookieName);
        if (!refreshCookieName.matches("[A-Za-z0-9_-]{1,64}")) {
            throw new IllegalArgumentException("REFRESH_COOKIE_NAME geçersiz.");
        }

        accessTokenTtl = positive("ACCESS_TOKEN_TTL", accessTokenTtl);
        refreshTokenTtl = positive("REFRESH_TOKEN_TTL", refreshTokenTtl);
        if (refreshTokenTtl.compareTo(accessTokenTtl) <= 0) {
            throw new IllegalArgumentException("REFRESH_TOKEN_TTL, ACCESS_TOKEN_TTL değerinden uzun olmalıdır.");
        }
        accountLockDuration = positive("ACCOUNT_LOCK_DURATION", accountLockDuration);
        if (loginMaxAttempts < 1 || loginMaxAttempts > 100) {
            throw new IllegalArgumentException("LOGIN_MAX_ATTEMPTS 1-100 arasında olmalıdır.");
        }
        if (turnstileEnabled && (turnstileSecret == null || turnstileSecret.isBlank())) {
            throw new IllegalArgumentException("Turnstile etkinse TURNSTILE_SECRET zorunludur.");
        }
    }

    private static String required(String name, String value) {
        String normalized = Objects.requireNonNull(value, name + " tanımlı olmalıdır.").trim();
        if (normalized.isEmpty()) throw new IllegalArgumentException(name + " boş olamaz.");
        return normalized;
    }

    private static Duration positive(String name, Duration value) {
        Duration duration = Objects.requireNonNull(value, name + " tanımlı olmalıdır.");
        if (duration.isZero() || duration.isNegative()) {
            throw new IllegalArgumentException(name + " sıfırdan büyük olmalıdır.");
        }
        return duration;
    }
}
