package tr.com.cadviewer.auth.dto;

import java.util.UUID;
import tr.com.cadviewer.user.UserAccount;

public record UserView(UUID id, String fullName, String username, String role, boolean mustChangePassword) {
    public static UserView from(UserAccount u) {
        return new UserView(u.getId(), u.getFullName(), u.getUsernameNormalized(), u.getRole().name(),
                u.isMustChangePassword());
    }
}
