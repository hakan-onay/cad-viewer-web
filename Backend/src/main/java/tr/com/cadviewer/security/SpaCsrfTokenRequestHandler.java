package tr.com.cadviewer.security;

import java.util.function.Supplier;
import jakarta.servlet.http.*;
import org.springframework.security.web.csrf.*;

public class SpaCsrfTokenRequestHandler implements CsrfTokenRequestHandler {
    private final CsrfTokenRequestHandler plain = new CsrfTokenRequestAttributeHandler();
    private final XorCsrfTokenRequestAttributeHandler xor = new XorCsrfTokenRequestAttributeHandler();

    public void handle(HttpServletRequest r, HttpServletResponse s, Supplier<CsrfToken> token) {
        xor.handle(r, s, token);
        token.get();
    }

    public String resolveCsrfTokenValue(HttpServletRequest r, CsrfToken token) {
        return r.getHeader(token.getHeaderName()) != null ? plain.resolveCsrfTokenValue(r, token)
                : xor.resolveCsrfTokenValue(r, token);
    }
}
