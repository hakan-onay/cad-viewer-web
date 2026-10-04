package tr.com.cadviewer.offer;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface OfferRepository extends JpaRepository<Offer, UUID> {

    @Query(value = """
            select
                o.id as "id",
                o.offer_number as "offerNumber",
                o.subject as "subject",
                o.related as "related",
                o.offer_date as "offerDate",
                count(i.id)::integer as "itemCount",
                round(
                    coalesce(sum(
                        case when i.selected
                            then i.quantity * (i.material_unit_price + i.labor_unit_price)
                            else 0
                        end
                    ), 0) * (1 + o.vat_rate / 100),
                    2
                ) as "grandTotal",
                o.source_project_id as "sourceProjectId",
                p.name as "sourceProjectName",
                u.full_name as "createdBy",
                o.updated_at as "updatedAt"
            from offers o
            join user_accounts u on u.id = o.created_by
            left join cad_projects p on p.id = o.source_project_id
            left join offer_items i on i.offer_id = o.id
            where o.company_id = :companyId
            group by o.id, p.name, u.full_name
            order by o.updated_at desc
            """, nativeQuery = true)
    List<OfferSummaryRow> findSummariesByCompanyId(@Param("companyId") UUID companyId);

    @EntityGraph(attributePaths = {
            "sourceProject",
            "createdBy",
            "items"
    })
    Optional<Offer> findWithDetailsByIdAndCompany_Id(
            UUID id,
            UUID companyId
    );

    @EntityGraph(attributePaths = {
            "sourceProject",
            "createdBy",
            "items"
    })
    Optional<Offer> findFirstByCompany_IdAndSourceProject_IdOrderByUpdatedAtDesc(
            UUID companyId,
            UUID sourceProjectId
    );

    interface OfferSummaryRow {
        UUID getId();
        String getOfferNumber();
        String getSubject();
        String getRelated();
        LocalDate getOfferDate();
        Integer getItemCount();
        BigDecimal getGrandTotal();
        UUID getSourceProjectId();
        String getSourceProjectName();
        String getCreatedBy();
        Instant getUpdatedAt();
    }
}
