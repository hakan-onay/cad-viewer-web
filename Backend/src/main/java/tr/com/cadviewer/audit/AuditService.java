package tr.com.cadviewer.audit;

import java.util.UUID;
import org.slf4j.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.*;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AuditService {
    private static final Logger log = LoggerFactory.getLogger(AuditService.class);
    private final AuditLogRepository repo;
    private final TransactionTemplate tx;

    public AuditService(AuditLogRepository r, PlatformTransactionManager tm) {
        repo = r;
        tx = new TransactionTemplate(tm);
        tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public void record(UUID c, UUID u, String e, boolean ok, String ip, String d) {
        try {
            tx.executeWithoutResult(s -> repo.save(new AuditLog(c, u, e, ok, ip, d)));
        } catch (RuntimeException x) {
            log.warn("Audit kaydı yazılamadı: {}", e);
        }
    }
}
