package tr.com.cadviewer.user;

import java.time.Instant;
import java.util.Locale;
import java.util.regex.Pattern;
import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.company.Company;

@Entity
@Table(name = "user_accounts")
public class UserAccount extends AuditableEntity {
    private static final Pattern USERNAME_PATTERN = Pattern.compile(
            "^[a-z0-9](?:[a-z0-9._-]{1,62}[a-z0-9])$");

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "company_id", nullable = false)
    private Company company;
    @Column(name = "username_normalized", nullable = false, unique = true, length = 64)
    private String usernameNormalized;
    @Column(name = "full_name", nullable = false, length = 160)
    private String fullName;
    @Column(name = "password_hash", nullable = false, length = 255)
    private String passwordHash;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private UserRole role;
    @Column(nullable = false)
    private boolean enabled = true;
    @Column(name = "failed_login_attempts", nullable = false)
    private int failedLoginAttempts;
    @Column(name = "locked_until")
    private Instant lockedUntil;
    @Column(name = "last_login_at")
    private Instant lastLoginAt;
    @Column(nullable = false, length = 40)
    private String phone = "";
    @Column(name = "must_change_password", nullable = false)
    private boolean mustChangePassword;
    @Column(nullable = false)
    private boolean deleted;
    @Column(name = "auth_version", nullable = false)
    private long authVersion;
    @Column(name = "deleted_at")
    private Instant deletedAt;

    protected UserAccount() {
    }

    public UserAccount(Company company, String username, String fullName, String hash, UserRole role) {
        this.company = company;
        this.usernameNormalized = requireValidUsername(username);
        this.fullName = required(fullName);
        this.passwordHash = hash;
        this.role = role;
    }

    public static String normalizeUsername(String v) {
        return v == null ? "" : v.trim().toLowerCase(Locale.ROOT);
    }

    public static String requireValidUsername(String value) {
        String normalized = normalizeUsername(value);
        if (!USERNAME_PATTERN.matcher(normalized).matches()
                || normalized.startsWith("deleted-")
                || normalized.startsWith("migrated-")) {
            throw new IllegalArgumentException(
                    "Kullanıcı adı 3-64 karakter olmalı; yalnız küçük harf, rakam, nokta, tire ve alt çizgi içermeli ve sistem öneki kullanmamalıdır.");
        }
        return normalized;
    }

    public void loginFailure(int max, Instant until) {
        failedLoginAttempts++;
        if (failedLoginAttempts >= max) {
            lockedUntil = until;
            failedLoginAttempts = 0;
        }
    }

    public void loginSuccess() {
        failedLoginAttempts = 0;
        lockedUntil = null;
        lastLoginAt = Instant.now();
    }

    public void updateProfile(String fullName, String username) {
        this.fullName = required(fullName);
        String normalized = requireValidUsername(username);
        if (!normalized.equals(this.usernameNormalized)) authVersion++;
        this.usernameNormalized = normalized;
    }

    /**
     * Kullanıcının kendi belirlediği kalıcı şifre. Zorunlu değişim bayrağı düşer.
     */
    public void changePassword(String hash) {
        if (hash == null || hash.isBlank())
            throw new IllegalArgumentException("Şifre özeti boş olamaz.");
        this.passwordHash = hash;
        this.mustChangePassword = false;
        authVersion++;
    }

    /**
     * Yönetici tarafından atanan geçici şifre. Kullanıcı ilk girişte kendi
     * şifresini belirleyene kadar zorunlu değişim bayrağı açık kalır.
     */
    public void assignTemporaryPassword(String hash) {
        if (hash == null || hash.isBlank())
            throw new IllegalArgumentException("Şifre özeti boş olamaz.");
        this.passwordHash = hash;
        this.mustChangePassword = true;
        this.failedLoginAttempts = 0;
        this.lockedUntil = null;
        authVersion++;
    }

    /**
     * Yalnızca kimlik/rol/durum alanlarını günceller. Zorunlu şifre değişimi
     * bayrağına dokunmaz; o bayrak sadece assignTemporaryPassword ve
     * changePassword üzerinden yönetilir. Aksi hâlde profil güncellemesi geçici
     * şifre akışını sessizce iptal ediyordu.
     */
    public void updateAdministration(Company company, String username, String fullName, String phone, UserRole role,
            boolean enabled) {
        if (role == UserRole.SUPERUSER)
            throw new IllegalArgumentException("SuperUser hesabı bu ekrandan değiştirilemez.");
        Company nextCompany = java.util.Objects.requireNonNull(company);
        String nextUsername = requireValidUsername(username);
        UserRole nextRole = java.util.Objects.requireNonNull(role);
        if (!java.util.Objects.equals(this.company == null ? null : this.company.getId(), nextCompany.getId())
                || !java.util.Objects.equals(this.usernameNormalized, nextUsername)
                || this.role != nextRole
                || this.enabled != enabled) {
            authVersion++;
        }
        this.company = nextCompany;
        this.usernameNormalized = nextUsername;
        this.fullName = required(fullName);
        this.phone = trim(phone, 40);
        this.role = nextRole;
        this.enabled = enabled;
    }

    public void setEnabled(boolean enabled) {
        if (role == UserRole.SUPERUSER && !enabled)
            throw new IllegalArgumentException("SuperUser hesabı pasifleştirilemez.");
        if (this.enabled != enabled) authVersion++;
        this.enabled = enabled;
    }

    public void requirePasswordChange(boolean required) {
        if (this.mustChangePassword != required) authVersion++;
        this.mustChangePassword = required;
    }

    public void deleteAccount() {
        if (role == UserRole.SUPERUSER)
            throw new IllegalArgumentException("SuperUser hesabı silinemez.");
        authVersion++;
        this.enabled = false;
        this.deleted = true;
        this.deletedAt = Instant.now();
        this.mustChangePassword = false;
        this.phone = "";
        this.fullName = "Silinmiş Kullanıcı";
        this.usernameNormalized = "deleted-" + getId();
    }

    public boolean isLocked() {
        return lockedUntil != null && lockedUntil.isAfter(Instant.now());
    }

    public Company getCompany() {
        return company;
    }

    public String getUsernameNormalized() {
        return usernameNormalized;
    }

    public String getFullName() {
        return fullName;
    }

    public String getPasswordHash() {
        return passwordHash;
    }

    public UserRole getRole() {
        return role;
    }

    public boolean isEnabled() {
        return enabled;
    }

    public Instant getLockedUntil() {
        return lockedUntil;
    }

    public Instant getLastLoginAt() {
        return lastLoginAt;
    }

    public String getPhone() {
        return phone;
    }

    public boolean isMustChangePassword() {
        return mustChangePassword;
    }

    public boolean isDeleted() {
        return deleted;
    }

    public Instant getDeletedAt() {
        return deletedAt;
    }

    public long getAuthVersion() {
        return authVersion;
    }

    private static String required(String v) {
        String x = v == null ? "" : v.trim();
        if (x.isBlank())
            throw new IllegalArgumentException("Ad soyad boş olamaz.");
        return x.length() > 160 ? x.substring(0, 160) : x;
    }

    private static String trim(String value, int maxLength) {
        String normalized = value == null ? "" : value.trim();
        return normalized.length() > maxLength ? normalized.substring(0, maxLength) : normalized;
    }
}
