package tr.com.cadviewer.auth.service;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class TokenHashServiceTest {
    private final TokenHashService hashes = new TokenHashService();

    @Test
    void producesDeterministicSha256WithoutPersistingRawToken() {
        assertEquals(
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
                hashes.sha256("abc"));
        assertEquals(64, hashes.sha256("refresh-token").length());
        assertNotEquals(hashes.sha256("token-a"), hashes.sha256("token-b"));
    }
}
