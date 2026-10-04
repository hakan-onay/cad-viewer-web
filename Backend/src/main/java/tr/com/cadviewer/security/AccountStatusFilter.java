package tr.com.cadviewer.security;

import java.io.IOException;
import java.util.Set;
import java.util.UUID;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tr.com.cadviewer.user.UserAccountRepository;

@Component
public class AccountStatusFilter extends OncePerRequestFilter {
    /**
     * Geçici şifreyle açılan oturumun kullanabileceği tek uç kümesi. Kullanıcı
     * kendi şifresini belirlemeden başka hiçbir veriye erişemez; bu sayede
     * "geçici şifreyle sürekli giriş" durumu mümkün olmaz.
     */
    private static final Set<String> TEMPORARY_PASSWORD_ALLOWED = Set.of(
            "/api/profile",
            "/api/profile/password",
            "/api/auth/me",
            "/api/auth/csrf",
            "/api/auth/refresh",
            "/api/auth/logout");

    private final UserAccountRepository users;
    private final RestAuthenticationEntryPoint entryPoint;

    public AccountStatusFilter(UserAccountRepository users, RestAuthenticationEntryPoint entryPoint) {
        this.users = users;
        this.entryPoint = entryPoint;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof Jwt jwt)) {
            chain.doFilter(request, response);
            return;
        }

        AccountAccessView user;
        try {
            UUID userId = UUID.fromString(jwt.getSubject());
            user = users.findAccessView(userId).orElse(null);
        } catch (IllegalArgumentException error) {
            user = null;
        }

        String tokenCompany = jwt.getClaimAsString("companyId");
        if (user == null || user.deleted() || !user.enabled() || !user.companyActive()
                || !user.companyId().toString().equals(tokenCompany)
                || !user.username().equals(jwt.getClaimAsString("username"))
                || !user.role().name().equals(jwt.getClaimAsString("role"))
                || !versionMatches(jwt.getClaim("userAuthVersion"), user.userAuthVersion())
                || !versionMatches(jwt.getClaim("companyAuthVersion"), user.companyAuthVersion())) {
            entryPoint.commence(request, response,
                    new BadCredentialsException("Hesap veya şirket erişimi kapatılmış."));
            return;
        }

        if (user.mustChangePassword() && !isTemporaryPasswordAllowed(request)) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/problem+json;charset=UTF-8");
            response.getWriter().write("""
                    {"type":"about:blank","title":"Şifre değişimi gerekli","status":403,\
                    "code":"PASSWORD_CHANGE_REQUIRED",\
                    "detail":"Geçici şifreyle giriş yaptınız. Devam etmek için yeni şifrenizi belirleyin."}""");
            return;
        }

        chain.doFilter(request, response);
    }

    private static boolean isTemporaryPasswordAllowed(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (path == null) return false;
        String contextPath = request.getContextPath();
        if (contextPath != null && !contextPath.isEmpty() && path.startsWith(contextPath))
            path = path.substring(contextPath.length());
        if (path.length() > 1 && path.endsWith("/")) path = path.substring(0, path.length() - 1);
        return TEMPORARY_PASSWORD_ALLOWED.contains(path);
    }

    private static boolean versionMatches(Object claim, long expected) {
        return claim instanceof Number number && number.longValue() == expected;
    }
}
