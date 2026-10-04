package tr.com.cadviewer.security;

import java.util.UUID;
import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.security.core.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import tr.com.cadviewer.user.UserRole;

@Service
public class CurrentUserService {
    public CurrentUser require() {
        Authentication a = SecurityContextHolder.getContext().getAuthentication();
        if (a == null || !a.isAuthenticated() || !(a.getPrincipal() instanceof Jwt j))
            throw new AuthenticationCredentialsNotFoundException("Geçerli oturum bulunamadı.");
        return new CurrentUser(UUID.fromString(j.getSubject()), UUID.fromString(j.getClaimAsString("companyId")),
                j.getClaimAsString("username"), UserRole.valueOf(j.getClaimAsString("role")));
    }
}
