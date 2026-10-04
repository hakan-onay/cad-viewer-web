package tr.com.cadviewer.project.dto;

import java.time.Instant;
import java.util.UUID;
import tr.com.cadviewer.project.CadProject;
import tr.com.cadviewer.storage.CadFileBlob;

public record ProjectSummaryResponse(UUID id, String name, String originalFilename, String format, long fileSize,
        String sha256, long revisionNumber, Instant lastOpenedAt, Instant updatedAt) {
    public static ProjectSummaryResponse from(CadProject p) {
        CadFileBlob f = p.getFileBlob();
        return new ProjectSummaryResponse(p.getId(), p.getName(), f.getOriginalFilename(),
                f.getFormat().name().toLowerCase(), f.getFileSize(), f.getSha256(),
                p.getCurrentRevision() == null ? 0 : p.getCurrentRevision().getRevisionNumber(), p.getLastOpenedAt(),
                p.getUpdatedAt());
    }
}
