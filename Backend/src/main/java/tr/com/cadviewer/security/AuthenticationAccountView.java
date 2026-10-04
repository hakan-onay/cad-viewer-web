package tr.com.cadviewer.security;

import java.time.Instant;
import tr.com.cadviewer.user.UserRole;

/** Giriş sırasında şirket logosu/profili gibi ağır alanları yüklemeyen görünüm. */
public record AuthenticationAccountView(
        String username,
        String passwordHash,
        UserRole role,
        boolean enabled,
        boolean deleted,
        Instant lockedUntil,
        boolean companyActive) {

    public boolean locked() {
        return lockedUntil != null && lockedUntil.isAfter(Instant.now());
    }
}
