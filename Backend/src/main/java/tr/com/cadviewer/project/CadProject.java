package tr.com.cadviewer.project;

import java.time.Instant;
import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.storage.CadFileBlob;
import tr.com.cadviewer.user.UserAccount;

@Entity
@Table(name = "cad_projects")
public class CadProject extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "company_id", nullable = false)
    private Company company;
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "owner_id", nullable = false)
    private UserAccount owner;
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "file_blob_id", nullable = false)
    private CadFileBlob fileBlob;
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "current_revision_id")
    private CadProjectRevision currentRevision;
    @Column(nullable = false, length = 180)
    private String name;
    @Column(name = "last_opened_at", nullable = false)
    private Instant lastOpenedAt;
    @Column(nullable = false)
    private boolean deleted;

    protected CadProject() {
    }

    public CadProject(Company c, UserAccount o, CadFileBlob f, String n) {
        company = c;
        owner = o;
        fileBlob = f;
        name = n.trim();
        lastOpenedAt = Instant.now();
    }

    public void current(CadProjectRevision r) {
        currentRevision = r;
    }

    public void opened() {
        lastOpenedAt = Instant.now();
    }

    public void delete() {
        deleted = true;
    }

    public Company getCompany() {
        return company;
    }

    public UserAccount getOwner() {
        return owner;
    }

    public CadFileBlob getFileBlob() {
        return fileBlob;
    }

    public CadProjectRevision getCurrentRevision() {
        return currentRevision;
    }

    public String getName() {
        return name;
    }

    public Instant getLastOpenedAt() {
        return lastOpenedAt;
    }

    public boolean isDeleted() {
        return deleted;
    }
}
