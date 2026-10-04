package tr.com.cadviewer.storage;

import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.company.Company;

@Entity
@Table(name = "cad_file_blobs")
public class CadFileBlob extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "company_id", nullable = false)
    private Company company;
    @Column(name = "original_filename", nullable = false, length = 255)
    private String originalFilename;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 8)
    private CadFileFormat format;
    @Column(name = "content_type", nullable = false, length = 120)
    private String contentType;
    @Column(name = "file_size", nullable = false)
    private long fileSize;
    @Column(nullable = false, length = 64)
    private String sha256;
    @Column(name = "chunk_count", nullable = false)
    private int chunkCount;
    @Column(name = "storage_key", length = 700)
    private String storageKey;

    protected CadFileBlob() {
    }

    public CadFileBlob(Company c, String n, CadFileFormat f, String t, long s, String h, String storageKey) {
        company = c;
        originalFilename = n;
        format = f;
        contentType = t;
        fileSize = s;
        sha256 = h;
        this.storageKey = requiredStorageKey(storageKey);
        chunkCount = 0;
    }

    public Company getCompany() {
        return company;
    }

    public String getOriginalFilename() {
        return originalFilename;
    }

    public CadFileFormat getFormat() {
        return format;
    }

    public String getContentType() {
        return contentType;
    }

    public long getFileSize() {
        return fileSize;
    }

    public String getSha256() {
        return sha256;
    }

    public int getChunkCount() {
        return chunkCount;
    }

    public String getStorageKey() {
        return storageKey;
    }

    public boolean isStoredRemotely() {
        return storageKey != null && !storageKey.isBlank();
    }

    private static String requiredStorageKey(String value) {
        String normalized = value == null ? "" : value.trim();
        if (normalized.isBlank() || normalized.length() > 700) {
            throw new IllegalArgumentException("CAD dosya deposu anahtarı geçersiz.");
        }
        return normalized;
    }
}
