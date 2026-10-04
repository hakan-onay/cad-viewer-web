package tr.com.cadviewer.sponsor;

import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CompanySponsorRepository extends JpaRepository<CompanySponsor, UUID> {
    /** Liste ekranında 2 MiB'ye çıkabilen image_data kolonunu taşımaz. */
    @Query("""
            select
                sponsor.id as id,
                sponsor.displayName as displayName,
                sponsor.sortOrder as sortOrder,
                sponsor.version as version
            from CompanySponsor sponsor
            where sponsor.company.id=:companyId and sponsor.active=true
            order by sponsor.sortOrder asc
            """)
    List<SponsorRow> findActiveRows(@Param("companyId") UUID companyId);

    Optional<CompanySponsor> findByIdAndCompany_Id(UUID id, UUID companyId);

    @Query("select coalesce(max(sponsor.sortOrder), 0) from CompanySponsor sponsor where sponsor.company.id=:companyId")
    int findMaxSortOrder(@Param("companyId") UUID companyId);

    List<CompanySponsor> findAllByIdInAndCompany_IdAndActiveTrue(Collection<UUID> ids, UUID companyId);
    List<CompanySponsor> findAllByIdInAndCompany_Id(Collection<UUID> ids, UUID companyId);

    interface SponsorRow {
        UUID getId();
        String getDisplayName();
        int getSortOrder();
        long getVersion();
    }
}
