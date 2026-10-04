package tr.com.cadviewer.project;

import java.math.BigDecimal;
import java.time.LocalDate;
import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;

@Entity
@Table(name = "material_estimates")
public class MaterialEstimate extends AuditableEntity {
    @OneToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "revision_id", nullable = false, unique = true)
    private CadProjectRevision revision;
    @Column(nullable = false, length = 200)
    private String subject;
    @Column(nullable = false, length = 200)
    private String related;
    @Column(nullable = false, length = 500)
    private String address;
    @Column(name = "estimate_date", nullable = false)
    private LocalDate estimateDate;
    @Column(name = "section_title", nullable = false, length = 300)
    private String sectionTitle;
    @Column(nullable = false, length = 2000)
    private String note;
    @Column(name = "vat_rate", nullable = false, precision = 5, scale = 2)
    private BigDecimal vatRate;

    protected MaterialEstimate() {
    }

    public MaterialEstimate(CadProjectRevision r, String s, String related, String address, LocalDate date,
            String section, String note, BigDecimal vat) {
        revision = r;
        subject = s;
        this.related = related;
        this.address = address;
        estimateDate = date;
        sectionTitle = section;
        this.note = note;
        vatRate = vat;
    }

    public String getSubject() {
        return subject;
    }

    public String getRelated() {
        return related;
    }

    public String getAddress() {
        return address;
    }

    public LocalDate getEstimateDate() {
        return estimateDate;
    }

    public String getSectionTitle() {
        return sectionTitle;
    }

    public String getNote() {
        return note;
    }

    public BigDecimal getVatRate() {
        return vatRate;
    }
}
