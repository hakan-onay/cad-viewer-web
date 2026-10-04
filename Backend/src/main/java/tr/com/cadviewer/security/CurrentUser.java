package tr.com.cadviewer.security;

import java.util.UUID;
import tr.com.cadviewer.user.UserRole;

public record CurrentUser(UUID userId, UUID companyId, String username, UserRole role) {
}
