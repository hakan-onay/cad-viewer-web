package tr.com.cadviewer.project.dto;

import java.util.List;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

public record MaterialEstimateDto(@NotNull @Valid MaterialHeaderDto header,
        @NotNull @Size(max = 2000) List<@NotNull @Valid MaterialItemDto> items) {
}
