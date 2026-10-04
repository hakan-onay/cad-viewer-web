package tr.com.cadviewer.project;

import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MaterialEstimateRepository extends JpaRepository<MaterialEstimate, UUID> {
    Optional<MaterialEstimate> findByRevision_Id(UUID revision);
}
