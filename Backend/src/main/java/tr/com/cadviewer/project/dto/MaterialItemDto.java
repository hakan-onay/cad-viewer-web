package tr.com.cadviewer.project.dto;

import java.math.BigDecimal;
import jakarta.validation.constraints.*;

public record MaterialItemDto(@NotBlank @Size(max = 100) String id, @Positive int order, boolean selected,
        @Size(max = 500) String description, @NotBlank @Size(max = 30) String unit,
        @DecimalMin("0") @DecimalMax("999999999999.9999") BigDecimal quantity, @Size(max = 160) String brand,
        @DecimalMin("0") @DecimalMax("999999999999.9999") BigDecimal materialUnitPrice,
        @DecimalMin("0") @DecimalMax("999999999999.9999") BigDecimal laborUnitPrice) {
}
