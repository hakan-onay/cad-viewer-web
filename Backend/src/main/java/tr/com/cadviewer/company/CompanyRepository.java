package tr.com.cadviewer.company;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import tr.com.cadviewer.admin.dto.AdminCompanyLookupView;

public interface CompanyRepository extends JpaRepository<Company, UUID> {

    @Query(value = """
            select
                company.id as "id",
                company.name as "name",
                company.tax_number as "taxNumber",
                company.tax_office as "taxOffice",
                company.phone as "phone",
                company.email as "email",
                company.address as "address",
                company.logo_url as "logoUrl",
                (company.logo_storage_key is not null
                    or (company.logo_data is not null and octet_length(company.logo_data) > 0)) as "hasLogo",
                company.active as "active",
                company.version as "version",
                company.created_at as "createdAt"
            from companies company
            where company.system_company = false
            order by company.created_at desc
            """, nativeQuery = true)
    List<AdminCompanyRow> findAdminCompanyRows();

    Optional<Company> findBySystemCompanyTrue();

    long countBySystemCompanyFalse();

    long countBySystemCompanyFalseAndActiveTrue();

    /**
     * Kullanıcı formundaki şirket seçicisi için sadece gereken dört alanı döndürür.
     * 2 MB'a kadar çıkabilen logo verisi ve diğer şirket detayları bu sorguya girmez.
     */
    @Query("""
            select new tr.com.cadviewer.admin.dto.AdminCompanyLookupView(
                company.id,
                company.name,
                company.email,
                company.active
            )
            from Company company
            where company.systemCompany = false
              and company.active = true
              and (
                    :query = ''
                    or lower(company.name) like concat('%', lower(:query), '%')
              )
            order by company.name asc
            """)
    List<AdminCompanyLookupView> searchActiveLookup(
            @Param("query") String query,
            Pageable pageable
    );

    @Query(value = """
            select exists (
                select 1 from companies company
                where company.system_company = false
                  and lower(regexp_replace(btrim(company.name), '\\s+', ' ', 'g')) =
                      lower(regexp_replace(btrim(:name), '\\s+', ' ', 'g'))
            )
            """, nativeQuery = true)
    boolean existsByNameIgnoreCaseAndSystemCompanyFalse(@Param("name") String name);

    @Query(value = """
            select exists (
                select 1 from companies company
                where company.system_company = false
                  and company.id <> :id
                  and lower(regexp_replace(btrim(company.name), '\\s+', ' ', 'g')) =
                      lower(regexp_replace(btrim(:name), '\\s+', ' ', 'g'))
            )
            """, nativeQuery = true)
    boolean existsByNameIgnoreCaseAndSystemCompanyFalseAndIdNot(
            @Param("name") String name,
            @Param("id") UUID id
    );

    boolean existsByTaxNumberAndSystemCompanyFalse(String taxNumber);

    boolean existsByTaxNumberAndSystemCompanyFalseAndIdNot(
            String taxNumber,
            UUID id
    );

    /** Yönetim listesinde büyük bytea logo kolonunu taşımayan görünüm. */
    interface AdminCompanyRow {
        UUID getId();
        String getName();
        String getTaxNumber();
        String getTaxOffice();
        String getPhone();
        String getEmail();
        String getAddress();
        String getLogoUrl();
        boolean getHasLogo();
        boolean getActive();
        long getVersion();
        Instant getCreatedAt();
    }
}
