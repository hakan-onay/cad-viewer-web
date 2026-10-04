package tr.com.cadviewer.offer.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

import tr.com.cadviewer.offer.Offer;

public record OfferSummaryResponse(UUID id, String offerNumber, String subject, String related,
        LocalDate offerDate, int itemCount, BigDecimal grandTotal, UUID sourceProjectId, String sourceProjectName,
        String createdBy, Instant updatedAt) {
    public static OfferSummaryResponse from(Offer offer, BigDecimal grandTotal) {
        return new OfferSummaryResponse(offer.getId(), offer.getOfferNumber(), offer.getSubject(),
                offer.getRelated(), offer.getOfferDate(), offer.getItems().size(), grandTotal,
                offer.getSourceProject() == null ? null : offer.getSourceProject().getId(),
                offer.getSourceProject() == null ? null : offer.getSourceProject().getName(),
                offer.getCreatedBy().getFullName(), offer.getUpdatedAt());
    }
}
