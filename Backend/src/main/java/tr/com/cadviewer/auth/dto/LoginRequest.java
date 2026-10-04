package tr.com.cadviewer.auth.dto;

import jakarta.validation.constraints.*;

public record LoginRequest(
        @NotBlank
        @Size(min = 3, max = 64)
        @Pattern(regexp = "(?i)^[a-z0-9](?:[a-z0-9._-]{1,62}[a-z0-9])$", message = "Kullanıcı adı geçersiz.")
        String username,
        @NotBlank @Size(max = 128) String password,
        @Size(max = 2048) String captchaToken) {
}
