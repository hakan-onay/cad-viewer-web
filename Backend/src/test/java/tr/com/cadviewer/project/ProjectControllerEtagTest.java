package tr.com.cadviewer.project;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class ProjectControllerEtagTest {
    private static final String CURRENT = "\"abc123\"";

    @Test
    void acceptsStrongValidator() {
        assertTrue(ProjectController.etagMatches("\"abc123\"", CURRENT));
    }

    @Test
    void acceptsWeakValidatorForConditionalGet() {
        assertTrue(ProjectController.etagMatches("W/\"abc123\"", CURRENT));
    }

    @Test
    void acceptsMatchingValidatorFromList() {
        assertTrue(ProjectController.etagMatches("\"old\", W/\"abc123\", \"other\"", CURRENT));
    }

    @Test
    void acceptsWildcard() {
        assertTrue(ProjectController.etagMatches("*", CURRENT));
    }

    @Test
    void rejectsMissingOrDifferentValidator() {
        assertFalse(ProjectController.etagMatches(null, CURRENT));
        assertFalse(ProjectController.etagMatches("\"different\"", CURRENT));
    }
}
