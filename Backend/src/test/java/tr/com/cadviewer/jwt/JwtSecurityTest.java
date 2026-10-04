package tr.com.cadviewer.jwt;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwtException;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.config.SecurityProperties;
import tr.com.cadviewer.user.UserAccount;
import tr.com.cadviewer.user.UserRole;

class JwtSecurityTest {
    private static final String SECRET = Base64.getEncoder().encodeToString(new byte[64]);

    @Test
    void rejectsInvalidAndWeakSecrets() {
        JwtConfiguration configuration = new JwtConfiguration();

        assertThrows(IllegalStateException.class,
                () -> configuration.jwtSecretKey(properties("base64-degil!")));
        assertThrows(IllegalStateException.class,
                () -> configuration.jwtSecretKey(properties(Base64.getEncoder().encodeToString(new byte[16]))));
        assertThrows(IllegalStateException.class,
                () -> configuration.jwtSecretKey(properties(Base64.getEncoder().encodeToString(new byte[32]))));
    }

    @Test
    void issuedTokenContainsOnlyExpectedTenantIdentityClaims() {
        SecurityProperties properties = properties(SECRET);
        JwtConfiguration configuration = new JwtConfiguration();
        var key = configuration.jwtSecretKey(properties);
        JwtTokenService tokens = new JwtTokenService(configuration.jwtEncoder(key), properties);
        var decoder = configuration.jwtDecoder(key, properties);

        UUID userId = UUID.randomUUID();
        UUID companyId = UUID.randomUUID();
        Company company = mock(Company.class);
        UserAccount user = mock(UserAccount.class);
        when(company.getId()).thenReturn(companyId);
        when(user.getId()).thenReturn(userId);
        when(user.getCompany()).thenReturn(company);
        when(user.getUsernameNormalized()).thenReturn("hakan");
        when(user.getRole()).thenReturn(UserRole.COMPANY_ADMIN);

        var decoded = decoder.decode(tokens.issue(user).value());

        assertEquals(userId.toString(), decoded.getSubject());
        assertEquals(companyId.toString(), decoded.getClaimAsString("companyId"));
        assertEquals("hakan", decoded.getClaimAsString("username"));
        assertNull(decoded.getClaim("email"));
        assertEquals("COMPANY_ADMIN", decoded.getClaimAsString("role"));
        assertEquals(0L, ((Number) decoded.getClaim("userAuthVersion")).longValue());
        assertEquals(0L, ((Number) decoded.getClaim("companyAuthVersion")).longValue());
        assertEquals(List.of("cad-viewer-web"), decoded.getAudience());
        assertEquals("cad-viewer-api", decoded.getClaimAsString("iss"));
        assertNull(decoded.getClaim("password"));
        assertNull(decoded.getClaim("passwordHash"));
    }

    @Test
    void rejectsWrongAudienceExpiredAndTamperedTokens() {
        SecurityProperties accepted = properties(SECRET);
        SecurityProperties wrongAudience = new SecurityProperties(
                "cad-viewer-api", "baska-uygulama", SECRET, Duration.ofMinutes(10), Duration.ofDays(30),
                "cad_refresh", false, List.of("http://localhost:8080"), 8, Duration.ofMinutes(15),
                true, true, false, "");
        JwtConfiguration configuration = new JwtConfiguration();
        var key = configuration.jwtSecretKey(accepted);
        var encoder = configuration.jwtEncoder(key);
        var decoder = configuration.jwtDecoder(key, accepted);
        UserAccount user = user();

        String wrongAudienceToken = new JwtTokenService(encoder, wrongAudience).issue(user).value();
        assertThrows(JwtException.class, () -> decoder.decode(wrongAudienceToken));

        Instant now = Instant.now();
        JwtClaimsSet expiredClaims = JwtClaimsSet.builder()
                .issuer("cad-viewer-api")
                .audience(List.of("cad-viewer-web"))
                .issuedAt(now.minusSeconds(600))
                .expiresAt(now.minusSeconds(300))
                .subject(UUID.randomUUID().toString())
                .claim("companyId", UUID.randomUUID().toString())
                .claim("username", "expired-user")
                .claim("role", "COMPANY_ADMIN")
                .build();
        JwsHeader expiredHeader = JwsHeader.with(MacAlgorithm.HS512).type("JWT").build();
        String expiredToken = encoder.encode(
                JwtEncoderParameters.from(expiredHeader, expiredClaims)).getTokenValue();
        assertThrows(JwtException.class, () -> decoder.decode(expiredToken));

        String valid = new JwtTokenService(encoder, accepted).issue(user).value();
        int signatureStart = valid.lastIndexOf('.') + 1;
        char current = valid.charAt(signatureStart);
        char replacement = current == 'A' ? 'B' : 'A';
        String tampered = valid.substring(0, signatureStart) + replacement
                + valid.substring(signatureStart + 1);
        assertThrows(JwtException.class, () -> decoder.decode(tampered));
    }

    private static UserAccount user() {
        Company company = mock(Company.class);
        UserAccount user = mock(UserAccount.class);
        when(company.getId()).thenReturn(UUID.randomUUID());
        when(user.getId()).thenReturn(UUID.randomUUID());
        when(user.getCompany()).thenReturn(company);
        when(user.getUsernameNormalized()).thenReturn("security-user");
        when(user.getRole()).thenReturn(UserRole.COMPANY_ADMIN);
        return user;
    }

    private static SecurityProperties properties(String secret) {
        return new SecurityProperties(
                "cad-viewer-api", "cad-viewer-web", secret, Duration.ofMinutes(10), Duration.ofDays(30),
                "cad_refresh", false, List.of("http://localhost:8080"), 8, Duration.ofMinutes(15),
                true, true, false, "");
    }
}
