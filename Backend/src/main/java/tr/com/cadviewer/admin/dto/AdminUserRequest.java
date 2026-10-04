package tr.com.cadviewer.admin.dto;

import java.util.UUID;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record AdminUserRequest(@NotBlank @Size(max = 80) String firstName,
                @NotBlank @Size(max = 80) String lastName,
                @NotBlank @Size(min = 3, max = 64) @Pattern(regexp = "(?i)^[a-z0-9](?:[a-z0-9._-]{1,62}[a-z0-9])$", message = "Kullanıcı adı geçersiz.") String username,
                @Size(max = 40) String phone, @NotNull UUID companyId, @NotBlank String role,
                @Size(max = 128) @Pattern(regexp = "^$|^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^A-Za-z0-9]).{12,128}$", message = "Geçici şifre en az 12 karakter olmalı ve büyük/küçük harf, rakam, özel karakter içermelidir.") String temporaryPassword,
                boolean active) {
}
