package tr.com.cadviewer.project.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import jakarta.validation.constraints.*;

public record MaterialHeaderDto(@Size(max = 200) String subject, @Size(max = 200) String related,
        @Size(max = 500) String address, @NotNull LocalDate date, @Size(max = 300) String sectionTitle,
        @Size(max = 2000) String note, @NotNull @DecimalMin("0") @DecimalMax("100") BigDecimal vatRate) {
}
