package tr.com.cadviewer.company;

import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;

@Entity
@Table(name = "companies")
public class Company extends AuditableEntity {
    @Column(nullable = false, length = 180)
    private String name;
    @Column(nullable = false, length = 500)
    private String address = "";
    @Column(nullable = false, length = 40)
    private String phone = "";
    @Column(nullable = false, length = 180)
    private String email = "";
    @Column(name = "tax_office", nullable = false, length = 120)
    private String taxOffice = "";
    @Column(name = "tax_number", nullable = false, length = 40)
    private String taxNumber = "";
    @Column(name = "logo_url", length = 500)
    private String logoUrl;
    @Basic(fetch = FetchType.LAZY)
    @Column(name = "logo_data", columnDefinition = "bytea")
    private byte[] logoData;
    @Column(name = "logo_content_type", length = 80)
    private String logoContentType;
    @Column(name = "logo_storage_key", length = 700)
    private String logoStorageKey;
    @Column(nullable = false)
    private boolean active = true;
    @Column(name = "auth_version", nullable = false)
    private long authVersion;
    @Column(name = "system_company", nullable = false)
    private boolean systemCompany;

    protected Company() {
    }

    public Company(String name, String email) {
        this(name, email, false);
    }

    public Company(String name, String email, boolean systemCompany) {
        this.name = required(name, 180);
        this.email = trim(email, 180);
        this.systemCompany = systemCompany;
    }

    public void updateProfile(String name, String address, String phone, String email, String taxOffice,
            String taxNumber) {
        this.name = required(name, 180);
        this.address = trim(address, 500);
        this.phone = trim(phone, 40);
        this.email = trim(email, 180);
        this.taxOffice = trim(taxOffice, 120);
        this.taxNumber = trim(taxNumber, 40);
    }

    public void updateAdministration(String name, String address, String phone, String email, String taxOffice,
            String taxNumber, boolean active) {
        boolean statusChanged = this.active != active;
        updateProfile(name, address, phone, email, taxOffice, taxNumber);
        this.active = active;
        if (statusChanged) authVersion++;
    }

    public void setActive(boolean active) {
        if (systemCompany && !active)
            throw new IllegalArgumentException("Sistem şirketi pasifleştirilemez.");
        if (this.active != active) authVersion++;
        this.active = active;
    }

    public void updateLogo(String storageKey, String contentType) {
        this.logoStorageKey = requiredStorageKey(storageKey);
        this.logoData = null;
        this.logoContentType = trim(contentType, 80);
        this.logoUrl = null;
    }

    public void removeLogo() {
        this.logoStorageKey = null;
        this.logoData = null;
        this.logoContentType = null;
        this.logoUrl = null;
    }

    public boolean hasLogo() {
        return (logoStorageKey != null && !logoStorageKey.isBlank()) || (logoData != null && logoData.length > 0);
    }

    public byte[] getLogoData() {
        return logoData == null ? null : logoData.clone();
    }

    public String getLogoContentType() {
        return logoContentType;
    }

    public String getLogoStorageKey() {
        return logoStorageKey;
    }

    public String getName() {
        return name;
    }

    public String getAddress() {
        return address;
    }

    public String getPhone() {
        return phone;
    }

    public String getEmail() {
        return email;
    }

    public String getTaxOffice() {
        return taxOffice;
    }

    public String getTaxNumber() {
        return taxNumber;
    }

    public String getLogoUrl() {
        return logoUrl;
    }

    public boolean isActive() {
        return active;
    }

    public long getAuthVersion() {
        return authVersion;
    }

    public boolean isSystemCompany() {
        return systemCompany;
    }

    private static String required(String v, int n) {
        String x = trim(v, n).replaceAll("\\s+", " ");
        if (x.isBlank())
            throw new IllegalArgumentException("Şirket adı boş olamaz.");
        return x;
    }

    private static String trim(String v, int n) {
        String x = v == null ? "" : v.trim();
        return x.length() > n ? x.substring(0, n) : x;
    }

    private static String requiredStorageKey(String value) {
        String normalized = value == null ? "" : value.trim();
        if (normalized.isBlank() || normalized.length() > 700) {
            throw new IllegalArgumentException("Logo dosya deposu anahtarı geçersiz.");
        }
        return normalized;
    }
}
