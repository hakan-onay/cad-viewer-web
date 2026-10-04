package tr.com.cadviewer.share.dto;

import java.time.Instant;
import java.util.UUID;

public record ProjectShareListItemResponse(
        UUID id,
        Instant createdAt,
        Instant expiresAt,
        Instant revokedAt,
        String status) {
}
