package tr.com.cadviewer.user;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import tr.com.cadviewer.company.Company;

class UserAccountSecurityTest {
    @Test
    void normalizesAndValidatesUsernameWithoutLocaleDependentCharacters() {
        assertEquals("hakan.test", UserAccount.normalizeUsername("  HAKAN.TEST "));
        assertEquals("", UserAccount.normalizeUsername(null));
        assertEquals("hakan_test-2", UserAccount.requireValidUsername(" HAKAN_TEST-2 "));
        assertThrows(IllegalArgumentException.class, () -> UserAccount.requireValidUsername("ab"));
        assertThrows(IllegalArgumentException.class, () -> UserAccount.requireValidUsername("hakan@example.com"));
        assertThrows(IllegalArgumentException.class,
                () -> UserAccount.requireValidUsername("deleted-00000000-0000-0000-0000-000000000000"));
        assertThrows(IllegalArgumentException.class,
                () -> UserAccount.requireValidUsername("migrated-system-name"));
    }

    @Test
    void locksOnlyAfterConfiguredFailureThreshold() {
        UserAccount user = user();
        Instant until = Instant.now().plusSeconds(900);

        user.loginFailure(3, until);
        user.loginFailure(3, until);
        assertFalse(user.isLocked());

        user.loginFailure(3, until);
        assertTrue(user.isLocked());
        assertEquals(until, user.getLockedUntil());
    }

    @Test
    void successfulLoginClearsLockAndRecordsLoginTime() {
        UserAccount user = user();
        user.loginFailure(1, Instant.now().plusSeconds(900));
        assertTrue(user.isLocked());

        user.loginSuccess();

        assertFalse(user.isLocked());
        assertNotNull(user.getLastLoginAt());
    }

    @Test
    void passwordHashCanNeverBeBlank() {
        UserAccount user = user();
        assertThrows(IllegalArgumentException.class, () -> user.changePassword(" "));
    }

    @Test
    void accountAndCompanyStatusRoundTripsInvalidateEarlierTokens() {
        Company company = new Company("Test Şirketi", "company@example.com");
        UserAccount user = new UserAccount(company, "test.user", "Test Kullanıcı",
                "argon2-hash", UserRole.USER);

        user.setEnabled(false);
        user.setEnabled(true);
        company.setActive(false);
        company.setActive(true);

        assertEquals(2, user.getAuthVersion());
        assertEquals(2, company.getAuthVersion());
    }

    private static UserAccount user() {
        return new UserAccount(new Company("Test Şirketi", "company@example.com"),
                "test.user", "Test Kullanıcı", "argon2-hash", UserRole.COMPANY_ADMIN);
    }
}
