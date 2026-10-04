package tr.com.cadviewer.common.web;

import static org.junit.jupiter.api.Assertions.*;

import jakarta.servlet.ServletException;
import java.io.IOException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.*;

class RequestCorrelationFilterTest {
    private final RequestCorrelationFilter filter = new RequestCorrelationFilter();

    @Test
    void preservesSafeClientCorrelationId() throws ServletException, IOException {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/test");
        request.addHeader("X-Correlation-ID", "request_12345678");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, new MockFilterChain());

        assertEquals("request_12345678", response.getHeader("X-Correlation-ID"));
    }

    @Test
    void rejectsHeaderInjectionAndGeneratesSafeId() throws ServletException, IOException {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/test");
        request.addHeader("X-Correlation-ID", "bad\r\nInjected: true");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, new MockFilterChain());

        String generated = response.getHeader("X-Correlation-ID");
        assertNotNull(generated);
        assertTrue(generated.matches("[A-Za-z0-9._-]{8,80}"));
        assertFalse(generated.contains("\r"));
        assertFalse(generated.contains("\n"));
    }
}
