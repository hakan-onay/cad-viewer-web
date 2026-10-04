package tr.com.cadviewer.project;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CadProjectRevisionRepository extends JpaRepository<CadProjectRevision, UUID> {
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from CadProjectRevision r where r.project.id=:projectId and r.revisionNumber < :minimum")
    int deleteOlderThan(@Param("projectId") UUID projectId, @Param("minimum") long minimumRevisionNumber);
}
