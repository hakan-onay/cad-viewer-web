package tr.com.cadviewer.user;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.time.Instant;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;
import tr.com.cadviewer.security.AccountAccessView;
import tr.com.cadviewer.security.AuthenticationAccountView;

public interface UserAccountRepository extends JpaRepository<UserAccount, UUID> {

    @EntityGraph(attributePaths = "company")
    Optional<UserAccount> findByUsernameNormalized(String username);

    boolean existsByUsernameNormalized(String username);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from UserAccount u where u.usernameNormalized=:username")
    Optional<UserAccount> findByUsernameNormalizedForUpdate(@Param("username") String username);

    @Query("""
            select new tr.com.cadviewer.security.AuthenticationAccountView(
                u.usernameNormalized, u.passwordHash, u.role, u.enabled, u.deleted,
                u.lockedUntil, u.company.active
            )
            from UserAccount u
            where u.usernameNormalized=:username
            """)
    Optional<AuthenticationAccountView> findAuthenticationView(@Param("username") String username);

    @Query("""
            select new tr.com.cadviewer.security.AccountAccessView(
                u.id, u.company.id, u.usernameNormalized, u.role, u.authVersion, u.company.authVersion,
                u.enabled, u.deleted,
                u.mustChangePassword, u.company.active
            )
            from UserAccount u
            where u.id=:id
            """)
    Optional<AccountAccessView> findAccessView(@Param("id") UUID id);

    @EntityGraph(attributePaths = "company")
    Optional<UserAccount> findWithCompanyById(UUID id);

    @EntityGraph(attributePaths = "company")
    List<UserAccount> findAllByRoleNotAndDeletedFalseOrderByCreatedAtDesc(
            UserRole role
    );

    @EntityGraph(attributePaths = "company")
    List<UserAccount> findAllByCompany_IdAndRoleNotAndDeletedFalseOrderByCreatedAtDesc(
            UUID companyId,
            UserRole role
    );

    @EntityGraph(attributePaths = "company")
    List<UserAccount> findAllByRoleAndDeletedFalseOrderByCreatedAtDesc(UserRole role);

    @EntityGraph(attributePaths = "company")
    List<UserAccount> findAllByCompany_IdAndRoleAndDeletedFalseOrderByCreatedAtDesc(
            UUID companyId,
            UserRole role
    );

    /** Yönetim listesinde şirket logosu ve parola özeti gibi ağır/gizli alanları taşımaz. */
    @Query("""
            select
                u.id as id,
                u.fullName as fullName,
                u.usernameNormalized as username,
                u.phone as phone,
                u.company.id as companyId,
                u.role as role,
                u.enabled as active,
                u.mustChangePassword as mustChangePassword,
                u.createdAt as createdAt,
                u.lastLoginAt as lastLoginAt
            from UserAccount u
            where u.role=:role and u.deleted=false
            order by u.createdAt desc
            """)
    List<AdminUserRow> findAdminUserRowsByRole(@Param("role") UserRole role);

    @Query("""
            select
                u.id as id,
                u.fullName as fullName,
                u.usernameNormalized as username,
                u.phone as phone,
                u.company.id as companyId,
                u.role as role,
                u.enabled as active,
                u.mustChangePassword as mustChangePassword,
                u.createdAt as createdAt,
                u.lastLoginAt as lastLoginAt
            from UserAccount u
            where u.company.id=:companyId and u.role=:role and u.deleted=false
            order by u.createdAt desc
            """)
    List<AdminUserRow> findAdminUserRowsByCompanyAndRole(
            @Param("companyId") UUID companyId,
            @Param("role") UserRole role);

    long countByRole(UserRole role);

    long countByRoleNotAndDeletedFalse(UserRole role);

    long countByRoleNotAndDeletedFalseAndEnabledTrue(UserRole role);

    long countByRoleAndDeletedFalse(UserRole role);

    long countByRoleAndDeletedFalseAndEnabledTrue(UserRole role);

    boolean existsByCompany_IdAndRoleAndDeletedFalse(UUID companyId, UserRole role);

    boolean existsByCompany_IdAndRoleAndDeletedFalseAndIdNot(UUID companyId, UserRole role, UUID id);

    Optional<UserAccount> findFirstByRole(UserRole role);

    List<UserAccount> findAllByCompany_IdAndRoleNotAndDeletedFalse(
            UUID companyId,
            UserRole role
    );

    long countByCompany_IdAndRoleAndEnabledTrueAndDeletedFalse(
            UUID companyId,
            UserRole role
    );

    interface AdminUserRow {
        UUID getId();
        String getFullName();
        String getUsername();
        String getPhone();
        UUID getCompanyId();
        UserRole getRole();
        boolean getActive();
        boolean getMustChangePassword();
        Instant getCreatedAt();
        Instant getLastLoginAt();
    }
}
