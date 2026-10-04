package tr.com.cadviewer.storage;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tr.com.cadviewer.common.file.PngFileValidator;
import tr.com.cadviewer.config.FtpStorageProperties;

/**
 * V11 öncesi PostgreSQL bytea kayıtlarını kayıpsız biçimde FTP'ye taşır.
 * Her kayıt ayrı transaction'dır: FTP yüklemesi ve doğrulaması bitmeden bytea
 * temizlenmez; transaction geri alınırsa yeni FTP nesnesi de temizlenir.
 */
@Service
public class LegacyBinaryMigrationService {
    private static final Logger log = LoggerFactory.getLogger(LegacyBinaryMigrationService.class);
    private static final int MAX_PNG_BYTES = 2 * 1024 * 1024;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final ManagedFileStorage files;
    private final PngFileValidator pngFiles;
    private final FtpStorageProperties properties;

    public LegacyBinaryMigrationService(JdbcTemplate jdbc, PlatformTransactionManager transactionManager,
            ManagedFileStorage files, PngFileValidator pngFiles, FtpStorageProperties properties) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(transactionManager);
        this.files = files;
        this.pngFiles = pngFiles;
        this.properties = properties;
    }

    @Scheduled(initialDelayString = "${app.storage.ftp.migration-initial-delay:PT20S}",
            fixedDelayString = "${app.storage.ftp.migration-interval:PT1M}")
    public void migrateLegacyBinaryData() {
        if (!properties.legacyMigrationEnabled()) {
            return;
        }

        int cad = migrateCadFiles();
        int companies = migrateCompanyLogos();
        int sponsors = migrateSponsorLogos();
        if (cad + companies + sponsors > 0) {
            log.info("PostgreSQL binary verileri FTP'ye taşındı: cad={}, companyLogos={}, sponsorLogos={}",
                    cad, companies, sponsors);
        }
    }

    private int migrateCadFiles() {
        List<UUID> ids = jdbc.query("""
                select blob.id
                  from cad_file_blobs blob
                 where blob.storage_key is null
                   and exists (select 1 from cad_file_chunks chunk where chunk.blob_id = blob.id)
                 order by blob.created_at
                 limit ?
                """, (row, index) -> row.getObject(1, UUID.class), properties.migrationBatchSize());
        return migrate(ids, "CAD", this::migrateCadFile);
    }

    private boolean migrateCadFile(UUID id) {
        List<LegacyCad> candidates = jdbc.query("""
                select blob.id, blob.company_id, blob.sha256, blob.format, blob.file_size
                  from cad_file_blobs blob
                 where blob.id = ? and blob.storage_key is null
                 for update skip locked
                """, (row, index) -> new LegacyCad(
                        row.getObject("id", UUID.class),
                        row.getObject("company_id", UUID.class),
                        row.getString("sha256"),
                        CadFileFormat.valueOf(row.getString("format")),
                        row.getLong("file_size")), id);
        if (candidates.isEmpty()) {
            return false;
        }

        LegacyCad file = candidates.get(0);
        Path temporary = null;
        try {
            temporary = Files.createTempFile("cadviewer-legacy-", ".cad");
            Fingerprint actual = writeLegacyChunks(file.id(), temporary);
            if (actual.size() != file.size() || !actual.sha256().equalsIgnoreCase(file.sha256())) {
                throw new IllegalStateException("Eski CAD dosyasının boyutu veya SHA-256 özeti eşleşmiyor.");
            }

            String storageKey;
            try (InputStream input = Files.newInputStream(temporary, StandardOpenOption.READ)) {
                storageKey = files.storeCad(file.companyId(), file.sha256(), file.format(), input, file.size());
            }

            int updated = jdbc.update("""
                    update cad_file_blobs
                       set storage_key = ?, chunk_count = 0,
                           version = version + 1, updated_at = current_timestamp
                     where id = ? and storage_key is null
                    """, storageKey, file.id());
            if (updated != 1) {
                throw new IllegalStateException("CAD metadata kaydı eşzamanlı olarak değişti.");
            }
            jdbc.update("delete from cad_file_chunks where blob_id = ?", file.id());
            return true;
        } catch (IOException error) {
            throw new UncheckedIOException("Eski CAD dosyası taşınırken geçici dosya işlemi başarısız.", error);
        } finally {
            deleteTemporaryFile(temporary);
        }
    }

    private Fingerprint writeLegacyChunks(UUID id, Path destination) throws IOException {
        MessageDigest digest = sha256Digest();
        long[] total = { 0L };
        int[] count = { 0 };
        try (OutputStream output = Files.newOutputStream(destination,
                StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING)) {
            jdbc.query(connection -> {
                var statement = connection.prepareStatement(
                        "select data from cad_file_chunks where blob_id = ? order by chunk_index");
                statement.setObject(1, id);
                statement.setFetchSize(8);
                return statement;
            }, row -> {
                byte[] chunk = row.getBytes(1);
                try {
                    output.write(chunk);
                } catch (IOException error) {
                    throw new UncheckedIOException(error);
                }
                digest.update(chunk);
                total[0] += chunk.length;
                count[0]++;
            });
        } catch (UncheckedIOException error) {
            throw error.getCause();
        }
        if (count[0] == 0) {
            throw new IllegalStateException("Eski CAD dosyasının parça verisi bulunamadı.");
        }
        return new Fingerprint(HexFormat.of().formatHex(digest.digest()), total[0]);
    }

    private int migrateCompanyLogos() {
        List<UUID> ids = jdbc.query("""
                select company.id
                  from companies company
                 where company.logo_storage_key is null
                   and company.logo_data is not null
                   and octet_length(company.logo_data) > 0
                 order by company.created_at
                 limit ?
                """, (row, index) -> row.getObject(1, UUID.class), properties.migrationBatchSize());
        return migrate(ids, "şirket PNG", this::migrateCompanyLogo);
    }

    private boolean migrateCompanyLogo(UUID id) {
        List<LegacyPng> candidates = jdbc.query("""
                select company.id, company.logo_data
                  from companies company
                 where company.id = ? and company.logo_storage_key is null
                   and company.logo_data is not null
                 for update skip locked
                """, (row, index) -> new LegacyPng(
                        row.getObject("id", UUID.class), null, row.getBytes("logo_data")), id);
        if (candidates.isEmpty()) {
            return false;
        }
        LegacyPng logo = candidates.get(0);
        pngFiles.validate(logo.bytes(), MAX_PNG_BYTES, "Eski şirket PNG logosu");
        String storageKey = files.storeLegacyCompanyLogo(logo.id(), logo.bytes());
        int updated = jdbc.update("""
                update companies
                   set logo_storage_key = ?, logo_data = null, logo_content_type = 'image/png',
                       version = version + 1, updated_at = current_timestamp
                 where id = ? and logo_storage_key is null and logo_data is not null
                """, storageKey, logo.id());
        if (updated != 1) {
            throw new IllegalStateException("Şirket logosu eşzamanlı olarak değişti.");
        }
        return true;
    }

    private int migrateSponsorLogos() {
        List<UUID> ids = jdbc.query("""
                select sponsor.id
                  from company_sponsors sponsor
                 where sponsor.image_storage_key is null
                   and sponsor.image_data is not null
                   and octet_length(sponsor.image_data) > 0
                 order by sponsor.created_at
                 limit ?
                """, (row, index) -> row.getObject(1, UUID.class), properties.migrationBatchSize());
        return migrate(ids, "sponsor PNG", this::migrateSponsorLogo);
    }

    private boolean migrateSponsorLogo(UUID id) {
        List<LegacyPng> candidates = jdbc.query("""
                select sponsor.id, sponsor.company_id, sponsor.image_data
                  from company_sponsors sponsor
                 where sponsor.id = ? and sponsor.image_storage_key is null
                   and sponsor.image_data is not null
                 for update skip locked
                """, (row, index) -> new LegacyPng(
                        row.getObject("id", UUID.class),
                        row.getObject("company_id", UUID.class),
                        row.getBytes("image_data")), id);
        if (candidates.isEmpty()) {
            return false;
        }
        LegacyPng logo = candidates.get(0);
        pngFiles.validate(logo.bytes(), MAX_PNG_BYTES, "Eski sponsor PNG logosu");
        String storageKey = files.storeLegacySponsor(logo.companyId(), logo.id(), logo.bytes());
        int updated = jdbc.update("""
                update company_sponsors
                   set image_storage_key = ?, image_data = null, content_type = 'image/png',
                       version = version + 1, updated_at = current_timestamp
                 where id = ? and image_storage_key is null and image_data is not null
                """, storageKey, logo.id());
        if (updated != 1) {
            throw new IllegalStateException("Sponsor logosu eşzamanlı olarak değişti.");
        }
        return true;
    }

    private int migrate(List<UUID> ids, String type, Migration operation) {
        int migrated = 0;
        for (UUID id : ids) {
            try {
                Boolean changed = transactions.execute(status -> operation.run(id));
                if (Boolean.TRUE.equals(changed)) {
                    migrated++;
                }
            } catch (RuntimeException error) {
                log.error("Eski {} kaydı FTP'ye taşınamadı; PostgreSQL verisi korundu. id={}", type, id, error);
            }
        }
        return migrated;
    }

    private static MessageDigest sha256Digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static void deleteTemporaryFile(Path file) {
        if (file == null) {
            return;
        }
        try {
            Files.deleteIfExists(file);
        } catch (IOException error) {
            log.warn("Geçici CAD geçiş dosyası silinemedi. path={}", file.getFileName());
        }
    }

    @FunctionalInterface
    private interface Migration {
        boolean run(UUID id);
    }

    private record LegacyCad(UUID id, UUID companyId, String sha256, CadFileFormat format, long size) {
    }

    private record LegacyPng(UUID id, UUID companyId, byte[] bytes) {
    }

    private record Fingerprint(String sha256, long size) {
    }
}
