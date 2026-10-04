package tr.com.cadviewer.auth.service;

import java.util.Objects;
import org.springframework.security.authentication.*;
import org.springframework.security.core.AuthenticationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.auth.dto.*;
import tr.com.cadviewer.common.exception.*;
import tr.com.cadviewer.jwt.JwtTokenService;
import tr.com.cadviewer.security.*;
import tr.com.cadviewer.user.*;

@Service
public class AuthService {
    private final UserAccountRepository users;
    private final AuthenticationManager auth;
    private final LoginAttemptService attempts;
    private final JwtTokenService jwt;
    private final RefreshTokenService refresh;
    private final CurrentUserService current;
    private final AuditService audit;

    public AuthService(UserAccountRepository u, AuthenticationManager a,
            LoginAttemptService l, JwtTokenService j, RefreshTokenService r, CurrentUserService cu, AuditService au) {
        users = u;
        auth = a;
        attempts = l;
        jwt = j;
        refresh = r;
        current = cu;
        audit = au;
    }

    @Transactional
    public AuthSession login(LoginRequest r, String ip, String agent) {
        String username = UserAccount.normalizeUsername(r.username());
        try {
            auth.authenticate(UsernamePasswordAuthenticationToken.unauthenticated(username, r.password()));
        } catch (LockedException e) {
            audit.record(null, null, "LOGIN_LOCKED", false, ip, "Kilitli hesap denemesi.");
            // Kilitli hesabı farklı HTTP kodu/mesajıyla açığa çıkarmak kullanıcı adı
            // doğrulamasına izin verir. Kilit DB tarafında aynen sürer; istemci her
            // kimlik doğrulama hatasında aynı genel yanıtı görür.
            throw new BadCredentialsException("Kullanıcı adı veya şifre hatalı.");
        } catch (AuthenticationException e) {
            attempts.recordFailure(username);
            audit.record(null, null, "LOGIN_FAILED", false, ip, "Geçersiz kimlik bilgisi.");
            throw new BadCredentialsException("Kullanıcı adı veya şifre hatalı.");
        }
        UserAccount u = users.findByUsernameNormalized(username)
                .orElseThrow(() -> new BadCredentialsException("Kullanıcı adı veya şifre hatalı."));
        u.loginSuccess();
        AuthSession s = session(u, ip, agent);
        audit.record(u.getCompany().getId(), u.getId(), "LOGIN_SUCCESS", true, ip, "Oturum açıldı.");
        return s;
    }

    @Transactional(noRollbackFor = CredentialsExpiredException.class)
    public AuthSession refresh(String raw, String ip, String agent) {
        var rotation = refresh.rotate(Objects.requireNonNullElse(raw, ""), ip, agent);
        var access = jwt.issue(rotation.user());
        return new AuthSession(AuthResponse.of(access.value(), access.expiresAt(), rotation.user()),
                rotation.replacement().rawValue());
    }

    @Transactional(readOnly = true)
    public MeResponse me() {
        var p = current.require();
        UserAccount u = users.findWithCompanyById(p.userId())
                .orElseThrow(() -> new ResourceNotFoundException("Kullanıcı bulunamadı."));
        return new MeResponse(UserView.from(u), CompanyView.from(u.getCompany()));
    }

    public void logout(String raw, String ip) {
        refresh.revoke(raw);
        audit.record(null, null, "LOGOUT", true, ip, "Oturum kapatıldı.");
    }

    private AuthSession session(UserAccount u, String ip, String agent) {
        var a = jwt.issue(u);
        var r = refresh.issue(u, ip, agent);
        return new AuthSession(AuthResponse.of(a.value(), a.expiresAt(), u), r.rawValue());
    }

    public record AuthSession(AuthResponse response, String refreshToken) {
    }

    public record MeResponse(UserView user, CompanyView company) {
    }
}
