package tr.com.cadviewer.auth.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.CredentialsExpiredException;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import tr.com.cadviewer.auth.model.RefreshToken;
import tr.com.cadviewer.auth.repository.RefreshTokenRepository;
import tr.com.cadviewer.config.SecurityProperties;
import tr.com.cadviewer.user.UserAccount;

class RefreshTokenServiceSecurityTest {
    private RefreshTokenRepository repository;
    private TokenHashService hashes;
    private RefreshTokenService service;
    private UserAccount user;

    @BeforeEach
    void setUp() {
        repository = mock(RefreshTokenRepository.class);
        hashes = new TokenHashService();
        user = mock(UserAccount.class);
        when(repository.saveAndFlush(any(RefreshToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(repository.save(any(RefreshToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        service = new RefreshTokenService(repository, hashes, properties());
    }

    @Test
    void persistsOnlyHashAndReturnsHighEntropyRawToken() {
        var issued = service.issue(user, "127.0.0.1", "JUnit");

        assertEquals(64, issued.rawValue().length());
        assertFalse(issued.entity().getTokenHash().contains(issued.rawValue()));
        assertEquals(hashes.sha256(issued.rawValue()), issued.entity().getTokenHash());
    }

    @Test
    void rotatesValidTokenAndRevokesItsPredecessor() {
        RefreshToken old = token(Instant.now().plusSeconds(600));
        when(repository.findByTokenHashForUpdate(hashes.sha256("old-token"))).thenReturn(Optional.of(old));

        var result = service.rotate("old-token", "127.0.0.1", "JUnit");

        assertSame(user, result.user());
        assertTrue(old.revoked());
        assertEquals(old.getFamilyId(), result.replacement().entity().getFamilyId());
        verify(repository).save(old);
    }

    @Test
    void detectsReuseAndRevokesWholeTokenFamily() {
        RefreshToken old = token(Instant.now().plusSeconds(600));
        old.revoke(null);
        when(repository.findByTokenHashForUpdate(hashes.sha256("reused"))).thenReturn(Optional.of(old));

        assertThrows(CredentialsExpiredException.class,
                () -> service.rotate("reused", "127.0.0.1", "JUnit"));
        verify(repository).revokeFamily(old.getFamilyId());
    }

    @Test
    void outerRefreshTransactionCommitsFamilyRevocationOnReuse() throws NoSuchMethodException {
        var method = AuthService.class.getMethod("refresh", String.class, String.class, String.class);
        var source = new AnnotationTransactionAttributeSource();
        var attribute = source.getTransactionAttribute(method, AuthService.class);

        assertNotNull(attribute);
        assertFalse(attribute.rollbackOn(new CredentialsExpiredException("reused")),
                "Dış refresh transactionı eski token ailesinin iptalini rollback etmemeli");
        assertTrue(attribute.rollbackOn(new IllegalStateException("unexpected")),
                "Beklenmeyen uygulama hataları rollback edilmeye devam etmeli");
    }

    @Test
    void rejectsExpiredAndUnknownTokens() {
        RefreshToken expired = token(Instant.now().minusSeconds(1));
        when(repository.findByTokenHashForUpdate(hashes.sha256("expired"))).thenReturn(Optional.of(expired));
        when(repository.findByTokenHashForUpdate(hashes.sha256("unknown"))).thenReturn(Optional.empty());

        assertThrows(CredentialsExpiredException.class,
                () -> service.rotate("expired", "127.0.0.1", "JUnit"));
        assertTrue(expired.revoked());
        verify(repository).save(expired);
        assertThrows(CredentialsExpiredException.class,
                () -> service.rotate("unknown", "127.0.0.1", "JUnit"));
    }

    @Test
    void blankLogoutTokenDoesNotQueryDatabase() {
        service.revoke(" ");
        verifyNoInteractions(repository);
    }

    private RefreshToken token(Instant expiresAt) {
        return new RefreshToken(user, "stored-hash", UUID.randomUUID(), expiresAt,
                "127.0.0.1", "JUnit");
    }

    private static SecurityProperties properties() {
        return new SecurityProperties("issuer", "audience",
                Base64.getEncoder().encodeToString(new byte[64]), Duration.ofMinutes(10),
                Duration.ofDays(30), "cad_refresh", false, List.of("http://localhost:8080"),
                8, Duration.ofMinutes(15), true, true, false, "");
    }
}
