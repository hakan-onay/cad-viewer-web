package tr.com.cadviewer.project.dto;

import java.time.Instant;
import java.util.UUID;

public record ProjectSaveResponse(UUID projectId, long revisionNumber, Instant savedAt) {
}