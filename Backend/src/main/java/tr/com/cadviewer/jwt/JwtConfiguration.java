package tr.com.cadviewer.jwt;

import java.util.Base64;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.context.annotation.*;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import tr.com.cadviewer.config.SecurityProperties;

@Configuration
public class JwtConfiguration {
    @Bean
    SecretKey jwtSecretKey(SecurityProperties p) {
        try {
            byte[] raw = Base64.getDecoder().decode(p.jwtSecretBase64());
            if (raw.length < 64)
                throw new IllegalStateException("HS512 JWT anahtarı en az 512 bit olmalı.");
            return new SecretKeySpec(raw, "HmacSHA512");
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("JWT_SECRET_BASE64 geçerli Base64 değil.", e);
        }
    }

    @Bean
    JwtEncoder jwtEncoder(SecretKey k) {
        return NimbusJwtEncoder.withSecretKey(k).algorithm(MacAlgorithm.HS512).build();
    }

    @Bean
    JwtDecoder jwtDecoder(SecretKey k, SecurityProperties p) {
        NimbusJwtDecoder d = NimbusJwtDecoder.withSecretKey(k).macAlgorithm(MacAlgorithm.HS512).build();
        OAuth2TokenValidator<Jwt> v = new DelegatingOAuth2TokenValidator<>(
                JwtValidators.createDefaultWithIssuer(p.issuer()), new JwtAudienceValidator(p.audience()));
        d.setJwtValidator(v);
        return d;
    }
}
