package tr.com.cadviewer.profile.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record UpdateUserProfileRequest(
        @NotBlank @Size(max = 160) String fullName,
        @NotBlank @Size(min = 3, max = 64)
        @Pattern(regexp = "(?i)^[a-z0-9](?:[a-z0-9._-]{1,62}[a-z0-9])$", message = "Kullanıcı adı geçersiz.")
        String username,
        @Size(max = 128) String currentPassword) {
}
