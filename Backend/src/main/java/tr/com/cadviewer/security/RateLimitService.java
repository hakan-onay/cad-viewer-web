package tr.com.cadviewer.security;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.*;
import java.util.HexFormat;
import java.util.concurrent.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;
import tr.com.cadviewer.common.exception.RateLimitExceededException;
import tr.com.cadviewer.config.SecurityProperties;

@Service
public class RateLimitService {
    private static final int ACCOUNT_LIMIT = 20;
    private static final int ADDRESS_LIMIT = 100;
    private static final int MAX_FALLBACK_KEYS = 10_000;
    private static final Duration WINDOW = Duration.ofMinutes(15);
    private final StringRedisTemplate redis;
    private final SecurityProperties p;
    private final ConcurrentMap<String, Counter> fallback = new ConcurrentHashMap<>();

    public RateLimitService(StringRedisTemplate r, SecurityProperties p) {
        redis = r;
        this.p = p;
    }

    public void checkLogin(String key) {
        if (!p.rateLimitEnabled())
            return;
        int limit = key.startsWith("login:address:") ? ADDRESS_LIMIT : ACCOUNT_LIMIT;
        String safe = "cad:rate:" + sha256(key);
        try {
            Long count = redis.opsForValue().increment(safe);
            if (count != null && count == 1)
                redis.expire(safe, WINDOW);
            if (count != null && count > limit)
                throw new RateLimitExceededException("Çok fazla deneme yapıldı. 15 dakika sonra tekrar deneyin.");
        } catch (RateLimitExceededException e) {
            throw e;
        } catch (RuntimeException e) {
            if (p.rateLimitFailClosed())
                throw new RateLimitExceededException("Güvenlik doğrulaması geçici olarak kullanılamıyor.");
            Instant now = Instant.now();
            if (fallback.size() >= MAX_FALLBACK_KEYS && !fallback.containsKey(safe)) {
                fallback.entrySet().removeIf(entry -> !entry.getValue().expiresAt().isAfter(now));
                if (fallback.size() >= MAX_FALLBACK_KEYS)
                    throw new RateLimitExceededException("Güvenlik doğrulaması geçici olarak kullanılamıyor.");
            }
            Counter c = fallback.compute(safe,
                    (k, v) -> v == null || !v.expiresAt().isAfter(now)
                            ? new Counter(1, now.plus(WINDOW))
                            : new Counter(v.count + 1, v.expiresAt));
            if (c.count > limit)
                throw new RateLimitExceededException("Çok fazla deneme yapıldı. 15 dakika sonra tekrar deneyin.");
        }
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 kullanılamıyor.", impossible);
        }
    }

    private record Counter(int count, Instant expiresAt) {
    }
}
