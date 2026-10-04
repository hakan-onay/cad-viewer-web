package tr.com.cadviewer.profile.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdateCompanyRequest(
        @NotBlank @Size(max = 180) String name,
        @Size(max = 500) String address,
        @Size(max = 40) String phone,
        @Email @Size(max = 180) String email,
        @Size(max = 120) String taxOffice,
        @Size(max = 40) String taxNumber) {
}
