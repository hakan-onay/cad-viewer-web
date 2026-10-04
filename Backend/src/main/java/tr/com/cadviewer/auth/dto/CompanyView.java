package tr.com.cadviewer.auth.dto;

import java.util.UUID;
import tr.com.cadviewer.company.Company;

public record CompanyView(UUID id, String name, String address, String phone, String email, String taxOffice,
        String taxNumber, String logoUrl) {
    public static CompanyView from(Company c) {
        String logo = c.hasLogo() ? "/api/profile/company/logo?v=" + c.getVersion() : c.getLogoUrl();
        return new CompanyView(c.getId(), c.getName(), c.getAddress(), c.getPhone(), c.getEmail(), c.getTaxOffice(),
                c.getTaxNumber(), logo);
    }
}
