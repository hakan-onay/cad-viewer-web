package tr.com.cadviewer.offer;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.JoinTable;
import jakarta.persistence.ManyToMany;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.OrderColumn;
import jakarta.persistence.Table;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.project.CadProject;
import tr.com.cadviewer.sponsor.CompanySponsor;
import tr.com.cadviewer.user.UserAccount;

@Entity
@Table(name = "offers")
public class Offer extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "company_id", nullable = false)
    private Company company;
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "created_by", nullable = false)
    private UserAccount createdBy;
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "source_project_id")
    private CadProject sourceProject;
    @Column(name = "source_revision_number")
    private Long sourceRevisionNumber;
    @Column(name = "offer_number", nullable = false, length = 48)
    private String offerNumber;
    @Column(nullable = false, length = 200)
    private String subject = "";
    @Column(nullable = false, length = 200)
    private String related = "";
    @Column(nullable = false, length = 500)
    private String address = "";
    @Column(name = "offer_date", nullable = false)
    private LocalDate offerDate;
    @Column(name = "section_title", nullable = false, length = 300)
    private String sectionTitle = "";
    @Column(nullable = false, length = 2000)
    private String note = "";
    @Column(name = "vat_rate", nullable = false, precision = 5, scale = 2)
    private BigDecimal vatRate = BigDecimal.ZERO;
    @OneToMany(mappedBy = "offer", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("itemOrder asc")
    private List<OfferItem> items = new ArrayList<>();
    @ManyToMany
    @JoinTable(name = "offer_sponsors", joinColumns = @JoinColumn(name = "offer_id"),
            inverseJoinColumns = @JoinColumn(name = "sponsor_id"))
    @OrderColumn(name = "sort_order")
    private List<CompanySponsor> sponsors = new ArrayList<>();

    protected Offer() { }

    public Offer(Company company, UserAccount createdBy, String offerNumber) {
        this.company = company;
        this.createdBy = createdBy;
        this.offerNumber = offerNumber;
        this.offerDate = LocalDate.now();
    }

    public void update(String subject, String related, String address, LocalDate date,
            String sectionTitle, String note, BigDecimal vatRate, CadProject sourceProject, Long sourceRevisionNumber) {
        this.subject = trim(subject, 200);
        this.related = trim(related, 200);
        this.address = trim(address, 500);
        this.offerDate = date == null ? LocalDate.now() : date;
        this.sectionTitle = trim(sectionTitle, 300);
        this.note = trim(note, 2000);
        this.vatRate = vatRate == null ? BigDecimal.ZERO : vatRate;
        this.sourceProject = sourceProject;
        this.sourceRevisionNumber = sourceProject == null ? null : sourceRevisionNumber;
    }

    public void replaceItems(Collection<OfferItem> nextItems) {
        items.clear();
        items.addAll(nextItems);
    }

    public void replaceSponsors(Collection<CompanySponsor> nextSponsors) {
        sponsors.clear();
        sponsors.addAll(nextSponsors);
    }


    public Company getCompany() { return company; }
    public UserAccount getCreatedBy() { return createdBy; }
    public CadProject getSourceProject() { return sourceProject; }
    public Long getSourceRevisionNumber() { return sourceRevisionNumber; }
    public String getOfferNumber() { return offerNumber; }
    public String getSubject() { return subject; }
    public String getRelated() { return related; }
    public String getAddress() { return address; }
    public LocalDate getOfferDate() { return offerDate; }
    public String getSectionTitle() { return sectionTitle; }
    public String getNote() { return note; }
    public BigDecimal getVatRate() { return vatRate; }
    public List<OfferItem> getItems() { return items; }
    public List<CompanySponsor> getSponsors() { return sponsors; }

    private static String trim(String value, int max) {
        String result = value == null ? "" : value.trim();
        return result.length() > max ? result.substring(0, max) : result;
    }
}
