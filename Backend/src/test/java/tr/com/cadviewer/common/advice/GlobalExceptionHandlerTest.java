package tr.com.cadviewer.common.advice;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.CredentialsExpiredException;

class GlobalExceptionHandlerTest {
    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    @Test
    void expiredOrReusedRefreshTokenReturnsUnauthorizedInsteadOfServerError() {
        var problem = handler.unauthorized(
                new CredentialsExpiredException("Yenileme belirteci geçersiz."), request());

        assertEquals(HttpStatus.UNAUTHORIZED.value(), problem.getStatus());
        assertEquals("Yenileme belirteci geçersiz.", problem.getDetail());
    }

    @Test
    void unexpectedErrorDoesNotExposeInternalExceptionMessage() {
        var problem = handler.unexpected(
                new IllegalStateException("jdbc:postgresql://secret-host/internal"), request());

        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR.value(), problem.getStatus());
        assertFalse(problem.getDetail().contains("secret-host"));
        assertEquals("/api/test", problem.getInstance().toString());
    }

    private static MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRequestURI("/api/test");
        return request;
    }
}
