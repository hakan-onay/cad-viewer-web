package tr.com.cadviewer.admin.dto;

import java.util.UUID;

public record AdminCompanyLookupView(
        UUID id,
        String name,
        String email,
        boolean active
) {
}
