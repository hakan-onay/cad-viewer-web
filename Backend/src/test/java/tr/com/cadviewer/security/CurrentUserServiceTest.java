package tr.com.cadviewer.security;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import tr.com.cadviewer.user.UserRole;

class CurrentUserServiceTest {
    private final CurrentUserService service = new CurrentUserService();

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void readsTenantIdentityOnlyFromVerifiedJwtPrincipal() {
        UUID userId = UUID.randomUUID();
        UUID companyId = UUID.randomUUID();
        Jwt jwt = new Jwt("signed-token", Instant.now(), Instant.now().plusSeconds(600),
                Map.of("alg", "HS512"), Map.of(
                        "sub", userId.toString(),
                        "companyId", companyId.toString(),
                        "username", "hakan",
                        "role", "COMPANY_ADMIN"));
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(jwt, List.of()));

        CurrentUser current = service.require();

        assertEquals(userId, current.userId());
        assertEquals(companyId, current.companyId());
        assertEquals("hakan", current.username());
        assertEquals(UserRole.COMPANY_ADMIN, current.role());
    }

    @Test
    void rejectsMissingAndNonJwtAuthentication() {
        assertThrows(AuthenticationCredentialsNotFoundException.class, service::require);

        SecurityContextHolder.getContext().setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated("user", "password", List.of()));
        assertThrows(AuthenticationCredentialsNotFoundException.class, service::require);
    }
}
