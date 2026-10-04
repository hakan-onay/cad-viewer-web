package tr.com.cadviewer.admin.dto;

import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record AdminTemporaryPasswordRequest(
                @Size(max = 128) @Pattern(regexp = "^$|^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^A-Za-z0-9]).{12,128}$", message = "Geçici şifre en az 12 karakter olmalı ve büyük/küçük harf, rakam, özel karakter içermelidir.") String temporaryPassword) {
}
