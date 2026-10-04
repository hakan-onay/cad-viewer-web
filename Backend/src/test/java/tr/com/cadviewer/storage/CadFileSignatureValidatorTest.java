package tr.com.cadviewer.storage;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import tr.com.cadviewer.common.exception.InvalidFileException;
import tr.com.cadviewer.config.FileStorageProperties;

class CadFileSignatureValidatorTest {
    private CadFileSignatureValidator validator;

    @BeforeEach
    void setUp() {
        validator = new CadFileSignatureValidator(new FileStorageProperties(1024 * 1024, 64 * 1024));
    }

    @Test
    void acceptsDwgOnlyWhenExtensionAndMagicBytesMatch() {
        var file = new MockMultipartFile("file", "plan.dwg", "application/octet-stream",
                "AC1032payload".getBytes(StandardCharsets.US_ASCII));
        var result = validator.validate(file);
        assertEquals(CadFileFormat.DWG, result.format());
        assertEquals("application/acad", result.contentType());
    }

    @Test
    void acceptsAsciiDxfStructure() {
        var file = new MockMultipartFile("file", "plan.dxf", "text/plain",
                "0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n".getBytes(StandardCharsets.US_ASCII));
        assertEquals(CadFileFormat.DXF, validator.validate(file).format());
    }

    @Test
    void rejectsSpoofedExtensionAndUnsupportedType() {
        var spoofed = new MockMultipartFile("file", "malware.dwg", "application/octet-stream",
                "not-a-dwg".getBytes(StandardCharsets.US_ASCII));
        var unsupported = new MockMultipartFile("file", "plan.exe", "application/octet-stream",
                "AC1032payload".getBytes(StandardCharsets.US_ASCII));
        assertThrows(InvalidFileException.class, () -> validator.validate(spoofed));
        assertThrows(InvalidFileException.class, () -> validator.validate(unsupported));
    }

    @Test
    void stripsDirectorySegmentsFromUploadedFilename() {
        var file = new MockMultipartFile("file", "../../secret/plan.dwg", "application/octet-stream",
                "AC1032payload".getBytes(StandardCharsets.US_ASCII));
        assertEquals("plan.dwg", validator.validate(file).filename());
    }

    @Test
    void rejectsEmptyFile() {
        var file = new MockMultipartFile("file", "empty.dxf", "text/plain", new byte[0]);
        assertThrows(InvalidFileException.class, () -> validator.validate(file));
    }
}
