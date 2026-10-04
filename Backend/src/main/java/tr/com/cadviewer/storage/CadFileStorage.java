package tr.com.cadviewer.storage;

import java.io.OutputStream;
import java.util.UUID;
import org.springframework.web.multipart.MultipartFile;
import tr.com.cadviewer.company.Company;

public interface CadFileStorage {
    CadFileBlob store(Company company, MultipartFile file);

    void stream(UUID id, OutputStream output);
}
