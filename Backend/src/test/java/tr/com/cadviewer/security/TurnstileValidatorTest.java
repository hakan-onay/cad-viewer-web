package tr.com.cadviewer.security;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Duration;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import tr.com.cadviewer.common.exception.ForbiddenOperationException;
import tr.com.cadviewer.config.SecurityProperties;

class TurnstileValidatorTest {
    @Test
    void disabledValidationDoesNotRequireASecretOrToken() {
        assertDoesNotThrow(() -> new TurnstileValidator(properties(false, ""))
                .validate(null, "127.0.0.1"));
    }

    @Test
    void enabledValidationRejectsMissingServerSecret() {
        assertThrows(IllegalArgumentException.class,
                () -> new TurnstileValidator(properties(true, "")));
    }

    @Test
    void enabledValidationRejectsMissingAndOversizedClientTokensBeforeNetworkCall() {
        TurnstileValidator validator = new TurnstileValidator(properties(true, "server-secret"));

        assertThrows(ForbiddenOperationException.class,
                () -> validator.validate(" ", "127.0.0.1"));
        assertThrows(ForbiddenOperationException.class,
                () -> validator.validate("x".repeat(2049), "127.0.0.1"));
    }

    private static SecurityProperties properties(boolean enabled, String secret) {
        return new SecurityProperties("issuer", "audience",
                Base64.getEncoder().encodeToString(new byte[64]), Duration.ofMinutes(10),
                Duration.ofDays(30), "cad_refresh", false,
                List.of("http://localhost:8080"), 8, Duration.ofMinutes(15),
                true, true, enabled, secret);
    }
}
