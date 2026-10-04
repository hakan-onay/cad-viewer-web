package tr.com.cadviewer.share.dto;

import tr.com.cadviewer.project.dto.ProjectStateResponse;
import tr.com.cadviewer.project.dto.ProjectSummaryResponse;

public record PublicProjectOpenResponse(
        ProjectSummaryResponse project,
        ProjectStateResponse state,
        String companyName) {
}
