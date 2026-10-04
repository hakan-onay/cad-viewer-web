package tr.com.cadviewer.catalog;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.user.UserAccount;

@Entity
@Table(name = "material_catalog")
public class MaterialCatalogEntry extends AuditableEntity {

    @Column(nullable = false, length = 300)
    private String name;

    @Column(name = "normalized_name", nullable = false, length = 300)
    private String normalizedName;

    @Column(name = "default_unit", nullable = false, length = 30)
    private String defaultUnit;

    @Column(name = "usage_count", nullable = false)
    private long usageCount;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "created_by", nullable = false)
    private UserAccount createdBy;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "created_by_company", nullable = false)
    private Company createdByCompany;

    @Column(name = "system_entry", nullable = false)
    private boolean systemEntry = false;

    @Column(nullable = false)
    private boolean active = true;

    protected MaterialCatalogEntry() {
    }

    /** Normal şirket malzemesi. */
    public MaterialCatalogEntry(
            String name,
            String normalizedName,
            String defaultUnit,
            UserAccount user
    ) {
        this.name = name;
        this.normalizedName = normalizedName;
        this.defaultUnit = defaultUnit;
        this.createdBy = user;
        this.createdByCompany = user.getCompany();
        this.systemEntry = false;
        this.active = true;
        this.usageCount = 0;
    }

    /** SuperUser tarafından oluşturulan ortak sistem malzemesi. */
    public static MaterialCatalogEntry system(
            String name,
            String normalizedName,
            String defaultUnit,
            UserAccount superuser
    ) {
        MaterialCatalogEntry entry = new MaterialCatalogEntry();
        entry.name = name;
        entry.normalizedName = normalizedName;
        entry.defaultUnit = defaultUnit;
        entry.createdBy = superuser;
        entry.createdByCompany = superuser.getCompany();
        entry.systemEntry = true;
        entry.active = true;
        entry.usageCount = 0;
        return entry;
    }

    public void update(String name, String normalizedName, String defaultUnit) {
        this.name = name;
        this.normalizedName = normalizedName;
        this.defaultUnit = defaultUnit;
    }

    public void used() {
        this.usageCount++;
    }

    public void activate() {
        this.active = true;
    }

    public void deactivate() {
        this.active = false;
    }

    public String getName() {
        return name;
    }

    public String getNormalizedName() {
        return normalizedName;
    }

    public String getDefaultUnit() {
        return defaultUnit;
    }

    public long getUsageCount() {
        return usageCount;
    }

    public UserAccount getCreatedBy() {
        return createdBy;
    }

    public Company getCreatedByCompany() {
        return createdByCompany;
    }

    public boolean isSystemEntry() {
        return systemEntry;
    }

    public boolean isActive() {
        return active;
    }
}
