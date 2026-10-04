package tr.com.cadviewer.share;

import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.auth.service.TokenHashService;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.project.*;
import tr.com.cadviewer.security.*;
import tr.com.cadviewer.share.dto.*;
import tr.com.cadviewer.user.*;

@Service
public class ProjectShareService {
    private final ProjectShareRepository shares;
    private final CadProjectRepository projects;
    private final UserAccountRepository users;
    private final CurrentUserService current;
    private final ProjectService projectService;
    private final TokenHashService hashes;
    private final AuditService audit;
    private final SecureRandom random = new SecureRandom();

    public ProjectShareService(ProjectShareRepository shares, CadProjectRepository projects,
            UserAccountRepository users, CurrentUserService current, ProjectService projectService,
            TokenHashService hashes, AuditService audit) {
        this.shares = shares;
        this.projects = projects;
        this.users = users;
        this.current = current;
        this.projectService = projectService;
        this.hashes = hashes;
        this.audit = audit;
    }

    @Transactional
    public ProjectShareResponse create(UUID projectId, CreateShareRequest request, String ip) {
        CurrentUser principal = current.require();
        CadProject project = projects.findByIdAndCompany_IdAndDeletedFalse(projectId, principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("CAD projesi bulunamadı."));
        UserAccount user = users.findWithCompanyById(principal.userId())
                .orElseThrow(() -> new ResourceNotFoundException("Kullanıcı bulunamadı."));

        byte[] tokenBytes = new byte[32];
        random.nextBytes(tokenBytes);
        String rawToken = Base64.getUrlEncoder().withoutPadding().encodeToString(tokenBytes);
        int days = request.expiresInDays() == null ? 30 : request.expiresInDays();
        Instant expiresAt = days == 0 ? null : Instant.now().plus(days, ChronoUnit.DAYS);
        ProjectShare share = shares.saveAndFlush(
                new ProjectShare(project, user, hashes.sha256(rawToken), expiresAt));
        audit.record(principal.companyId(), principal.userId(), "PROJECT_SHARE_CREATED", true, ip,
                "projectId=" + projectId + ";expiresInDays=" + days);
        return new ProjectShareResponse(
                share.getId(), rawToken, share.getExpiresAt(), share.getCreatedAt());
    }

    @Transactional
    public void revokeAll(UUID projectId, String ip) {
        CurrentUser principal = current.require();
        requireOwnedProject(projectId, principal);
        shares.revokeActiveForProject(projectId);
        audit.record(principal.companyId(), principal.userId(), "PROJECT_SHARES_REVOKED", true, ip,
                "projectId=" + projectId);
    }

    @Transactional(readOnly = true)
    public List<ProjectShareListItemResponse> list(UUID projectId) {
        CurrentUser principal = current.require();
        requireOwnedProject(projectId, principal);
        Instant now = Instant.now();
        return shares.findTop100ByProject_IdOrderByCreatedAtDesc(projectId).stream()
                .map(share -> toListItem(share, now))
                .toList();
    }

    @Transactional
    public void revokeOne(UUID projectId, UUID shareId, String ip) {
        CurrentUser principal = current.require();
        requireOwnedProject(projectId, principal);
        ProjectShare share = shares.findByIdAndProject_Id(shareId, projectId)
                .orElseThrow(() -> new ResourceNotFoundException("Paylaşım bağlantısı bulunamadı."));
        share.revoke();
        shares.saveAndFlush(share);
        audit.record(principal.companyId(), principal.userId(), "PROJECT_SHARE_REVOKED", true, ip,
                "projectId=" + projectId + ";shareId=" + shareId);
    }

    @Transactional(readOnly = true)
    public PublicProjectOpenResponse open(String rawToken) {
        ProjectShare share = active(rawToken);
        CadProject project = share.getProject();
        var open = projectService.sharedResponse(project);
        return new PublicProjectOpenResponse(open.project(), open.state(), project.getCompany().getName());
    }

    @Transactional(readOnly = true)
    public ProjectService.FileDescriptor file(String rawToken) {
        return projectService.sharedFile(active(rawToken).getProject());
    }

    private ProjectShare active(String rawToken) {
        String normalized = rawToken == null ? "" : rawToken.trim();
        if (normalized.length() < 32 || normalized.length() > 128) {
            throw new ResourceNotFoundException("Paylaşım bağlantısı geçersiz veya süresi dolmuş.");
        }
        return shares.findActiveByTokenHash(hashes.sha256(normalized), Instant.now())
                .orElseThrow(() -> new ResourceNotFoundException("Paylaşım bağlantısı geçersiz veya süresi dolmuş."));
    }

    /**
     * Paylaşım yönetimi de şirket kapsamlıdır: projeyi yükleyen kişi değil,
     * aynı şirketteki herkes bağlantı oluşturabilir ve iptal edebilir.
     */
    private CadProject requireOwnedProject(UUID projectId, CurrentUser principal) {
        return projects.findByIdAndCompany_IdAndDeletedFalse(projectId, principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("CAD projesi bulunamadı."));
    }

    private static ProjectShareListItemResponse toListItem(ProjectShare share, Instant now) {
        String status = share.getRevokedAt() != null
                ? "REVOKED"
                : share.getExpiresAt() != null && !share.getExpiresAt().isAfter(now)
                        ? "EXPIRED"
                        : "ACTIVE";
        return new ProjectShareListItemResponse(
                share.getId(), share.getCreatedAt(), share.getExpiresAt(), share.getRevokedAt(), status);
    }
}
