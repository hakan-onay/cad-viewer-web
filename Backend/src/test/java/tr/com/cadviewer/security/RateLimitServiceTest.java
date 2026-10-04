package tr.com.cadviewer.security;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.time.Duration;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import tr.com.cadviewer.common.exception.RateLimitExceededException;
import tr.com.cadviewer.config.SecurityProperties;

class RateLimitServiceTest {
    @Test
    void disabledLimiterNeverTouchesRedis() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        new RateLimitService(redis, properties(false, true)).checkLogin("login:test");
        verifyNoInteractions(redis);
    }

    @Test
    void blocksRequestAfterTwentyAttempts() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> values = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(values);
        when(values.increment(anyString())).thenReturn(21L);

        assertThrows(RateLimitExceededException.class,
                () -> new RateLimitService(redis, properties(true, true)).checkLogin("login:test"));
    }

    @Test
    void failsClosedWhenRedisIsUnavailableInProductionMode() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenThrow(new IllegalStateException("redis down"));

        assertThrows(RateLimitExceededException.class,
                () -> new RateLimitService(redis, properties(true, true)).checkLogin("login:test"));
    }

    @Test
    void boundedLocalFallbackStillLimitsWhenFailClosedIsDisabled() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenThrow(new IllegalStateException("redis down"));
        RateLimitService service = new RateLimitService(redis, properties(true, false));

        for (int attempt = 0; attempt < 20; attempt++)
            service.checkLogin("login:test");
        assertThrows(RateLimitExceededException.class, () -> service.checkLogin("login:test"));
    }

    @Test
    void javaHashCodeCollisionsUseDifferentRedisKeys() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> values = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(values);
        when(values.increment(anyString())).thenReturn(1L);
        RateLimitService service = new RateLimitService(redis, properties(true, true));

        // "Aa" ve "BB" Java String.hashCode() için bilinçli bir çakışmadır.
        service.checkLogin("Aa");
        service.checkLogin("BB");

        var keys = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(values, times(2)).increment(keys.capture());
        assertNotEquals(keys.getAllValues().get(0), keys.getAllValues().get(1));
        assertFalse(keys.getAllValues().get(0).contains("Aa"));
    }

    private static SecurityProperties properties(boolean enabled, boolean failClosed) {
        return new SecurityProperties("issuer", "audience",
                Base64.getEncoder().encodeToString(new byte[64]), Duration.ofMinutes(10),
                Duration.ofDays(30), "cad_refresh", false, List.of("http://localhost:8080"),
                8, Duration.ofMinutes(15), enabled, failClosed, false, "");
    }
}
