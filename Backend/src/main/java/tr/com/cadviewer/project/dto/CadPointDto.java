package tr.com.cadviewer.project.dto;

import jakarta.validation.constraints.*;

public record CadPointDto(@DecimalMin("-1000000000000") @DecimalMax("1000000000000") double x,
        @DecimalMin("-1000000000000") @DecimalMax("1000000000000") double y) {
}
