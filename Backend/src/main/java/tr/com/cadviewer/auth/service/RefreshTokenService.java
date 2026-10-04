package tr.com.cadviewer.auth.service;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.*;
import org.springframework.security.authentication.CredentialsExpiredException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tr.com.cadviewer.auth.model.RefreshToken;
import tr.com.cadviewer.auth.repository.RefreshTokenRepository;
import tr.com.cadviewer.config.SecurityProperties;
import tr.com.cadviewer.user.UserAccount;

@Service
public class RefreshTokenService {
    private final RefreshTokenRepository repo;
    private final TokenHashService hashes;
    private final SecurityProperties p;
    private final SecureRandom random = new SecureRandom();

    public RefreshTokenService(RefreshTokenRepository r, TokenHashService h, SecurityProperties p) {
        repo = r;
        hashes = h;
        this.p = p;
    }

    @Transactional
    public IssuedRefreshToken issue(UserAccount u, String ip, String agent) {
        return issue(u, UUID.randomUUID(), ip, agent);
    }

    @Transactional(noRollbackFor = CredentialsExpiredException.class)
    public RotationResult rotate(String raw, String ip, String agent) {
        RefreshToken old = repo.findByTokenHashForUpdate(hashes.sha256(Objects.requireNonNullElse(raw, "")))
                .orElseThrow(() -> new CredentialsExpiredException("Oturum yenileme belirteci geçersiz."));
        if (old.revoked()) {
            repo.revokeFamily(old.getFamilyId());
            throw new CredentialsExpiredException("Yenileme belirteci tekrar kullanıldı; oturum ailesi kapatıldı.");
        }
        if (old.expired()) {
            old.revoke(null);
            repo.save(old);
            throw new CredentialsExpiredException("Oturum süresi doldu.");
        }
        UserAccount user = old.getUser();
        if (user.isDeleted() || !user.isEnabled() || !user.getCompany().isActive()) {
            repo.revokeFamily(old.getFamilyId());
            throw new CredentialsExpiredException("Hesap veya şirket erişimi kapatılmış.");
        }
        IssuedRefreshToken replacement = issue(user, old.getFamilyId(), ip, agent);
        old.revoke(replacement.entity().getId());
        repo.save(old);
        return new RotationResult(old.getUser(), replacement);
    }

    @Transactional
    public void revoke(String raw) {
        if (raw == null || raw.isBlank())
            return;
        repo.findByTokenHash(hashes.sha256(raw)).ifPresent(t -> {
            t.revoke(null);
            repo.save(t);
        });
    }

    private IssuedRefreshToken issue(UserAccount u, UUID family, String ip, String agent) {
        byte[] bytes = new byte[48];
        random.nextBytes(bytes);
        String raw = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        RefreshToken token = repo.saveAndFlush(
                new RefreshToken(u, hashes.sha256(raw), family, Instant.now().plus(p.refreshTokenTtl()), ip, agent));
        return new IssuedRefreshToken(raw, token);
    }

    public record IssuedRefreshToken(String rawValue, RefreshToken entity) {
    }

    public record RotationResult(UserAccount user, IssuedRefreshToken replacement) {
    }
}
