package tr.com.cadviewer.project;

import jakarta.persistence.*;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.user.UserAccount;

@Entity
@Table(name = "cad_project_revisions")
public class CadProjectRevision extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "project_id", nullable = false)
    private CadProject project;
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "created_by", nullable = false)
    private UserAccount createdBy;
    @Column(name = "revision_number", nullable = false)
    private long revisionNumber;
    @Column(name = "schema_version", nullable = false)
    private int schemaVersion;
    @Column(nullable = false)
    private double zoom;
    @Column(name = "pan_x", nullable = false)
    private double panX;
    @Column(name = "pan_y", nullable = false)
    private double panY;
    @Column(name = "active_tool", nullable = false, length = 24)
    private String activeTool;
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "layer_visibility", nullable = false, columnDefinition = "jsonb")
    private String layerVisibilityJson;
    @Column(name = "material_panel_width", nullable = false)
    private int materialPanelWidth;
    @Column(name = "layers_collapsed", nullable = false)
    private boolean layersCollapsed;
    @Column(name = "state_checksum", nullable = false, length = 64)
    private String checksum;

    protected CadProjectRevision() {
    }

    public CadProjectRevision(CadProject p, UserAccount u, long r, int schema, double z, double x, double y,
            String tool, String layers, int width, boolean collapsed, String checksum) {
        project = p;
        createdBy = u;
        revisionNumber = r;
        schemaVersion = schema;
        zoom = z;
        panX = x;
        panY = y;
        activeTool = tool;
        layerVisibilityJson = layers;
        materialPanelWidth = width;
        layersCollapsed = collapsed;
        this.checksum = checksum;
    }

    public long getRevisionNumber() {
        return revisionNumber;
    }

    public int getSchemaVersion() {
        return schemaVersion;
    }

    public double getZoom() {
        return zoom;
    }

    public double getPanX() {
        return panX;
    }

    public double getPanY() {
        return panY;
    }

    public String getActiveTool() {
        return activeTool;
    }

    public String getLayerVisibilityJson() {
        return layerVisibilityJson;
    }

    public int getMaterialPanelWidth() {
        return materialPanelWidth;
    }

    public boolean isLayersCollapsed() {
        return layersCollapsed;
    }

    public String getChecksum() {
        return checksum;
    }
}
