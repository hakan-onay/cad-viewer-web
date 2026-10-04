package tr.com.cadviewer.sponsor;

import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.company.Company;

@Entity
@Table(name = "company_sponsors")
public class CompanySponsor extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "company_id", nullable = false)
    private Company company;
    @Column(name = "display_name", nullable = false, length = 160)
    private String displayName;
    @Column(name = "original_filename", nullable = false, length = 255)
    private String originalFilename;
    @Basic(fetch = FetchType.LAZY)
    @Column(name = "image_data", columnDefinition = "bytea")
    private byte[] imageData;
    @Column(name = "image_storage_key", length = 700)
    private String imageStorageKey;
    @Column(name = "content_type", nullable = false, length = 80)
    private String contentType;
    @Column(name = "sort_order", nullable = false)
    private int sortOrder;
    @Column(nullable = false)
    private boolean active = true;

    protected CompanySponsor() {
    }

    public CompanySponsor(Company company, String displayName, String originalFilename, String imageStorageKey,
            int sortOrder) {
        this.company = company;
        this.displayName = trim(displayName, 160);
        this.originalFilename = trim(originalFilename, 255);
        this.imageStorageKey = requiredStorageKey(imageStorageKey);
        this.imageData = null;
        this.contentType = "image/png";
        this.sortOrder = sortOrder;
    }

    public void deactivate() {
        active = false;
    }

    public Company getCompany() { return company; }
    public String getDisplayName() { return displayName; }
    public String getOriginalFilename() { return originalFilename; }
    public byte[] getImageData() { return imageData == null ? null : imageData.clone(); }
    public String getImageStorageKey() { return imageStorageKey; }
    public String getContentType() { return contentType; }
    public int getSortOrder() { return sortOrder; }
    public boolean isActive() { return active; }

    private static String trim(String value, int max) {
        String result = value == null ? "" : value.trim();
        return result.length() > max ? result.substring(0, max) : result;
    }

    private static String requiredStorageKey(String value) {
        String normalized = value == null ? "" : value.trim();
        if (normalized.isBlank() || normalized.length() > 700) {
            throw new IllegalArgumentException("Sponsor dosya deposu anahtarı geçersiz.");
        }
        return normalized;
    }
}
