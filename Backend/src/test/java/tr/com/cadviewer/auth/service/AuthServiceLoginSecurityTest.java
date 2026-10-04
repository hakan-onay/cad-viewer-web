package tr.com.cadviewer.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.LockedException;

import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.auth.dto.LoginRequest;
import tr.com.cadviewer.jwt.JwtTokenService;
import tr.com.cadviewer.security.CurrentUserService;
import tr.com.cadviewer.security.LoginAttemptService;
import tr.com.cadviewer.user.UserAccountRepository;

class AuthServiceLoginSecurityTest {

    @Test
    void lockedAccountUsesTheSamePublicErrorAsInvalidCredentials() {
        UserAccountRepository users = mock(UserAccountRepository.class);
        AuthenticationManager authentication = mock(AuthenticationManager.class);
        LoginAttemptService attempts = mock(LoginAttemptService.class);
        AuditService audit = mock(AuditService.class);
        when(authentication.authenticate(any())).thenThrow(new LockedException("locked"));

        AuthService service = new AuthService(
                users,
                authentication,
                attempts,
                mock(JwtTokenService.class),
                mock(RefreshTokenService.class),
                mock(CurrentUserService.class),
                audit);

        BadCredentialsException error = assertThrows(
                BadCredentialsException.class,
                () -> service.login(
                        new LoginRequest("known-user", "Wrong!Password123", null),
                        "127.0.0.1",
                        "test"));

        assertEquals("Kullanıcı adı veya şifre hatalı.", error.getMessage());
        verify(audit).record(null, null, "LOGIN_LOCKED", false, "127.0.0.1", "Kilitli hesap denemesi.");
        verifyNoInteractions(users, attempts);
    }
}
