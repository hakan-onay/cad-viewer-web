package tr.com.cadviewer.storage;

import java.io.InputStream;
import java.io.OutputStream;

public interface ObjectStorage {
    /**
     * @return true dosya bu çağrıda oluşturulduysa, aynı anahtar, boyut ve
     *         SHA-256 içeriğindeki dosya zaten varsa false
     */
    boolean put(String key, InputStream input, long expectedSize, String expectedSha256);

    void stream(String key, OutputStream output);

    byte[] read(String key, int maxBytes);

    void delete(String key);
}
