package tr.com.cadviewer.offer.dto;
import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import tr.com.cadviewer.project.dto.MaterialEstimateDto;

public record OfferRequest(@NotNull @Valid MaterialEstimateDto materialEstimate,
        @NotNull @Size(max = 20) List<UUID> sponsorIds, UUID sourceProjectId, @Positive Long sourceRevisionNumber) {
}
