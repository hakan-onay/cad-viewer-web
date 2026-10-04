package tr.com.cadviewer.project.dto;

import java.util.List;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

public record MeasurementDto(@NotBlank @Size(max = 100) String id,
        @NotBlank @Pattern(regexp = "distance|area|angle") String kind, @NotBlank @Size(max = 80) String name,
        @NotBlank @Size(max = 160) String value, @Size(max = 160) String secondaryValue,
        @Size(max = 5000) List<@NotNull @Valid CadPointDto> points, @PositiveOrZero long createdAt) {
}
