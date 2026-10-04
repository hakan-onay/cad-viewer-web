package tr.com.cadviewer.share;

import java.time.Instant;
import java.util.*;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;

public interface ProjectShareRepository extends JpaRepository<ProjectShare, UUID> {
    List<ProjectShare> findTop100ByProject_IdOrderByCreatedAtDesc(UUID projectId);

    Optional<ProjectShare> findByIdAndProject_Id(UUID id, UUID projectId);

    @Query("""
            select s from ProjectShare s
            join fetch s.project p
            join fetch p.company
            join fetch p.fileBlob
            left join fetch p.currentRevision
            where s.tokenHash=:tokenHash
              and s.revokedAt is null
              and (s.expiresAt is null or s.expiresAt>:now)
              and p.deleted=false
              and p.company.active=true
            """)
    Optional<ProjectShare> findActiveByTokenHash(@Param("tokenHash") String tokenHash,
            @Param("now") Instant now);

    @Modifying
    @Query("update ProjectShare s set s.revokedAt=current_timestamp where s.project.id=:projectId and s.revokedAt is null")
    int revokeActiveForProject(@Param("projectId") UUID projectId);
}
