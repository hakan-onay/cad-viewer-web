package tr.com.cadviewer.config;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import java.time.Duration;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import tr.com.cadviewer.security.AccountStatusFilter;

class SecurityConfigurationUnitTest {
    private final SecurityConfiguration configuration = new SecurityConfiguration();

    @Test
    void passwordEncoderUsesSaltAndNeverStoresPlainText() {
        var encoder = configuration.passwordEncoder();
        String first = encoder.encode("Guclu!Parola123");
        String second = encoder.encode("Guclu!Parola123");

        assertNotEquals("Guclu!Parola123", first);
        assertNotEquals(first, second);
        assertTrue(encoder.matches("Guclu!Parola123", first));
        assertFalse(encoder.matches("yanlis", first));
    }

    @Test
    void corsAllowsOnlyConfiguredOriginsAndCredentials() {
        var source = configuration.corsConfigurationSource(properties());
        MockHttpServletRequest request = new MockHttpServletRequest("OPTIONS", "/api/projects");
        var cors = source.getCorsConfiguration(request);

        assertNotNull(cors);
        assertEquals(List.of("https://cad.example.com"), cors.getAllowedOrigins());
        assertFalse(cors.getAllowedOrigins().contains("*"));
        assertEquals(Boolean.TRUE, cors.getAllowCredentials());
        assertTrue(cors.getAllowedHeaders().contains(HttpHeaders.AUTHORIZATION));
        assertTrue(cors.getAllowedHeaders().contains("X-XSRF-TOKEN"));
        assertTrue(cors.getExposedHeaders().contains("X-Correlation-ID"));
    }

    @Test
    void accountStatusFilterIsNotRegisteredTwiceByServletContainer() {
        AccountStatusFilter filter = mock(AccountStatusFilter.class);
        var registration = configuration.accountStatusFilterRegistration(filter);

        assertSame(filter, registration.getFilter());
        assertFalse(registration.isEnabled());
    }

    private static SecurityProperties properties() {
        return new SecurityProperties("issuer", "audience",
                Base64.getEncoder().encodeToString(new byte[64]), Duration.ofMinutes(10),
                Duration.ofDays(30), "cad_refresh", true, List.of("https://cad.example.com"),
                8, Duration.ofMinutes(15), true, true, false, "");
    }
}
