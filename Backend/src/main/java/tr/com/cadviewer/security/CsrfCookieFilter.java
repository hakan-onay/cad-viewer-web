package tr.com.cadviewer.security;

import java.io.IOException;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.filter.OncePerRequestFilter;

public class CsrfCookieFilter extends OncePerRequestFilter {
    protected void doFilterInternal(HttpServletRequest r, HttpServletResponse s, FilterChain c)
            throws ServletException, IOException {
        CsrfToken t = (CsrfToken) r.getAttribute(CsrfToken.class.getName());
        if (t != null)
            t.getToken();
        c.doFilter(r, s);
    }
}
