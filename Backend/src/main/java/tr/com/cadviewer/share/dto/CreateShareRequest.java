package tr.com.cadviewer.share.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

public record CreateShareRequest(@Min(0) @Max(3650) Integer expiresInDays) {
}
