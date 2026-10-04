package tr.com.cadviewer.common.file;

import static org.junit.jupiter.api.Assertions.*;

import java.util.Base64;
import org.junit.jupiter.api.Test;
import tr.com.cadviewer.common.exception.InvalidFileException;

class PngFileValidatorTest {
    private static final byte[] ONE_PIXEL = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");

    private final PngFileValidator validator = new PngFileValidator();

    @Test
    void acceptsStructurallyValidPng() {
        assertArrayEquals(ONE_PIXEL, validator.validate(ONE_PIXEL, 2 * 1024 * 1024, "Logo"));
    }

    @Test
    void rejectsBadCrcTrailingDataAndOversizedPayload() {
        byte[] corrupt = ONE_PIXEL.clone();
        corrupt[corrupt.length - 5] ^= 1;
        assertThrows(InvalidFileException.class,
                () -> validator.validate(corrupt, 2 * 1024 * 1024, "Logo"));

        byte[] trailing = java.util.Arrays.copyOf(ONE_PIXEL, ONE_PIXEL.length + 1);
        assertThrows(InvalidFileException.class,
                () -> validator.validate(trailing, 2 * 1024 * 1024, "Logo"));

        assertThrows(InvalidFileException.class,
                () -> validator.validate(ONE_PIXEL, ONE_PIXEL.length - 1, "Logo"));
    }
}
