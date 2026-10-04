package tr.com.cadviewer.auth.model;

import java.time.Instant;
import java.util.UUID;
import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.user.UserAccount;

@Entity
@Table(name = "refresh_tokens")
public class RefreshToken extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private UserAccount user;
    @Column(name = "token_hash", nullable = false, unique = true, length = 64)
    private String tokenHash;
    @Column(name = "family_id", nullable = false)
    private UUID familyId;
    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;
    @Column(name = "revoked_at")
    private Instant revokedAt;
    @Column(name = "replaced_by_token_id")
    private UUID replacedByTokenId;
    @Column(name = "created_ip", nullable = false, length = 64)
    private String createdIp;
    @Column(name = "user_agent", nullable = false, length = 300)
    private String userAgent;

    protected RefreshToken() {
    }

    public RefreshToken(UserAccount u, String h, UUID f, Instant e, String ip, String agent) {
        user = u;
        tokenHash = h;
        familyId = f;
        expiresAt = e;
        createdIp = limit(ip, 64);
        userAgent = limit(agent, 300);
    }

    public void revoke(UUID replacement) {
        if (revokedAt == null) {
            revokedAt = Instant.now();
            replacedByTokenId = replacement;
        }
    }

    public boolean expired() {
        return expiresAt.isBefore(Instant.now());
    }

    public boolean revoked() {
        return revokedAt != null;
    }

    public UserAccount getUser() {
        return user;
    }

    public String getTokenHash() {
        return tokenHash;
    }

    public UUID getFamilyId() {
        return familyId;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    public UUID getReplacedByTokenId() {
        return replacedByTokenId;
    }

    private static String limit(String v, int n) {
        String x = v == null ? "" : v.trim();
        return x.length() > n ? x.substring(0, n) : x;
    }
}
