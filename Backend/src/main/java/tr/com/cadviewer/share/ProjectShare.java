package tr.com.cadviewer.share;

import java.time.Instant;
import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.project.CadProject;
import tr.com.cadviewer.user.UserAccount;

@Entity
@Table(name = "project_shares")
public class ProjectShare extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "project_id", nullable = false)
    private CadProject project;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "created_by", nullable = false)
    private UserAccount createdBy;

    @Column(name = "token_hash", nullable = false, unique = true, length = 64)
    private String tokenHash;

    @Column(name = "expires_at")
    private Instant expiresAt;

    @Column(name = "revoked_at")
    private Instant revokedAt;

    protected ProjectShare() {
    }

    public ProjectShare(CadProject project, UserAccount createdBy, String tokenHash,
            Instant expiresAt) {
        this.project = project;
        this.createdBy = createdBy;
        this.tokenHash = tokenHash;
        this.expiresAt = expiresAt;
    }

    public void revoke() {
        if (revokedAt == null)
            revokedAt = Instant.now();
    }

    public CadProject getProject() {
        return project;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    public Instant getRevokedAt() {
        return revokedAt;
    }
}
