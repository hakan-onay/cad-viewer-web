package tr.com.cadviewer.storage;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tr.com.cadviewer.common.exception.InvalidFileException;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.company.Company;

@Service
public class FtpCadFileStorage implements CadFileStorage {
    private final CadFileBlobRepository blobs;
    private final CadFileSignatureValidator validator;
    private final ManagedFileStorage files;
    private final JdbcTemplate jdbc;

    public FtpCadFileStorage(CadFileBlobRepository blobs, CadFileSignatureValidator validator,
            ManagedFileStorage files, JdbcTemplate jdbc) {
        this.blobs = blobs;
        this.validator = validator;
        this.files = files;
        this.jdbc = jdbc;
    }

    @Override
    @Transactional
    public CadFileBlob store(Company company, MultipartFile file) {
        var valid = validator.validate(file);
        Fingerprint fingerprint = fingerprint(file);
        String expectedStorageKey = StorageKeyFactory.cad(company.getId(), fingerprint.sha256(), valid.format());

        // Aynı şirket + aynı içerik eşzamanlı yüklenirse yalnız tek FTP nesnesi
        // ve tek metadata satırı oluşur.
        lockUpload(expectedStorageKey);
        Optional<CadFileBlob> duplicate = blobs.findFirstByCompany_IdAndSha256(
                company.getId(), fingerprint.sha256());
        if (duplicate.isPresent()) {
            return duplicate.get();
        }

        String storageKey;
        try (InputStream input = file.getInputStream()) {
            storageKey = files.storeCad(company.getId(), fingerprint.sha256(), valid.format(), input,
                    fingerprint.size());
        } catch (IOException error) {
            throw new InvalidFileException("CAD dosyası FTP deposuna aktarılırken okunamadı.");
        }

        return blobs.saveAndFlush(new CadFileBlob(company, valid.filename(), valid.format(), valid.contentType(),
                fingerprint.size(), fingerprint.sha256(), storageKey));
    }

    @Override
    @Transactional(readOnly = true)
    public void stream(UUID id, OutputStream output) {
        CadFileBlob blob = blobs.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("CAD dosyası bulunamadı."));
        if (blob.isStoredRemotely()) {
            files.stream(blob.getStorageKey(), output);
            return;
        }

        // V11 öncesi kayıtlar arka plandaki geçiş tamamlanana kadar okunabilir.
        int[] chunkCount = { 0 };
        jdbc.query(connection -> {
            var statement = connection.prepareStatement(
                    "select data from cad_file_chunks where blob_id=? order by chunk_index");
            statement.setObject(1, id);
            statement.setFetchSize(8);
            return statement;
        }, result -> {
            try {
                output.write(result.getBytes(1));
                chunkCount[0]++;
            } catch (IOException error) {
                throw new UncheckedIOException(error);
            }
        });
        if (chunkCount[0] == 0) {
            throw new ResourceNotFoundException("CAD dosya içeriği bulunamadı.");
        }
    }

    private void lockUpload(String storageKey) {
        jdbc.query(
                "select pg_advisory_xact_lock(hashtextextended(?, 0))",
                statement -> statement.setString(1, storageKey),
                result -> {
                    // Transaction-scoped kilidin sonucunu tüketmek yeterlidir.
                });
    }

    private static Fingerprint fingerprint(MultipartFile file) {
        MessageDigest digest = digest();
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        try (InputStream input = file.getInputStream()) {
            int count;
            while ((count = input.read(buffer)) != -1) {
                digest.update(buffer, 0, count);
                total += count;
            }
        } catch (IOException error) {
            throw new InvalidFileException("CAD dosyası okunamadı.");
        }
        if (total != file.getSize()) {
            throw new InvalidFileException("CAD dosyası eksik okundu.");
        }
        return new Fingerprint(HexFormat.of().formatHex(digest.digest()), total);
    }

    private static MessageDigest digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private record Fingerprint(String sha256, long size) {
    }
}
