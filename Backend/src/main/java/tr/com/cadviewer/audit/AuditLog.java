package tr.com.cadviewer.audit;

import java.time.Instant;
import java.util.UUID;
import jakarta.persistence.*;

@Entity
@Table(name = "audit_logs")
public class AuditLog {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;
    @Column(name = "company_id")
    private UUID companyId;
    @Column(name = "user_id")
    private UUID userId;
    @Column(name = "event_type", nullable = false, length = 80)
    private String eventType;
    @Column(nullable = false)
    private boolean success;
    @Column(name = "ip_address", nullable = false, length = 64)
    private String ip;
    @Column(nullable = false, length = 1000)
    private String details;
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected AuditLog() {
    }

    public AuditLog(UUID c, UUID u, String e, boolean s, String ip, String d) {
        companyId = c;
        userId = u;
        eventType = limit(e, 80);
        success = s;
        this.ip = limit(ip, 64);
        details = limit(d, 1000);
        createdAt = Instant.now();
    }

    private static String limit(String v, int n) {
        String x = v == null ? "" : v.replaceAll("[\\r\\n\\t]", " ").trim();
        return x.length() > n ? x.substring(0, n) : x;
    }
}
