package tr.com.cadviewer.project;

import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MaterialItemRepository extends JpaRepository<MaterialItem, UUID> {
    List<MaterialItem> findAllByEstimate_IdOrderByItemOrderAsc(UUID estimate);
}
