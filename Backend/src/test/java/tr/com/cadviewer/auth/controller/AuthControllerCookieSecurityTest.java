package tr.com.cadviewer.auth.controller;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.time.Duration;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import tr.com.cadviewer.auth.dto.LoginRequest;
import tr.com.cadviewer.auth.service.AuthService;
import tr.com.cadviewer.config.SecurityProperties;
import tr.com.cadviewer.security.RateLimitService;
import tr.com.cadviewer.security.TurnstileValidator;

class AuthControllerCookieSecurityTest {
    @Test
    void loginLimitsBothSourceAddressAndNormalizedAccount() {
        AuthService auth = mock(AuthService.class);
        when(auth.login(any(), anyString(), anyString()))
                .thenReturn(new AuthService.AuthSession(null, "raw-refresh-value"));
        RateLimitService rate = mock(RateLimitService.class);
        AuthController controller = new AuthController(auth, rate,
                mock(TurnstileValidator.class), properties(false));
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("192.0.2.10");

        controller.login(new LoginRequest(" Test.User ", "Password!123", null), request);

        verify(rate).checkLogin("login:address:192.0.2.10");
        verify(rate).checkLogin("login:account:test.user");
    }

    @Test
    void loginRefreshCookieIsHttpOnlyStrictAndScopedToAuthApi() {
        AuthService auth = mock(AuthService.class);
        when(auth.login(any(), anyString(), anyString()))
                .thenReturn(new AuthService.AuthSession(null, "raw-refresh-value"));
        AuthController controller = controller(auth, properties(false));
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("127.0.0.1");
        request.addHeader(HttpHeaders.USER_AGENT, "JUnit");

        var response = controller.login(new LoginRequest("test.user", "Password!123", null), request);
        String cookie = response.getHeaders().getFirst(HttpHeaders.SET_COOKIE);

        assertNotNull(cookie);
        assertTrue(cookie.startsWith("cad_refresh=raw-refresh-value"));
        assertTrue(cookie.contains("HttpOnly"));
        assertTrue(cookie.contains("SameSite=Strict"));
        assertTrue(cookie.contains("Path=/api/auth"));
        assertFalse(cookie.contains("Secure"));
        assertEquals("no-store", response.getHeaders().getCacheControl());
    }

    @Test
    void productionCookieIsSecureAndLogoutExpiresIt() {
        AuthService auth = mock(AuthService.class);
        when(auth.login(any(), anyString(), anyString()))
                .thenReturn(new AuthService.AuthSession(null, "raw-refresh-value"));
        AuthController controller = controller(auth, properties(true));
        MockHttpServletRequest request = new MockHttpServletRequest();

        String loginCookie = controller.login(
                new LoginRequest("test.user", "Password!123", null), request)
                .getHeaders().getFirst(HttpHeaders.SET_COOKIE);
        var logoutResponse = controller.logout(request);
        String logoutCookie = logoutResponse.getHeaders().getFirst(HttpHeaders.SET_COOKIE);

        assertNotNull(loginCookie);
        assertTrue(loginCookie.contains("Secure"));
        assertNotNull(logoutCookie);
        assertTrue(logoutCookie.startsWith("cad_refresh="));
        assertTrue(logoutCookie.contains("Max-Age=0"));
        assertTrue(logoutCookie.contains("HttpOnly"));
        assertTrue(logoutCookie.contains("Secure"));
        assertTrue(logoutCookie.contains("SameSite=Strict"));
        assertEquals("no-store", logoutResponse.getHeaders().getCacheControl());
        verify(auth).logout("", "127.0.0.1");
    }

    private static AuthController controller(AuthService auth, SecurityProperties properties) {
        return new AuthController(auth, mock(RateLimitService.class),
                mock(TurnstileValidator.class), properties);
    }

    private static SecurityProperties properties(boolean secureCookie) {
        return new SecurityProperties("issuer", "audience",
                Base64.getEncoder().encodeToString(new byte[64]), Duration.ofMinutes(10),
                Duration.ofDays(30), "cad_refresh", secureCookie,
                List.of("http://localhost:8080"), 8, Duration.ofMinutes(15),
                true, true, false, "");
    }
}
