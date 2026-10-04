package tr.com.cadviewer.auth.dto;

import java.time.Instant;
import tr.com.cadviewer.user.UserAccount;

public record AuthResponse(String accessToken, Instant accessTokenExpiresAt, UserView user, CompanyView company) {
    public static AuthResponse of(String token, Instant expiry, UserAccount user) {
        return new AuthResponse(token, expiry, UserView.from(user), CompanyView.from(user.getCompany()));
    }
}
