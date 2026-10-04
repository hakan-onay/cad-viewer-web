package tr.com.cadviewer.profile.dto;

import tr.com.cadviewer.auth.dto.CompanyView;
import tr.com.cadviewer.auth.dto.UserView;

public record ProfileResponse(UserView user, CompanyView company) {
}
