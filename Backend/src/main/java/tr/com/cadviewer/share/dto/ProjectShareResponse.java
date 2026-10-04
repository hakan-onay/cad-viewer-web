package tr.com.cadviewer.share.dto;

import java.time.Instant;
import java.util.UUID;

public record ProjectShareResponse(UUID id, String token, Instant expiresAt, Instant createdAt) {
}
