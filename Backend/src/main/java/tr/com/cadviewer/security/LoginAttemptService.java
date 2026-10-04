package tr.com.cadviewer.security;

import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import tr.com.cadviewer.config.SecurityProperties;
import tr.com.cadviewer.user.*;

@Service
public class LoginAttemptService {
    private final UserAccountRepository users;
    private final SecurityProperties p;

    public LoginAttemptService(UserAccountRepository u, SecurityProperties p) {
        users = u;
        this.p = p;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordFailure(String username) {
        users.findByUsernameNormalizedForUpdate(UserAccount.normalizeUsername(username))
                .ifPresent(u -> u.loginFailure(p.loginMaxAttempts(), Instant.now().plus(p.accountLockDuration())));
    }
}
