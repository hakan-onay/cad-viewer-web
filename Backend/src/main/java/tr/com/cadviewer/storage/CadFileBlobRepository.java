package tr.com.cadviewer.storage;

import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CadFileBlobRepository extends JpaRepository<CadFileBlob, UUID> {
    Optional<CadFileBlob> findFirstByCompany_IdAndSha256(UUID company, String hash);
}
