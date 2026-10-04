package tr.com.cadviewer.storage;

import java.util.Locale;
import java.util.UUID;

public final class StorageKeyFactory {
    private StorageKeyFactory() {
    }

    public static String cad(UUID companyId, String sha256, CadFileFormat format) {
        String hash = sha256 == null ? "" : sha256.toLowerCase(Locale.ROOT);
        if (!hash.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("CAD SHA-256 özeti geçersiz.");
        }
        return "cad/" + companyId + "/" + hash + "." + format.name().toLowerCase(Locale.ROOT);
    }

    public static String companyLogo(UUID companyId) {
        return "png/company/" + companyId + "/" + UUID.randomUUID() + ".png";
    }

    public static String legacyCompanyLogo(UUID companyId, String sha256) {
        return "png/company/" + companyId + "/legacy-" + requiredHash(sha256) + ".png";
    }

    public static String sponsor(UUID companyId) {
        return "png/sponsor/" + companyId + "/" + UUID.randomUUID() + ".png";
    }

    public static String legacySponsor(UUID companyId, UUID sponsorId, String sha256) {
        return "png/sponsor/" + companyId + "/legacy-" + sponsorId + "-" + requiredHash(sha256) + ".png";
    }

    private static String requiredHash(String sha256) {
        String hash = sha256 == null ? "" : sha256.toLowerCase(Locale.ROOT);
        if (!hash.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("Dosya SHA-256 özeti geçersiz.");
        }
        return hash;
    }
}
