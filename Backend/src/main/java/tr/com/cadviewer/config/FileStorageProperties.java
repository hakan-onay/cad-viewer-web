package tr.com.cadviewer.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.files")
public record FileStorageProperties(long maxSizeBytes, int chunkSizeBytes) {
    public FileStorageProperties {
        if (maxSizeBytes <= 0)
            throw new IllegalArgumentException("Dosya sınırı pozitif olmalı.");
        if (chunkSizeBytes < 65536 || chunkSizeBytes > 8388608)
            throw new IllegalArgumentException("Parça boyutu 64 KB–8 MB olmalı.");
    }
}
