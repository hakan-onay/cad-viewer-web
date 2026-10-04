package tr.com.cadviewer.catalog;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface MaterialCatalogRepository
        extends JpaRepository<MaterialCatalogEntry, UUID> {

    /**
     * Read-only projection. Autocomplete ve admin listeleme sırasında JPA entity,
     * audit alanları ve LAZY ilişkileri hydrate edilmez.
     */
    interface MaterialCatalogRow {
        UUID getId();
        String getName();
        String getDefaultUnit();
        long getUsageCount();
        boolean getSystemEntry();
    }

    Optional<MaterialCatalogEntry>
            findByCreatedByCompany_IdAndSystemEntryFalseAndNormalizedName(
                    UUID companyId,
                    String normalizedName
            );

    Optional<MaterialCatalogEntry>
            findByIdAndCreatedByCompany_IdAndSystemEntryFalse(
                    UUID id,
                    UUID companyId
            );

    List<MaterialCatalogEntry>
            findAllByCreatedByCompany_IdAndSystemEntryFalseAndActiveTrueOrderByNameAsc(
                    UUID companyId
            );

    Optional<MaterialCatalogEntry>
            findBySystemEntryTrueAndNormalizedName(String normalizedName);

    Optional<MaterialCatalogEntry>
            findByIdAndSystemEntryTrue(UUID id);

    /**
     * CAD / Teklif autocomplete.
     *
     * Sadece ekranda gereken 5 kolon seçilir. `%query%` araması için paketteki
     * pg_trgm GIN index scripti kullanılır.
     */
    @Query("""
            select
                m.id as id,
                m.name as name,
                m.defaultUnit as defaultUnit,
                m.usageCount as usageCount,
                m.systemEntry as systemEntry
            from MaterialCatalogEntry m
            where m.active = true
              and (
                    m.systemEntry = true
                    or (
                        m.systemEntry = false
                        and m.createdByCompany.id = :companyId
                    )
              )
              and m.normalizedName like concat('%', :query, '%')
            order by
              case
                  when m.systemEntry = false
                       and m.createdByCompany.id = :companyId then 0
                  else 1
              end,
              case
                  when m.normalizedName like concat(:query, '%') then 0
                  else 1
              end,
              m.usageCount desc,
              m.name asc
            """)
    List<MaterialCatalogRow> searchRows(
            @Param("companyId") UUID companyId,
            @Param("query") String query,
            Pageable pageable
    );

    /**
     * SuperUser ortak katalog ekranı. 2277+ kaydı tek JSON cevabında taşımak
     * yerine sayfalı döndürür.
     */
    @Query(
            value = """
                    select
                        m.id as id,
                        m.name as name,
                        m.defaultUnit as defaultUnit,
                        m.usageCount as usageCount,
                        m.systemEntry as systemEntry
                    from MaterialCatalogEntry m
                    where m.systemEntry = true
                      and m.active = true
                      and (
                            :query = ''
                            or m.normalizedName like concat('%', :query, '%')
                      )
                    order by m.name asc
                    """,
            countQuery = """
                    select count(m)
                    from MaterialCatalogEntry m
                    where m.systemEntry = true
                      and m.active = true
                      and (
                            :query = ''
                            or m.normalizedName like concat('%', :query, '%')
                      )
                    """
    )
    Page<MaterialCatalogRow> findSystemPage(
            @Param("query") String query,
            Pageable pageable
    );
}
