package tr.com.cadviewer.project.dto;

import java.util.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

public record ProjectStateRequest(@PositiveOrZero Long expectedRevisionNumber, @Min(1) @Max(10) int schemaVersion,
        @DecimalMin("0.05") @DecimalMax("2000") double zoom,
        @DecimalMin("-1000000000") @DecimalMax("1000000000") double panX,
        @DecimalMin("-1000000000") @DecimalMax("1000000000") double panY,
        @NotNull @Pattern(regexp = "select|pan|measure|area|angle") String activeTool,
        @NotNull @Size(max = 20000) Map<@NotBlank @Size(max = 255) String, @NotNull Boolean> layerVisibility,
        @NotNull @Size(max = 2000) List<@NotNull @Valid MeasurementDto> measurements,
        @NotNull @Valid MaterialEstimateDto materialEstimate, @Min(320) @Max(1200) int materialPanelWidth,
        boolean layersCollapsed) {
}
