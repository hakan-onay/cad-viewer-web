package tr.com.cadviewer.admin.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record AdminCompanyRequest(@NotBlank @Size(max = 180) String name, @Size(max = 40) String taxNumber,
                @Size(max = 120) String taxOffice, @Size(max = 40) String phone,
                @NotBlank @Email @Size(max = 180) String email, @Size(max = 500) String address, boolean active,
                @Size(max = 2_800_000) String logoDataUrl) {
}
