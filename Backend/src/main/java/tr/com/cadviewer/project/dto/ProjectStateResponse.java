package tr.com.cadviewer.project.dto;

import java.util.*;

public record ProjectStateResponse(long revisionNumber, int schemaVersion, double zoom, double panX, double panY,
        String activeTool, Map<String, Boolean> layerVisibility, List<MeasurementDto> measurements,
        MaterialEstimateDto materialEstimate, int materialPanelWidth, boolean layersCollapsed) {
}
