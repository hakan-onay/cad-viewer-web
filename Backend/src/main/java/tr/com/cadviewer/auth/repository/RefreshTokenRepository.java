package tr.com.cadviewer.auth.repository;

import java.time.Instant;
import java.util.*;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;
import tr.com.cadviewer.auth.model.RefreshToken;

public interface RefreshTokenRepository extends JpaRepository<RefreshToken, UUID> {
    @EntityGraph(attributePaths = { "user", "user.company" })
    Optional<RefreshToken> findByTokenHash(String hash);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @EntityGraph(attributePaths = { "user", "user.company" })
    @Query("select t from RefreshToken t where t.tokenHash=:hash")
    Optional<RefreshToken> findByTokenHashForUpdate(@Param("hash") String hash);

    @Modifying
    @Query("update RefreshToken t set t.revokedAt=current_timestamp where t.familyId=:family and t.revokedAt is null")
    int revokeFamily(@Param("family") UUID family);

    @Modifying
    @Query("update RefreshToken t set t.revokedAt=current_timestamp where t.user.id=:userId and t.revokedAt is null")
    int revokeAllForUser(@Param("userId") UUID userId);

    @Modifying
    @Query("update RefreshToken t set t.revokedAt=current_timestamp where t.user.company.id=:companyId and t.revokedAt is null")
    int revokeAllForCompany(@Param("companyId") UUID companyId);

    @Modifying
    int deleteByExpiresAtBefore(Instant before);
}
