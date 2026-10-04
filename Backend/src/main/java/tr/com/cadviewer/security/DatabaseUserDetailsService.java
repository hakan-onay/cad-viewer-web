package tr.com.cadviewer.security;

import org.springframework.security.core.userdetails.*;
import org.springframework.stereotype.Service;
import tr.com.cadviewer.user.*;

@Service
public class DatabaseUserDetailsService implements UserDetailsService {
    private final UserAccountRepository users;

    public DatabaseUserDetailsService(UserAccountRepository u) {
        users = u;
    }

    public UserDetails loadUserByUsername(String username) {
        AuthenticationAccountView u = users.findAuthenticationView(UserAccount.normalizeUsername(username))
                .orElseThrow(() -> new UsernameNotFoundException("Kullanıcı bulunamadı."));
        return User.withUsername(u.username()).password(u.passwordHash()).roles(u.role().name())
                .disabled(u.deleted() || !u.enabled() || !u.companyActive()).accountLocked(u.locked())
                .build();
    }
}
