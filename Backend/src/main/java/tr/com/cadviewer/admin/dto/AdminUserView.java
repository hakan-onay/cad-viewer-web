package tr.com.cadviewer.admin.dto;

import java.time.Instant;
import java.util.UUID;
import tr.com.cadviewer.user.*;

public record AdminUserView(UUID id, String firstName, String lastName, String username, String phone, UUID companyId,
        String role, boolean active, boolean mustChangePassword, Instant createdAt, Instant lastLoginAt) {
    public static AdminUserView from(UserAccount user) {
        String[] names = splitName(user.getFullName());
        return new AdminUserView(user.getId(), names[0], names[1], user.getUsernameNormalized(), user.getPhone(),
                user.getCompany().getId(), user.getRole() == UserRole.USER ? "COMPANY_USER" : user.getRole().name(),
                user.isEnabled(), user.isMustChangePassword(), user.getCreatedAt(), user.getLastLoginAt());
    }

    public static AdminUserView from(UserAccountRepository.AdminUserRow user) {
        String[] names = splitName(user.getFullName());
        return new AdminUserView(user.getId(), names[0], names[1], user.getUsername(), user.getPhone(),
                user.getCompanyId(), user.getRole() == UserRole.USER ? "COMPANY_USER" : user.getRole().name(),
                user.getActive(), user.getMustChangePassword(), user.getCreatedAt(), user.getLastLoginAt());
    }

    private static String[] splitName(String value) {
        String fullName = value == null ? "" : value.trim();
        int separator = fullName.lastIndexOf(' ');
        String first = separator > 0 ? fullName.substring(0, separator) : fullName;
        String last = separator > 0 ? fullName.substring(separator + 1) : "";
        return new String[] { first, last };
    }
}
