package tr.com.cadviewer.security;

import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import jakarta.servlet.http.*;
import org.springframework.http.MediaType;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
public class RestAuthenticationEntryPoint implements AuthenticationEntryPoint {
    private final ObjectMapper json;

    public RestAuthenticationEntryPoint(ObjectMapper j) {
        json = j;
    }

    public void commence(HttpServletRequest r, HttpServletResponse s, AuthenticationException e) throws IOException {
        s.setStatus(401);
        s.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(s.getOutputStream(), Map.of("title", "Oturum gerekli", "status", 401, "detail",
                "Bu işlem için geçerli oturum gerekli.", "timestamp", Instant.now().toString()));
    }
}
