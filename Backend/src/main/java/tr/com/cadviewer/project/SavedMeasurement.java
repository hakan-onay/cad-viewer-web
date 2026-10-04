package tr.com.cadviewer.project;

import java.time.Instant;
import jakarta.persistence.*;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import tr.com.cadviewer.common.model.AuditableEntity;

@Entity
@Table(name = "measurements")
public class SavedMeasurement extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "revision_id", nullable = false)
    private CadProjectRevision revision;
    @Column(name = "client_id", nullable = false, length = 100)
    private String clientId;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private MeasurementKind kind;
    @Column(nullable = false, length = 80)
    private String name;
    @Column(nullable = false, length = 160)
    private String value;
    @Column(name = "secondary_value", length = 160)
    private String secondaryValue;
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private String points;
    @Column(name = "measured_at", nullable = false)
    private Instant measuredAt;

    protected SavedMeasurement() {
    }

    public SavedMeasurement(CadProjectRevision r, String id, MeasurementKind k, String n, String v, String second,
            String points, Instant at) {
        revision = r;
        clientId = id;
        kind = k;
        name = n;
        value = v;
        secondaryValue = second;
        this.points = points;
        measuredAt = at;
    }

    public String getClientId() {
        return clientId;
    }

    public MeasurementKind getKind() {
        return kind;
    }

    public String getName() {
        return name;
    }

    public String getValue() {
        return value;
    }

    public String getSecondaryValue() {
        return secondaryValue;
    }

    public String getPoints() {
        return points;
    }

    public Instant getMeasuredAt() {
        return measuredAt;
    }
}
