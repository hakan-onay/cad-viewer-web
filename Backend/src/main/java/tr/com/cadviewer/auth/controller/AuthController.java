package tr.com.cadviewer.auth.controller;

import java.time.Duration;
import java.util.*;
import jakarta.servlet.http.*;
import jakarta.validation.Valid;
import org.springframework.http.*;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;
import tr.com.cadviewer.auth.dto.*;
import tr.com.cadviewer.auth.service.AuthService;
import tr.com.cadviewer.config.SecurityProperties;
import tr.com.cadviewer.security.*;
import tr.com.cadviewer.user.UserAccount;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final AuthService auth;
    private final RateLimitService rate;
    private final TurnstileValidator captcha;
    private final SecurityProperties p;

    public AuthController(AuthService a, RateLimitService r, TurnstileValidator c, SecurityProperties p) {
        auth = a;
        rate = r;
        captcha = c;
        this.p = p;
    }

    @GetMapping("/csrf")
    public Map<String, String> csrf(CsrfToken t) {
        return Map.of("headerName", t.getHeaderName(), "token", t.getToken());
    }

    @PostMapping("/login")
    public ResponseEntity<AuthResponse> login(@Valid @RequestBody LoginRequest body, HttpServletRequest r) {
        String ip = ip(r);
        String username = UserAccount.normalizeUsername(body.username());
        // Hem tek kaynaktan çok hesaba, hem dağıtık kaynaklardan tek hesaba
        // yapılan parola denemelerini ayrı ve içerik göstermeyen sayaçlarla kes.
        rate.checkLogin("login:address:" + ip);
        rate.checkLogin("login:account:" + username);
        captcha.validate(body.captchaToken(), ip);
        return cookie(auth.login(body, ip, agent(r)));
    }

    @PostMapping("/refresh")
    public ResponseEntity<AuthResponse> refresh(HttpServletRequest r) {
        return cookie(auth.refresh(read(r), ip(r), agent(r)));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest r) {
        auth.logout(read(r), ip(r));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.SET_COOKIE, refreshCookie("", Duration.ZERO).toString())
                .build();
    }

    @GetMapping("/me")
    public AuthService.MeResponse me() {
        return auth.me();
    }

    private ResponseEntity<AuthResponse> cookie(AuthService.AuthSession s) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.SET_COOKIE, refreshCookie(s.refreshToken(), p.refreshTokenTtl()).toString())
                .body(s.response());
    }

    private ResponseCookie refreshCookie(String v, Duration age) {
        return ResponseCookie.from(p.refreshCookieName(), v).httpOnly(true).secure(p.secureCookie()).sameSite("Strict")
                .path("/api/auth").maxAge(age).build();
    }

    private String read(HttpServletRequest r) {
        return Arrays.stream(r.getCookies() == null ? new Cookie[0] : r.getCookies())
                .filter(c -> p.refreshCookieName().equals(c.getName())).map(Cookie::getValue).findFirst().orElse("");
    }

    private static String ip(HttpServletRequest r) {
        return r.getRemoteAddr() == null ? "unknown" : r.getRemoteAddr();
    }

    private static String agent(HttpServletRequest r) {
        return Objects.requireNonNullElse(r.getHeader(HttpHeaders.USER_AGENT), "");
    }
}
