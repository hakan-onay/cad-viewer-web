package tr.com.cadviewer.security;

import java.util.UUID;
import tr.com.cadviewer.user.UserRole;

/** Her API isteğinde yalnız erişim için gereken küçük alanları taşıyan görünüm. */
public record AccountAccessView(
        UUID userId,
        UUID companyId,
        String username,
        UserRole role,
        long userAuthVersion,
        long companyAuthVersion,
        boolean enabled,
        boolean deleted,
        boolean mustChangePassword,
        boolean companyActive) {
}
