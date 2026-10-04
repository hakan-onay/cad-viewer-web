package tr.com.cadviewer.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertFalse;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class FtpStoragePropertiesTest {

    @Test
    void secureConfigurationNormalizesBasePath() {
        FtpStorageProperties properties = properties(true, false, false, "/tenant/cad/");

        assertEquals("tenant/cad", properties.basePath());
        assertEquals(Duration.ofSeconds(10), properties.connectTimeout());
    }

    @Test
    void plaintextRequiresExplicitAcknowledgement() {
        assertThrows(IllegalArgumentException.class,
                () -> properties(false, false, false, "cad-viewer"));
    }

    @Test
    void implicitModeRequiresTls() {
        assertThrows(IllegalArgumentException.class,
                () -> properties(false, true, true, "cad-viewer"));
    }

    @Test
    void credentialsRejectControlCharacters() {
        assertThrows(IllegalArgumentException.class, () -> new FtpStorageProperties(
                "ftp.example.com", 21, "cad\r\nDELE /", "secret", "cad-viewer",
                true, false, true, false, Duration.ofSeconds(10), Duration.ofMinutes(10), true, 5));
    }

    @Test
    void stringRepresentationNeverLeaksCredentials() {
        FtpStorageProperties properties = properties(true, false, false, "cad-viewer");

        assertFalse(properties.toString().contains("cadviewer"));
        assertFalse(properties.toString().contains("secret"));
    }

    private static FtpStorageProperties properties(boolean tls, boolean implicit,
            boolean allowPlaintext, String basePath) {
        return new FtpStorageProperties("ftp.example.com", 21, "cadviewer", "secret", basePath,
                tls, implicit, true, allowPlaintext, Duration.ofSeconds(10), Duration.ofMinutes(10), true, 5);
    }
}
