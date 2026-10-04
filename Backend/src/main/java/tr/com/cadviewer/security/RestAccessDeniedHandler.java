package tr.com.cadviewer.security;

import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import jakarta.servlet.http.*;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
public class RestAccessDeniedHandler implements AccessDeniedHandler {
    private final ObjectMapper json;

    public RestAccessDeniedHandler(ObjectMapper j) {
        json = j;
    }

    public void handle(HttpServletRequest r, HttpServletResponse s, AccessDeniedException e) throws IOException {
        s.setStatus(403);
        s.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(s.getOutputStream(), Map.of("title", "Erişim reddedildi", "status", 403, "detail",
                "Bu işlem için yetkiniz veya geçerli CSRF belirteciniz yok.", "timestamp", Instant.now().toString()));
    }
}
