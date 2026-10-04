package tr.com.cadviewer.common.file;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.CRC32;

import org.springframework.stereotype.Component;

import tr.com.cadviewer.common.exception.InvalidFileException;

/** Boyut, chunk sınırı ve CRC denetimi yapan hafif PNG doğrulayıcı. */
@Component
public class PngFileValidator {
    private static final byte[] SIGNATURE = {
            (byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
    };
    private static final int MAX_DIMENSION = 4096;
    private static final long MAX_PIXELS = 16_000_000L;

    public byte[] validate(byte[] input, int maxBytes, String label) {
        byte[] bytes = input == null ? new byte[0] : input;
        if (bytes.length == 0 || bytes.length > maxBytes) {
            throw new InvalidFileException(label + " boş olamaz ve 2 MB sınırını aşamaz.");
        }
        if (bytes.length < SIGNATURE.length ||
                !Arrays.equals(SIGNATURE, Arrays.copyOf(bytes, SIGNATURE.length))) {
            throw new InvalidFileException("Yalnızca geçerli PNG dosyası kabul edilir.");
        }

        int offset = SIGNATURE.length;
        boolean ihdr = false;
        boolean idat = false;
        boolean iend = false;
        int chunks = 0;

        while (offset < bytes.length) {
            if (++chunks > 10_000 || bytes.length - offset < 12) invalid();
            int length = ByteBuffer.wrap(bytes, offset, 4).order(ByteOrder.BIG_ENDIAN).getInt();
            if (length < 0 || length > bytes.length - offset - 12) invalid();

            int typeOffset = offset + 4;
            int dataOffset = offset + 8;
            int crcOffset = dataOffset + length;
            String type = new String(bytes, typeOffset, 4, StandardCharsets.US_ASCII);
            if (!type.matches("[A-Za-z]{4}")) invalid();

            CRC32 crc = new CRC32();
            crc.update(bytes, typeOffset, 4 + length);
            long storedCrc = Integer.toUnsignedLong(
                    ByteBuffer.wrap(bytes, crcOffset, 4).order(ByteOrder.BIG_ENDIAN).getInt());
            if (crc.getValue() != storedCrc) invalid();

            if (chunks == 1) {
                if (!"IHDR".equals(type) || length != 13) invalid();
                int width = ByteBuffer.wrap(bytes, dataOffset, 4).order(ByteOrder.BIG_ENDIAN).getInt();
                int height = ByteBuffer.wrap(bytes, dataOffset + 4, 4).order(ByteOrder.BIG_ENDIAN).getInt();
                if (width <= 0 || height <= 0 || width > MAX_DIMENSION || height > MAX_DIMENSION
                        || (long) width * height > MAX_PIXELS) {
                    throw new InvalidFileException("PNG boyutları en fazla 4096×4096 ve 16 milyon piksel olabilir.");
                }
                ihdr = true;
            } else if ("IHDR".equals(type)) {
                invalid();
            }

            if ("IDAT".equals(type)) idat = true;
            offset = crcOffset + 4;

            if ("IEND".equals(type)) {
                if (length != 0 || offset != bytes.length) invalid();
                iend = true;
                break;
            }
        }

        if (!ihdr || !idat || !iend) invalid();
        return bytes;
    }

    private static void invalid() {
        throw new InvalidFileException("PNG dosya yapısı veya bütünlük bilgisi geçersiz.");
    }
}
