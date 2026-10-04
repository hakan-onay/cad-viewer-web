package tr.com.cadviewer.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.UUID;
import org.junit.jupiter.api.Test;

class StorageKeyFactoryTest {
    private static final String HASH = "a".repeat(64);

    @Test
    void cadKeyIsDeterministicAndContainsNoUserFilename() {
        UUID companyId = UUID.randomUUID();

        assertEquals("cad/" + companyId + "/" + HASH + ".dwg",
                StorageKeyFactory.cad(companyId, HASH.toUpperCase(), CadFileFormat.DWG));
    }

    @Test
    void replacementPngKeysAreUnique() {
        UUID companyId = UUID.randomUUID();

        String first = StorageKeyFactory.companyLogo(companyId);
        String second = StorageKeyFactory.companyLogo(companyId);

        assertNotEquals(first, second);
        assertTrue(first.matches("png/company/[0-9a-f-]{36}/[0-9a-f-]{36}\\.png"));
    }

    @Test
    void invalidHashIsRejected() {
        assertThrows(IllegalArgumentException.class,
                () -> StorageKeyFactory.cad(UUID.randomUUID(), "../escape", CadFileFormat.DXF));
    }
}
