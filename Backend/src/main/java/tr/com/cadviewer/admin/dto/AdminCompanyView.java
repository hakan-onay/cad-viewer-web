package tr.com.cadviewer.admin.dto;

import java.time.Instant;
import java.util.UUID;
import tr.com.cadviewer.company.CompanyRepository;
import tr.com.cadviewer.company.Company;

public record AdminCompanyView(UUID id, String name, String taxNumber, String taxOffice, String phone, String email,
        String address, String logoUrl, boolean active, Instant createdAt) {
    public static AdminCompanyView from(Company company) {
        String logo = company.hasLogo()
                ? "/api/admin/companies/" + company.getId() + "/logo?v=" + company.getVersion()
                : company.getLogoUrl();
        return new AdminCompanyView(company.getId(), company.getName(), company.getTaxNumber(), company.getTaxOffice(),
                company.getPhone(), company.getEmail(), company.getAddress(), logo, company.isActive(),
                company.getCreatedAt());
    }

    public static AdminCompanyView from(CompanyRepository.AdminCompanyRow company) {
        String logo = company.getHasLogo()
                ? "/api/admin/companies/" + company.getId() + "/logo?v=" + company.getVersion()
                : company.getLogoUrl();
        return new AdminCompanyView(company.getId(), company.getName(), company.getTaxNumber(),
                company.getTaxOffice(), company.getPhone(), company.getEmail(), company.getAddress(), logo,
                company.getActive(), company.getCreatedAt());
    }
}
