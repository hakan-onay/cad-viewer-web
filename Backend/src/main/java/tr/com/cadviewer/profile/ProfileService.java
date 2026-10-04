package tr.com.cadviewer.profile;

import org.springframework.http.MediaType;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.auth.dto.CompanyView;
import tr.com.cadviewer.auth.dto.UserView;
import tr.com.cadviewer.auth.repository.RefreshTokenRepository;
import tr.com.cadviewer.common.exception.ConflictException;
import tr.com.cadviewer.common.exception.ForbiddenOperationException;
import tr.com.cadviewer.common.exception.InvalidFileException;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.common.file.PngFileValidator;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.company.CompanyRepository;
import tr.com.cadviewer.profile.dto.*;
import tr.com.cadviewer.security.CurrentUser;
import tr.com.cadviewer.security.CurrentUserService;
import tr.com.cadviewer.storage.ManagedFileStorage;
import tr.com.cadviewer.user.UserAccount;
import tr.com.cadviewer.user.UserAccountRepository;
import tr.com.cadviewer.user.UserRole;

@Service
public class ProfileService {
    private static final int MAX_LOGO_BYTES = 2 * 1024 * 1024;

    private final CurrentUserService current;
    private final UserAccountRepository users;
    private final CompanyRepository companies;
    private final PasswordEncoder passwords;
    private final RefreshTokenRepository refreshTokens;
    private final AuditService audit;
    private final PngFileValidator pngFiles;
    private final ManagedFileStorage files;

    public ProfileService(CurrentUserService current, UserAccountRepository users,
            CompanyRepository companies, PasswordEncoder passwords,
            RefreshTokenRepository refreshTokens, AuditService audit, PngFileValidator pngFiles,
            ManagedFileStorage files) {
        this.current = current;
        this.users = users;
        this.companies = companies;
        this.passwords = passwords;
        this.refreshTokens = refreshTokens;
        this.audit = audit;
        this.pngFiles = pngFiles;
        this.files = files;
    }

    @Transactional(readOnly = true)
    public ProfileResponse get() {
        UserAccount user = requireUser(current.require());
        return response(user);
    }

    @Transactional
    public ProfileResponse updateUser(UpdateUserProfileRequest request, String ip) {
        CurrentUser principal = current.require();
        UserAccount user = requireUser(principal);
        String nextUsername = UserAccount.requireValidUsername(request.username());
        boolean usernameChanged = !nextUsername.equals(user.getUsernameNormalized());

        if (usernameChanged) {
            if (!passwords.matches(request.currentPassword() == null ? "" : request.currentPassword(),
                    user.getPasswordHash())) {
                throw new BadCredentialsException("Kullanıcı adı değişikliği için mevcut şifre hatalı.");
            }
            users.findByUsernameNormalized(nextUsername)
                    .filter(existing -> !existing.getId().equals(user.getId()))
                    .ifPresent(existing -> {
                        throw new ConflictException("Bu kullanıcı adı başka bir hesapta kullanılıyor.");
                    });
        }

        user.updateProfile(request.fullName(), nextUsername);
        users.saveAndFlush(user);
        if (usernameChanged) {
            refreshTokens.revokeAllForUser(user.getId());
        }
        audit.record(principal.companyId(), principal.userId(), "PROFILE_UPDATED", true, ip,
                usernameChanged ? "Ad soyad ve kullanıcı adı güncellendi; açık oturumlar kapatıldı."
                        : "Ad soyad güncellendi.");
        return response(user);
    }

    @Transactional
    public void changePassword(ChangePasswordRequest request, String ip) {
        CurrentUser principal = current.require();
        UserAccount user = requireUser(principal);
        if (!passwords.matches(request.currentPassword(), user.getPasswordHash())) {
            throw new BadCredentialsException("Mevcut şifre hatalı.");
        }
        if (passwords.matches(request.newPassword(), user.getPasswordHash())) {
            throw new IllegalArgumentException("Yeni şifre mevcut şifreyle aynı olamaz.");
        }
        user.changePassword(passwords.encode(request.newPassword()));
        users.saveAndFlush(user);
        refreshTokens.revokeAllForUser(user.getId());
        audit.record(principal.companyId(), principal.userId(), "PASSWORD_CHANGED", true, ip,
                "Şifre değiştirildi; açık yenileme oturumları kapatıldı.");
    }

    @Transactional
    public ProfileResponse updateCompany(UpdateCompanyRequest request, String ip) {
        CurrentUser principal = requireCompanyAdmin();
        UserAccount user = requireUser(principal);
        Company company = user.getCompany();
        String companyName = request.name().trim().replaceAll("\\s+", " ");
        if (companies.existsByNameIgnoreCaseAndSystemCompanyFalseAndIdNot(companyName, company.getId())) {
            throw new ConflictException("Bu şirket adıyla kayıtlı başka bir şirket bulunuyor.");
        }
        String taxNumber = request.taxNumber() == null ? "" : request.taxNumber().trim();
        if (!taxNumber.isBlank()
                && companies.existsByTaxNumberAndSystemCompanyFalseAndIdNot(taxNumber, company.getId())) {
            throw new ConflictException("Bu vergi numarasıyla kayıtlı başka bir şirket bulunuyor.");
        }
        company.updateProfile(request.name(), request.address(), request.phone(), request.email(),
                request.taxOffice(), request.taxNumber());
        companies.saveAndFlush(company);
        audit.record(principal.companyId(), principal.userId(), "COMPANY_PROFILE_UPDATED", true, ip,
                "Şirket iletişim ve fatura bilgileri güncellendi.");
        return response(user);
    }

    @Transactional
    public CompanyView updateLogo(MultipartFile logo, String ip) {
        CurrentUser principal = requireCompanyAdmin();
        if (logo == null || logo.isEmpty() || logo.getSize() > MAX_LOGO_BYTES) {
            throw new InvalidFileException("PNG logo boş olamaz ve 2 MB sınırını aşamaz.");
        }
        byte[] bytes;
        try {
            bytes = logo.getBytes();
        } catch (Exception error) {
            throw new InvalidFileException("Logo dosyası okunamadı.");
        }
        pngFiles.validate(bytes, MAX_LOGO_BYTES, "PNG logo");
        Company company = companies.findById(principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Şirket bulunamadı."));
        String previousStorageKey = company.getLogoStorageKey();
        String storageKey = files.storeCompanyLogo(company.getId(), bytes);
        company.updateLogo(storageKey, MediaType.IMAGE_PNG_VALUE);
        files.retire(previousStorageKey);
        companies.saveAndFlush(company);
        audit.record(principal.companyId(), principal.userId(), "COMPANY_LOGO_UPDATED", true, ip,
                "PNG şirket logosu güncellendi.");
        return CompanyView.from(company);
    }

    @Transactional
    public void removeLogo(String ip) {
        CurrentUser principal = requireCompanyAdmin();
        Company company = companies.findById(principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Şirket bulunamadı."));
        files.retire(company.getLogoStorageKey());
        company.removeLogo();
        companies.saveAndFlush(company);
        audit.record(principal.companyId(), principal.userId(), "COMPANY_LOGO_REMOVED", true, ip,
                "Şirket logosu kaldırıldı.");
    }

    @Transactional(readOnly = true)
    public LogoFile logo() {
        Company company = companies.findById(current.require().companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Şirket bulunamadı."));
        if (!company.hasLogo())
            throw new ResourceNotFoundException("Şirket logosu bulunamadı.");
        byte[] bytes = company.getLogoStorageKey() == null
                ? company.getLogoData()
                : files.readPng(company.getLogoStorageKey(), MAX_LOGO_BYTES);
        return new LogoFile(bytes, company.getLogoContentType(), company.getVersion());
    }

    private CurrentUser requireCompanyAdmin() {
        CurrentUser principal = current.require();
        if (principal.role() != UserRole.COMPANY_ADMIN) {
            throw new ForbiddenOperationException("Şirket bilgilerini yalnız şirket yöneticisi değiştirebilir.");
        }
        return principal;
    }

    private UserAccount requireUser(CurrentUser principal) {
        return users.findWithCompanyById(principal.userId())
                .filter(user -> user.getCompany().getId().equals(principal.companyId()))
                .orElseThrow(() -> new ResourceNotFoundException("Kullanıcı bulunamadı."));
    }

    private static ProfileResponse response(UserAccount user) {
        return new ProfileResponse(UserView.from(user), CompanyView.from(user.getCompany()));
    }

    public record LogoFile(byte[] bytes, String contentType, long version) {
    }
}
