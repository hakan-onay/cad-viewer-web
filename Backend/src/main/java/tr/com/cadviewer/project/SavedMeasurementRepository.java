package tr.com.cadviewer.project;

import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SavedMeasurementRepository extends JpaRepository<SavedMeasurement, UUID> {
    List<SavedMeasurement> findAllByRevision_IdOrderByMeasuredAtAsc(UUID revision);
}
