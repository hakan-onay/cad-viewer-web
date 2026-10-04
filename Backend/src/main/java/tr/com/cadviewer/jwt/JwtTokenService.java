package tr.com.cadviewer.jwt;

import java.time.Instant;
import java.util.List;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.stereotype.Service;
import tr.com.cadviewer.config.SecurityProperties;
import tr.com.cadviewer.user.UserAccount;

@Service
public class JwtTokenService {
    private final JwtEncoder encoder;
    private final SecurityProperties p;

    public JwtTokenService(JwtEncoder e, SecurityProperties p) {
        encoder = e;
        this.p = p;
    }

    public IssuedAccessToken issue(UserAccount u) {
        Instant now = Instant.now(), exp = now.plus(p.accessTokenTtl());
        JwtClaimsSet claims = JwtClaimsSet.builder().issuer(p.issuer()).audience(List.of(p.audience())).issuedAt(now)
                .expiresAt(exp).subject(u.getId().toString()).claim("companyId", u.getCompany().getId().toString())
                .claim("username", u.getUsernameNormalized()).claim("role", u.getRole().name())
                .claim("userAuthVersion", u.getAuthVersion())
                .claim("companyAuthVersion", u.getCompany().getAuthVersion())
                .claim("mustChangePassword", u.isMustChangePassword()).build();
        JwsHeader h = JwsHeader.with(MacAlgorithm.HS512).type("JWT").build();
        return new IssuedAccessToken(encoder.encode(JwtEncoderParameters.from(h, claims)).getTokenValue(), exp);
    }

    public record IssuedAccessToken(String value, Instant expiresAt) {
    }
}
