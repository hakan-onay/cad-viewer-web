package tr.com.cadviewer.offer.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import tr.com.cadviewer.project.dto.MaterialEstimateDto;
import tr.com.cadviewer.sponsor.SponsorView;

public record OfferResponse(UUID id, String offerNumber, MaterialEstimateDto materialEstimate,
        List<SponsorView> sponsors, UUID sourceProjectId, Long sourceRevisionNumber, Instant createdAt, Instant updatedAt) {
}
