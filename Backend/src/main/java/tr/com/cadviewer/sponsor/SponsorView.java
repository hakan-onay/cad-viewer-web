package tr.com.cadviewer.sponsor;

import java.util.UUID;

public record SponsorView(UUID id, String displayName, int sortOrder, String imageUrl) {
    public static SponsorView from(CompanySponsor sponsor) {
        return new SponsorView(sponsor.getId(), sponsor.getDisplayName(), sponsor.getSortOrder(),
                "/api/sponsors/" + sponsor.getId() + "/image?v=" + sponsor.getVersion());
    }

    public static SponsorView from(CompanySponsorRepository.SponsorRow sponsor) {
        return new SponsorView(sponsor.getId(), sponsor.getDisplayName(), sponsor.getSortOrder(),
                "/api/sponsors/" + sponsor.getId() + "/image?v=" + sponsor.getVersion());
    }
}
