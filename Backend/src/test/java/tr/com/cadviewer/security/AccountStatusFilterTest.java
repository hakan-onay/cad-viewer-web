package tr.com.cadviewer.security;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import tr.com.cadviewer.user.UserAccountRepository;
import tr.com.cadviewer.user.UserRole;

class AccountStatusFilterTest {
    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void blocksAccessImmediatelyWhenCompanyIsPassive() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID companyId = UUID.randomUUID();
        UserAccountRepository users = mock(UserAccountRepository.class);
        RestAuthenticationEntryPoint entry = mock(RestAuthenticationEntryPoint.class);
        var chain = mock(jakarta.servlet.FilterChain.class);
        when(users.findAccessView(userId)).thenReturn(Optional.of(
                new AccountAccessView(userId, companyId, "test.user", UserRole.USER,
                        0, 0, true, false, false, false)));
        authenticate(userId, companyId, UserRole.USER);

        new AccountStatusFilter(users, entry).doFilter(
                new MockHttpServletRequest("GET", "/api/projects"), new MockHttpServletResponse(), chain);

        verify(entry).commence(any(), any(), any());
        verifyNoInteractions(chain);
    }

    @Test
    void temporaryPasswordCanReachOnlyPasswordFlow() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID companyId = UUID.randomUUID();
        UserAccountRepository users = mock(UserAccountRepository.class);
        RestAuthenticationEntryPoint entry = mock(RestAuthenticationEntryPoint.class);
        when(users.findAccessView(userId)).thenReturn(Optional.of(
                new AccountAccessView(userId, companyId, "test.user", UserRole.USER,
                        0, 0, true, false, true, true)));
        authenticate(userId, companyId, UserRole.USER);
        AccountStatusFilter filter = new AccountStatusFilter(users, entry);

        var blockedChain = mock(jakarta.servlet.FilterChain.class);
        MockHttpServletResponse blocked = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET", "/api/projects"), blocked, blockedChain);
        assertEquals(403, blocked.getStatus());
        assertTrue(blocked.getContentAsString().contains("PASSWORD_CHANGE_REQUIRED"));
        verifyNoInteractions(blockedChain);

        var allowedChain = mock(jakarta.servlet.FilterChain.class);
        filter.doFilter(new MockHttpServletRequest("POST", "/api/profile/password"),
                new MockHttpServletResponse(), allowedChain);
        verify(allowedChain).doFilter(any(), any());
    }

    @Test
    void blocksAnExistingTokenAfterUsernameChanges() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID companyId = UUID.randomUUID();
        UserAccountRepository users = mock(UserAccountRepository.class);
        RestAuthenticationEntryPoint entry = mock(RestAuthenticationEntryPoint.class);
        var chain = mock(jakarta.servlet.FilterChain.class);
        when(users.findAccessView(userId)).thenReturn(Optional.of(
                new AccountAccessView(userId, companyId, "renamed.user", UserRole.USER,
                        0, 0, true, false, false, true)));
        authenticate(userId, companyId, UserRole.USER);

        new AccountStatusFilter(users, entry).doFilter(
                new MockHttpServletRequest("GET", "/api/projects"), new MockHttpServletResponse(), chain);

        verify(entry).commence(any(), any(), any());
        verifyNoInteractions(chain);
    }

    @Test
    void oldTokenDoesNotReviveAfterAccountOrCompanyIsReactivated() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID companyId = UUID.randomUUID();
        UserAccountRepository users = mock(UserAccountRepository.class);
        RestAuthenticationEntryPoint entry = mock(RestAuthenticationEntryPoint.class);
        var chain = mock(jakarta.servlet.FilterChain.class);
        when(users.findAccessView(userId)).thenReturn(Optional.of(
                new AccountAccessView(userId, companyId, "test.user", UserRole.USER,
                        1, 1, true, false, false, true)));
        authenticate(userId, companyId, UserRole.USER);

        new AccountStatusFilter(users, entry).doFilter(
                new MockHttpServletRequest("GET", "/api/projects"), new MockHttpServletResponse(), chain);

        verify(entry).commence(any(), any(), any());
        verifyNoInteractions(chain);
    }

    private static void authenticate(UUID userId, UUID companyId, UserRole role) {
        Jwt jwt = new Jwt("token", Instant.now(), Instant.now().plusSeconds(600), Map.of("alg", "HS512"),
                Map.of("sub", userId.toString(), "companyId", companyId.toString(), "username", "test.user",
                        "role", role.name(), "userAuthVersion", 0L, "companyAuthVersion", 0L));
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(jwt, List.of()));
    }
}
