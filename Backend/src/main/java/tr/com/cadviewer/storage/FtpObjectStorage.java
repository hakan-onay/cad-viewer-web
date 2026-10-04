package tr.com.cadviewer.storage;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.DigestOutputStream;
import java.time.Duration;
import java.util.HexFormat;
import java.util.UUID;
import org.apache.commons.net.ftp.FTP;
import org.apache.commons.net.ftp.FTPClient;
import org.apache.commons.net.ftp.FTPFile;
import org.apache.commons.net.ftp.FTPReply;
import org.apache.commons.net.ftp.FTPSClient;
import org.springframework.stereotype.Service;
import tr.com.cadviewer.common.exception.InvalidFileException;
import tr.com.cadviewer.common.exception.StorageUnavailableException;
import tr.com.cadviewer.config.FtpStorageProperties;

@Service
public class FtpObjectStorage implements ObjectStorage {
    private static final int BUFFER_SIZE = 128 * 1024;
    private final FtpStorageProperties properties;

    public FtpObjectStorage(FtpStorageProperties properties) {
        this.properties = properties;
    }

    @Override
    public boolean put(String key, InputStream input, long expectedSize, String expectedSha256) {
        String path = remotePath(key);
        return withClient(client -> {
            FTPFile existing = findFile(client, path);
            if (existing != null) {
                if (existing.isFile() && existing.getSize() == expectedSize
                        && matchesHash(client, path, expectedSha256)) {
                    return false;
                }
                throw unavailable("Dosya deposunda aynı anahtarla farklı bir kayıt bulundu.");
            }

            ensureParentDirectories(client, path);
            String temporaryPath = path + ".upload-" + UUID.randomUUID() + ".tmp";
            try {
                upload(client, temporaryPath, input, expectedSize, expectedSha256);
                if (!client.rename(temporaryPath, path)) {
                    existing = findFile(client, path);
                    if (existing != null && existing.isFile() && existing.getSize() == expectedSize
                            && matchesHash(client, path, expectedSha256)) {
                        client.deleteFile(temporaryPath);
                        return false;
                    }
                    throw unavailable("Dosya deposundaki geçici kayıt tamamlanamadı.");
                }
                return true;
            } catch (RuntimeException | IOException error) {
                try {
                    client.deleteFile(temporaryPath);
                } catch (IOException ignored) {
                    // Geçici dosya sonraki FTP bakımında temizlenebilir.
                }
                throw error;
            }
        }, "Dosya FTP deposuna yazılamadı.");
    }

    @Override
    public void stream(String key, OutputStream output) {
        String path = remotePath(key);
        withClient(client -> {
            if (!client.retrieveFile(path, output)) {
                throw unavailable("Dosya FTP deposunda bulunamadı.");
            }
            return null;
        }, "Dosya FTP deposundan okunamadı.");
    }

    @Override
    public byte[] read(String key, int maxBytes) {
        if (maxBytes < 1) {
            throw new IllegalArgumentException("Okuma sınırı pozitif olmalıdır.");
        }
        LimitedByteArrayOutputStream output = new LimitedByteArrayOutputStream(maxBytes);
        try {
            stream(key, output);
        } catch (SizeLimitExceededException error) {
            throw unavailable("FTP deposundaki dosya izin verilen boyutu aşıyor.", error);
        }
        return output.toByteArray();
    }

    @Override
    public void delete(String key) {
        String path = remotePath(key);
        withClient(client -> {
            if (!client.deleteFile(path) && client.getReplyCode() != 550) {
                throw unavailable("FTP deposundaki dosya silinemedi.");
            }
            return null;
        }, "FTP deposundaki dosya silinemedi.");
    }

    private FTPClient connect() throws IOException {
        FTPClient client;
        if (properties.tlsEnabled()) {
            FTPSClient secureClient = new FTPSClient(properties.implicitTls());
            secureClient.setEndpointCheckingEnabled(true);
            secureClient.setEnabledProtocols(new String[] { "TLSv1.3", "TLSv1.2" });
            client = secureClient;
        } else {
            client = new FTPClient();
        }

        client.setConnectTimeout(toMillis(properties.connectTimeout()));
        client.setDefaultTimeout(toMillis(properties.connectTimeout()));
        client.setDataTimeout(properties.dataTimeout());
        client.setBufferSize(BUFFER_SIZE);
        client.setControlEncoding("UTF-8");
        client.setAutodetectUTF8(true);
        client.setRemoteVerificationEnabled(true);
        client.connect(properties.host(), properties.port());
        if (!FTPReply.isPositiveCompletion(client.getReplyCode())) {
            disconnect(client);
            throw new IOException("FTP sunucusu bağlantıyı kabul etmedi.");
        }
        if (!client.login(properties.username(), properties.password())) {
            disconnect(client);
            throw new IOException("FTP kimlik doğrulaması başarısız.");
        }

        if (client instanceof FTPSClient secureClient) {
            secureClient.execPBSZ(0);
            secureClient.execPROT("P");
        }
        if (!client.setFileType(FTP.BINARY_FILE_TYPE)) {
            disconnect(client);
            throw new IOException("FTP binary aktarım modu açılamadı.");
        }
        if (properties.passiveMode()) {
            client.enterLocalPassiveMode();
        } else {
            client.enterLocalActiveMode();
        }
        return client;
    }

    private static void upload(FTPClient client, String path, InputStream input,
            long expectedSize, String expectedSha256) throws IOException {
        MessageDigest digest = digest();
        long total = 0;
        OutputStream remote = client.storeFileStream(path);
        if (remote == null) {
            throw new IOException("FTP veri bağlantısı açılamadı.");
        }

        byte[] buffer = new byte[BUFFER_SIZE];
        try (remote) {
            int count;
            while ((count = input.read(buffer)) != -1) {
                remote.write(buffer, 0, count);
                digest.update(buffer, 0, count);
                total += count;
            }
        }

        if (!client.completePendingCommand()) {
            throw new IOException("FTP yükleme komutu tamamlanamadı.");
        }
        String actualHash = HexFormat.of().formatHex(digest.digest());
        if (total != expectedSize || (expectedSha256 != null && !expectedSha256.equalsIgnoreCase(actualHash))) {
            throw new InvalidFileException("Dosya FTP aktarımı sırasında değişti veya eksik okundu.");
        }
    }

    private static MessageDigest digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private void ensureParentDirectories(FTPClient client, String path) throws IOException {
        int separator = path.lastIndexOf('/');
        if (separator < 1) {
            return;
        }
        String originalDirectory = client.printWorkingDirectory();
        String[] segments = path.substring(0, separator).split("/");
        StringBuilder current = new StringBuilder();
        for (String segment : segments) {
            if (current.length() > 0) {
                current.append('/');
            }
            current.append(segment);
            String directory = current.toString();
            if (!client.changeWorkingDirectory(directory) && !client.makeDirectory(directory)) {
                throw new IOException("FTP hedef klasörü oluşturulamadı.");
            }
            if (originalDirectory != null && !client.changeWorkingDirectory(originalDirectory)) {
                throw new IOException("FTP başlangıç klasörüne dönülemedi.");
            }
        }
    }

    /** MLST desteklemeyen eski FTP sunucularında LIST ile geriye düşer. */
    private static FTPFile findFile(FTPClient client, String path) throws IOException {
        FTPFile file = client.mlistFile(path);
        if (file != null) {
            return file;
        }
        FTPFile[] listed = client.listFiles(path);
        if (listed != null && listed.length == 1 && listed[0].isFile()) {
            return listed[0];
        }
        return null;
    }

    private static boolean matchesHash(FTPClient client, String path, String expectedSha256) throws IOException {
        if (expectedSha256 == null) {
            return true;
        }
        MessageDigest digest = digest();
        try (DigestOutputStream output = new DigestOutputStream(OutputStream.nullOutputStream(), digest)) {
            if (!client.retrieveFile(path, output)) {
                throw new IOException("FTP deposundaki mevcut dosya doğrulanamadı.");
            }
        }
        String actual = HexFormat.of().formatHex(digest.digest());
        return expectedSha256.equalsIgnoreCase(actual);
    }

    private String remotePath(String key) {
        String normalized = key == null ? "" : key.trim().replace('\\', '/');
        if (normalized.isBlank() || normalized.length() > 700 || normalized.startsWith("/")
                || normalized.contains("..") || normalized.contains("//")
                || !normalized.matches("[A-Za-z0-9._/-]+")) {
            throw new IllegalArgumentException("Dosya deposu anahtarı geçersiz.");
        }
        return properties.basePath() + "/" + normalized;
    }

    private <T> T withClient(FtpOperation<T> operation, String publicMessage) {
        FTPClient client = null;
        try {
            client = connect();
            return operation.apply(client);
        } catch (InvalidFileException | StorageUnavailableException error) {
            throw error;
        } catch (IOException error) {
            throw unavailable(publicMessage, error);
        } finally {
            disconnect(client);
        }
    }

    private static int toMillis(Duration duration) {
        return Math.toIntExact(duration.toMillis());
    }

    private static void disconnect(FTPClient client) {
        if (client == null || !client.isConnected()) {
            return;
        }
        try {
            client.logout();
        } catch (IOException ignored) {
            // Bağlantı yine de aşağıda kapatılır.
        }
        try {
            client.disconnect();
        } catch (IOException ignored) {
            // İşlem sonucu değişmez.
        }
    }

    private static StorageUnavailableException unavailable(String message) {
        return new StorageUnavailableException(message);
    }

    private static StorageUnavailableException unavailable(String message, Throwable cause) {
        return new StorageUnavailableException(message, cause);
    }

    @FunctionalInterface
    private interface FtpOperation<T> {
        T apply(FTPClient client) throws IOException;
    }

    private static final class LimitedByteArrayOutputStream extends ByteArrayOutputStream {
        private final int limit;

        private LimitedByteArrayOutputStream(int limit) {
            this.limit = limit;
        }

        @Override
        public synchronized void write(int value) {
            ensureCapacityWithinLimit(1);
            super.write(value);
        }

        @Override
        public synchronized void write(byte[] bytes, int offset, int length) {
            ensureCapacityWithinLimit(length);
            super.write(bytes, offset, length);
        }

        private void ensureCapacityWithinLimit(int extraBytes) {
            if ((long) count + extraBytes > limit) {
                throw new SizeLimitExceededException();
            }
        }
    }

    private static final class SizeLimitExceededException extends RuntimeException {
    }
}
