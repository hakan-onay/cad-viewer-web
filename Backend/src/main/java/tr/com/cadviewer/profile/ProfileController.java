package tr.com.cadviewer.profile;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import tr.com.cadviewer.auth.dto.CompanyView;
import tr.com.cadviewer.profile.dto.*;

@RestController
@RequestMapping("/api/profile")
public class ProfileController {
    private final ProfileService profile;

    public ProfileController(ProfileService profile) {
        this.profile = profile;
    }

    @GetMapping
    public ProfileResponse get() {
        return profile.get();
    }

    @PatchMapping("/user")
    public ProfileResponse updateUser(@Valid @RequestBody UpdateUserProfileRequest body,
            HttpServletRequest request) {
        return profile.updateUser(body, ip(request));
    }

    @PostMapping("/password")
    public Map<String, String> changePassword(@Valid @RequestBody ChangePasswordRequest body,
            HttpServletRequest request) {
        profile.changePassword(body, ip(request));
        return Map.of("message", "Şifre değiştirildi. Diğer açık oturumlar kapatıldı.");
    }

    @PatchMapping("/company")
    public ProfileResponse updateCompany(@Valid @RequestBody UpdateCompanyRequest body,
            HttpServletRequest request) {
        return profile.updateCompany(body, ip(request));
    }

    @PutMapping(value = "/company/logo", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public CompanyView updateLogo(@RequestPart("logo") MultipartFile logo,
            HttpServletRequest request) {
        return profile.updateLogo(logo, ip(request));
    }

    @DeleteMapping("/company/logo")
    public ResponseEntity<Void> removeLogo(HttpServletRequest request) {
        profile.removeLogo(ip(request));
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/company/logo")
    public ResponseEntity<byte[]> logo() {
        ProfileService.LogoFile logo = profile.logo();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noCache().cachePrivate())
                .eTag(Long.toString(logo.version()))
                .contentType(MediaType.parseMediaType(logo.contentType()))
                .body(logo.bytes());
    }

    private static String ip(HttpServletRequest request) {
        return request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
    }
}
