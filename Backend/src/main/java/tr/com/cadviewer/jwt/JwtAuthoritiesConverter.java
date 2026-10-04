package tr.com.cadviewer.jwt;

import java.util.List;
import org.springframework.core.convert.converter.Converter;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;

@Component
public class JwtAuthoritiesConverter implements Converter<Jwt, AbstractAuthenticationToken> {
    public AbstractAuthenticationToken convert(Jwt j) {
        String r = j.getClaimAsString("role");
        return new JwtAuthenticationToken(j, List.of(new SimpleGrantedAuthority("ROLE_" + r)),
                j.getClaimAsString("username"));
    }
}
