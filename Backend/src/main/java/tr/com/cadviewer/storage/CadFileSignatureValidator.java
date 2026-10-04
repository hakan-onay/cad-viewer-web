package tr.com.cadviewer.storage;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;
import tr.com.cadviewer.common.exception.InvalidFileException;
import tr.com.cadviewer.config.FileStorageProperties;

@Component
public class CadFileSignatureValidator {
    private final FileStorageProperties p;

    public CadFileSignatureValidator(FileStorageProperties p) {
        this.p = p;
    }

    public ValidatedCadFile validate(MultipartFile f) {
        if (f == null || f.isEmpty())
            throw new InvalidFileException("CAD dosyası boş olamaz.");
        if (f.getSize() > p.maxSizeBytes())
            throw new InvalidFileException("CAD dosyası boyut sınırını aşıyor.");
        String name = safe(f.getOriginalFilename());
        CadFileFormat format = extension(name);
        byte[] prefix = prefix(f);
        if (format == CadFileFormat.DWG && !dwg(prefix))
            throw new InvalidFileException("DWG dosya imzası geçerli değil.");
        if (format == CadFileFormat.DXF && !dxf(prefix))
            throw new InvalidFileException("DXF başlangıcı geçerli değil.");
        return new ValidatedCadFile(name, format, format == CadFileFormat.DWG ? "application/acad" : "application/dxf");
    }

    private static byte[] prefix(MultipartFile f) {
        try (InputStream in = f.getInputStream()) {
            return in.readNBytes(512);
        } catch (IOException e) {
            throw new InvalidFileException("Dosya başlangıcı okunamadı.");
        }
    }

    private static boolean dwg(byte[] b) {
        return b.length >= 6 && new String(b, 0, 6, StandardCharsets.US_ASCII).matches("AC10\\d{2}");
    }

    private static boolean dxf(byte[] b) {
        String s = new String(b, StandardCharsets.ISO_8859_1).replace("\r", "").toUpperCase(Locale.ROOT);
        return s.contains("SECTION") && (s.startsWith("0\n") || s.startsWith("999\n") || s.contains("\n0\nSECTION"));
    }

    private static CadFileFormat extension(String n) {
        String x = n.toLowerCase(Locale.ROOT);
        if (x.endsWith(".dwg"))
            return CadFileFormat.DWG;
        if (x.endsWith(".dxf"))
            return CadFileFormat.DXF;
        throw new InvalidFileException("Yalnızca .dwg ve .dxf yüklenebilir.");
    }

    private static String safe(String n) {
        String x = (n == null ? "cad-file" : n.replace('\\', '/'));
        x = x.substring(x.lastIndexOf('/') + 1).replaceAll("[\\p{Cntrl}]", "").trim();
        if (x.isBlank())
            throw new InvalidFileException("Dosya adı geçersiz.");
        return x.length() > 255 ? x.substring(x.length() - 255) : x;
    }

    public record ValidatedCadFile(String filename, CadFileFormat format, String contentType) {
    }
}
