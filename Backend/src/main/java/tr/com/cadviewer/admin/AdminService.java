package tr.com.cadviewer.admin;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import org.springframework.data.domain.PageRequest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tr.com.cadviewer.admin.dto.AdminCompanyLookupView;
import tr.com.cadviewer.admin.dto.AdminCompanyRequest;
import tr.com.cadviewer.admin.dto.AdminCompanyView;
import tr.com.cadviewer.admin.dto.AdminOverviewResponse;
import tr.com.cadviewer.admin.dto.AdminUserCredentialView;
import tr.com.cadviewer.admin.dto.AdminUserRequest;
import tr.com.cadviewer.admin.dto.AdminUserView;
import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.auth.repository.RefreshTokenRepository;
import tr.com.cadviewer.common.exception.ConflictException;
import tr.com.cadviewer.common.exception.ForbiddenOperationException;
import tr.com.cadviewer.common.exception.InvalidFileException;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.common.file.PngFileValidator;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.company.CompanyRepository;
import tr.com.cadviewer.security.CurrentUser;
import tr.com.cadviewer.security.CurrentUserService;
import tr.com.cadviewer.storage.ManagedFileStorage;
import tr.com.cadviewer.user.UserAccount;
import tr.com.cadviewer.user.UserAccountRepository;
import tr.com.cadviewer.user.UserRole;

@Service
public class AdminService {

        private static final int MAX_LOGO_BYTES = 2 * 1024 * 1024;

        private final CompanyRepository companies;
        private final UserAccountRepository users;
        private final PasswordEncoder passwords;
        private final CurrentUserService current;
        private final AuditService audit;
        private final RefreshTokenRepository refreshTokens;
        private final PngFileValidator pngFiles;
        private final ManagedFileStorage files;

        public AdminService(
                        CompanyRepository companies,
                        UserAccountRepository users,
                        PasswordEncoder passwords,
                        CurrentUserService current,
                        AuditService audit,
                        RefreshTokenRepository refreshTokens,
                        PngFileValidator pngFiles,
                        ManagedFileStorage files) {
                this.companies = companies;
                this.users = users;
                this.passwords = passwords;
                this.current = current;
                this.audit = audit;
                this.refreshTokens = refreshTokens;
                this.pngFiles = pngFiles;
                this.files = files;
        }

        /*
         * READ
         */

        @Transactional(readOnly = true)
        public List<AdminCompanyView> companies() {
                requireSuperuser();
                return companies
                                .findAdminCompanyRows()
                                .stream()
                                .map(AdminCompanyView::from)
                                .toList();
        }

        /**
         * Şirket düzenleme ekranı için yalnızca tek şirket.
         */
        @Transactional(readOnly = true)
        public AdminCompanyView company(UUID id) {
                CurrentUser principal = requireUserManager();
                return AdminCompanyView.from(requireManagedCompany(principal, id));
        }

        @Transactional(readOnly = true)
        public CompanyLogo companyLogo(UUID id) {
                requireSuperuser();
                Company company = requireCompany(id);
                if (!company.hasLogo()) {
                        throw new ResourceNotFoundException("Şirket logosu bulunamadı.");
                }
                byte[] bytes = company.getLogoStorageKey() == null
                                ? company.getLogoData()
                                : files.readPng(company.getLogoStorageKey(), MAX_LOGO_BYTES);
                return new CompanyLogo(bytes, company.getLogoContentType(), company.getVersion());
        }

        /**
         * Kullanıcı formundaki şirket autocomplete'i için hafif veri.
         *
         * Liste logo/adres/vergi bilgilerini taşımaz.
         */
        @Transactional(readOnly = true)
        public List<AdminCompanyLookupView> companyLookup(
                        String query,
                        int requestedLimit) {
                CurrentUser principal = requireUserManager();
                if (principal.role() == UserRole.COMPANY_ADMIN) {
                        Company company = requireCompany(principal.companyId());
                        String normalizedQuery = normalizeSpaces(query).toLowerCase(Locale.forLanguageTag("tr"));
                        if (!normalizedQuery.isBlank()
                                        && !company.getName().toLowerCase(Locale.forLanguageTag("tr"))
                                                        .contains(normalizedQuery)) {
                                return List.of();
                        }
                        return List.of(new AdminCompanyLookupView(
                                        company.getId(), company.getName(), company.getEmail(), company.isActive()));
                }

                String normalized = normalizeSpaces(query)
                                .toLowerCase(Locale.forLanguageTag("tr"));

                int limit = Math.max(
                                1,
                                Math.min(requestedLimit, 20));

                return companies.searchActiveLookup(
                                normalized,
                                PageRequest.of(0, limit));
        }

        @Transactional(readOnly = true)
        public List<AdminUserView> users(UUID companyId) {
                CurrentUser principal = requireUserManager();
                if (principal.role() == UserRole.COMPANY_ADMIN) {
                        if (companyId != null && !principal.companyId().equals(companyId)) {
                                throw new ResourceNotFoundException("Şirket bulunamadı.");
                        }
                        return users
                                        .findAdminUserRowsByCompanyAndRole(
                                                        principal.companyId(), UserRole.USER)
                                        .stream()
                                        .map(AdminUserView::from)
                                        .toList();
                }

                if (companyId == null) {
                        return users.findAdminUserRowsByRole(UserRole.COMPANY_ADMIN)
                                        .stream().map(AdminUserView::from).toList();
                }

                requireCompany(companyId);
                return users
                                .findAdminUserRowsByCompanyAndRole(
                                                companyId, UserRole.COMPANY_ADMIN)
                                .stream()
                                .map(AdminUserView::from)
                                .toList();
        }

        /**
         * Kullanıcı düzenleme ekranı için yalnızca tek kullanıcı.
         */
        @Transactional(readOnly = true)
        public AdminUserView user(UUID id) {
                return AdminUserView.from(requireManagedUser(id, requireUserManager()));
        }

        /**
         * Dashboard sayaçları artık bütün entity listelerini RAM'e çekmez.
         * PostgreSQL doğrudan COUNT(*) çalıştırır.
         */
        @Transactional(readOnly = true)
        public AdminOverviewResponse overview() {
                requireSuperuser();
                long companyCount = companies.countBySystemCompanyFalse();

                long activeCompanyCount = companies.countBySystemCompanyFalseAndActiveTrue();

                long userCount = users.countByRoleAndDeletedFalse(UserRole.COMPANY_ADMIN);

                long activeUserCount = users.countByRoleAndDeletedFalseAndEnabledTrue(UserRole.COMPANY_ADMIN);

                return new AdminOverviewResponse(
                                companyCount,
                                activeCompanyCount,
                                userCount,
                                activeUserCount);
        }

        /*
         * 
         * COMPANY
         * 
         */

        @Transactional
        public AdminCompanyView createCompany(
                        AdminCompanyRequest request,
                        String ip) {
                CurrentUser principal = requireSuperuser();

                ensureUniqueCompany(
                                request,
                                null);

                Company company = new Company(
                                request.name(),
                                request.email());

                company.updateAdministration(
                                request.name(),
                                request.address(),
                                request.phone(),
                                request.email(),
                                request.taxOffice(),
                                request.taxNumber(),
                                request.active());

                Company saved = companies.saveAndFlush(company);

                applyLogo(
                                saved,
                                request.logoDataUrl());

                saved = companies.saveAndFlush(saved);

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                "ADMIN_COMPANY_CREATED",
                                true,
                                ip,
                                "companyId=" + saved.getId());

                return AdminCompanyView.from(saved);
        }

        @Transactional
        public AdminCompanyView updateCompany(
                        UUID id,
                        AdminCompanyRequest request,
                        String ip) {
                CurrentUser principal = requireSuperuser();

                Company company = requireCompany(id);

                boolean wasActive = company.isActive();

                ensureUniqueCompany(
                                request,
                                id);

                company.updateAdministration(
                                request.name(),
                                request.address(),
                                request.phone(),
                                request.email(),
                                request.taxOffice(),
                                request.taxNumber(),
                                request.active());

                /*
                 * logoDataUrl null ise mevcut logo korunur.
                 *
                 * frontend, kullanıcı yeni bir logo seçmedikçe
                 * 2 MB'a varabilen base64 logoyu PUT body içine tekrar göndermez.
                 */
                applyLogo(
                                company,
                                request.logoDataUrl());

                Company saved = companies.saveAndFlush(company);

                if (wasActive &&
                                !saved.isActive()) {
                        refreshTokens.revokeAllForCompany(id);
                }

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                "ADMIN_COMPANY_UPDATED",
                                true,
                                ip,
                                "companyId=" + id);

                return AdminCompanyView.from(saved);
        }

        @Transactional
        public AdminCompanyView setCompanyStatus(
                        UUID id,
                        boolean active,
                        String ip) {
                CurrentUser principal = requireSuperuser();

                Company company = requireCompany(id);

                company.setActive(active);

                Company saved = companies.saveAndFlush(company);

                if (!active) {
                        refreshTokens.revokeAllForCompany(id);
                }

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                active
                                                ? "ADMIN_COMPANY_ACTIVATED"
                                                : "ADMIN_COMPANY_DEACTIVATED",
                                true,
                                ip,
                                "companyId=" + id);

                return AdminCompanyView.from(saved);
        }

        /*
         * 
         * USER
         * 
         */

        @Transactional
        public AdminUserCredentialView createUser(
                        AdminUserRequest request,
                        String ip) {
                CurrentUser principal = requireUserManager();

                String username = UserAccount.requireValidUsername(request.username());

                if (users.existsByUsernameNormalized(username)) {
                        throw new ConflictException(
                                        "Bu kullanıcı adı zaten kullanılıyor.");
                }

                Company company = requireManagedCompany(principal, request.companyId());
                UserRole requestedRole = managedRole(principal, request.role());
                ensureCompanyManagerSlot(null, company, requestedRole);

                ensureCompanyCanHostActiveUser(
                                company,
                                request.active());

                String temporary = resolveTemporaryPassword(
                                request.temporaryPassword());
                String temporaryHash = passwords.encode(temporary);

                UserAccount user = new UserAccount(
                                company,
                                username,
                                fullName(request),
                                temporaryHash,
                                requestedRole);

                user.updateAdministration(
                                company,
                                username,
                                fullName(request),
                                request.phone(),
                                requestedRole,
                                request.active());

                user.assignTemporaryPassword(
                                temporaryHash);

                UserAccount saved = users.saveAndFlush(user);

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                "ADMIN_USER_CREATED",
                                true,
                                ip,
                                "userId=" + saved.getId());

                return new AdminUserCredentialView(
                                AdminUserView.from(saved),
                                temporary);
        }

        @Transactional
        public AdminUserView updateUser(
                        UUID id,
                        AdminUserRequest request,
                        String ip) {
                CurrentUser principal = requireUserManager();

                UserAccount user = requireManagedUser(id, principal);

                UUID previousCompanyId = user.getCompany().getId();

                String previousUsername = user.getUsernameNormalized();
                UserRole previousRole = user.getRole();

                boolean wasEnabled = user.isEnabled();

                String username = UserAccount.requireValidUsername(request.username());

                users.findByUsernameNormalized(username)
                                .filter(
                                                existing -> !existing.getId().equals(id))
                                .ifPresent(
                                                existing -> {
                                                        throw new ConflictException(
                                                                        "Bu kullanıcı adı zaten kullanılıyor.");
                                                });

                Company company = requireManagedCompany(principal, request.companyId());
                UserRole requestedRole = managedRole(principal, request.role());
                ensureCompanyManagerSlot(id, company, requestedRole);

                ensureCompanyCanHostActiveUser(
                                company,
                                request.active());

                user.updateAdministration(
                                company,
                                username,
                                fullName(request),
                                request.phone(),
                                requestedRole,
                                request.active());

                if (request.temporaryPassword() != null &&
                                !request.temporaryPassword().isBlank()) {
                        if (request
                                        .temporaryPassword()
                                        .length() < 12) {
                                throw new IllegalArgumentException(
                                                "Yeni geçici şifre en az 12 karakter olmalıdır.");
                        }
                        validateTemporaryPassword(request.temporaryPassword());

                        user.assignTemporaryPassword(
                                        passwords.encode(
                                                        request.temporaryPassword()));

                        refreshTokens.revokeAllForUser(id);
                }

                UserAccount saved = users.saveAndFlush(user);

                if (!previousCompanyId.equals(
                                saved.getCompany().getId()) ||
                                !previousUsername.equals(saved.getUsernameNormalized()) ||
                                previousRole != saved.getRole() ||
                                (wasEnabled &&
                                                !saved.isEnabled())) {
                        refreshTokens.revokeAllForUser(id);
                }

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                "ADMIN_USER_UPDATED",
                                true,
                                ip,
                                "userId=" + id);

                return AdminUserView.from(saved);
        }

        @Transactional
        public AdminUserView setUserStatus(
                        UUID id,
                        boolean active,
                        String ip) {
                CurrentUser principal = requireUserManager();

                UserAccount user = requireManagedUser(id, principal);

                ensureCompanyCanHostActiveUser(
                                user.getCompany(),
                                active);

                user.setEnabled(active);

                UserAccount saved = users.saveAndFlush(user);

                if (!active) {
                        refreshTokens.revokeAllForUser(id);
                }

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                active
                                                ? "ADMIN_USER_ACTIVATED"
                                                : "ADMIN_USER_DEACTIVATED",
                                true,
                                ip,
                                "userId=" + id);

                return AdminUserView.from(saved);
        }

        @Transactional
        public void deleteUser(
                        UUID id,
                        String ip) {
                CurrentUser principal = requireUserManager();

                UserAccount user = requireManagedUser(id, principal);

                refreshTokens.revokeAllForUser(id);

                user.deleteAccount();

                users.saveAndFlush(user);

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                "ADMIN_USER_DELETED",
                                true,
                                ip,
                                "userId=" + id);
        }

        @Transactional
        public AdminUserCredentialView resetTemporaryPassword(
                        UUID id,
                        String temporaryPassword,
                        String ip) {
                CurrentUser principal = requireUserManager();

                UserAccount user = requireManagedUser(id, principal);

                String temporary = resolveTemporaryPassword(
                                temporaryPassword);

                user.assignTemporaryPassword(
                                passwords.encode(temporary));

                refreshTokens.revokeAllForUser(id);

                UserAccount saved = users.saveAndFlush(user);

                audit.record(
                                principal.companyId(),
                                principal.userId(),
                                "ADMIN_TEMPORARY_PASSWORD_RESET",
                                true,
                                ip,
                                "userId=" + id);

                return new AdminUserCredentialView(
                                AdminUserView.from(saved),
                                temporary);
        }

        /*
         * 
         * HELPERS
         *
         */

        private static String resolveTemporaryPassword(
                        String requested) {
                String value = requested == null
                                ? ""
                                : requested.trim();

                if (!value.isEmpty()) {
                        if (value.length() < 12) {
                                throw new IllegalArgumentException(
                                                "Geçici şifre en az 12 karakter olmalıdır.");
                        }

                        if (value.length() > 128) {
                                throw new IllegalArgumentException(
                                                "Geçici şifre en fazla 128 karakter olabilir.");
                        }

                        validateTemporaryPassword(value);
                        return value;
                }

                String upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";

                String lower = "abcdefghijkmnpqrstuvwxyz";

                String digits = "23456789";

                String symbols = "!?*-+#";

                String all = upper +
                                lower +
                                digits +
                                symbols;

                SecureRandom random = new SecureRandom();

                List<Character> characters = new ArrayList<>();

                characters.add(
                                upper.charAt(
                                                random.nextInt(
                                                                upper.length())));

                characters.add(
                                lower.charAt(
                                                random.nextInt(
                                                                lower.length())));

                characters.add(
                                digits.charAt(
                                                random.nextInt(
                                                                digits.length())));

                characters.add(
                                symbols.charAt(
                                                random.nextInt(
                                                                symbols.length())));

                while (characters.size() < 14) {
                        characters.add(
                                        all.charAt(
                                                        random.nextInt(
                                                                        all.length())));
                }

                Collections.shuffle(
                                characters,
                                random);

                StringBuilder generated = new StringBuilder(
                                characters.size());

                characters.forEach(
                                generated::append);

                return generated.toString();
        }

        private static void validateTemporaryPassword(String value) {
                if (!value.matches("^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^A-Za-z0-9]).+$")) {
                        throw new IllegalArgumentException(
                                        "Geçici şifre büyük/küçük harf, rakam ve özel karakter içermelidir.");
                }
        }

        private Company requireCompany(UUID id) {
                return companies
                                .findById(id)
                                .filter(
                                                company -> !company.isSystemCompany())
                                .orElseThrow(
                                                () -> new ResourceNotFoundException(
                                                                "Şirket bulunamadı."));
        }

        private UserAccount requireManagedUser(UUID id, CurrentUser principal) {
                UserAccount user = users
                                .findWithCompanyById(id)
                                .filter(
                                                item -> item.getRole() != UserRole.SUPERUSER &&
                                                                !item.isDeleted())
                                .orElseThrow(
                                                () -> new ResourceNotFoundException(
                                                                "Kullanıcı bulunamadı."));

                boolean allowed = principal.role() == UserRole.SUPERUSER
                                ? user.getRole() == UserRole.COMPANY_ADMIN
                                : principal.role() == UserRole.COMPANY_ADMIN
                                                && user.getRole() == UserRole.USER
                                                && principal.companyId().equals(user.getCompany().getId());
                if (!allowed) {
                        throw new ResourceNotFoundException("Kullanıcı bulunamadı.");
                }
                return user;
        }

        private CurrentUser requireUserManager() {
                CurrentUser principal = current.require();
                if (principal.role() != UserRole.SUPERUSER && principal.role() != UserRole.COMPANY_ADMIN) {
                        throw new ForbiddenOperationException("Kullanıcı yönetimi yetkiniz bulunmuyor.");
                }
                return principal;
        }

        private CurrentUser requireSuperuser() {
                CurrentUser principal = current.require();
                if (principal.role() != UserRole.SUPERUSER) {
                        throw new ForbiddenOperationException(
                                        "Bu işlem yalnızca sistem yöneticisi tarafından yapılabilir.");
                }
                return principal;
        }

        private Company requireManagedCompany(CurrentUser principal, UUID requestedCompanyId) {
                if (principal.role() == UserRole.COMPANY_ADMIN
                                && !principal.companyId().equals(requestedCompanyId)) {
                        throw new ResourceNotFoundException("Şirket bulunamadı.");
                }
                return requireCompany(requestedCompanyId);
        }

        private UserRole managedRole(CurrentUser principal, String requestedRole) {
                UserRole parsed = role(requestedRole);
                UserRole permitted = principal.role() == UserRole.SUPERUSER
                                ? UserRole.COMPANY_ADMIN
                                : UserRole.USER;
                if (parsed != permitted) {
                        throw new ForbiddenOperationException(principal.role() == UserRole.SUPERUSER
                                        ? "Sistem yöneticisi yalnızca şirket yöneticisi ekleyebilir."
                                        : "Şirket yöneticisi yalnızca kendi şirketine çalışan ekleyebilir.");
                }
                return parsed;
        }

        private void ensureCompanyManagerSlot(UUID editedUserId, Company company, UserRole requestedRole) {
                if (requestedRole != UserRole.COMPANY_ADMIN)
                        return;
                boolean occupied = editedUserId == null
                                ? users.existsByCompany_IdAndRoleAndDeletedFalse(company.getId(),
                                                UserRole.COMPANY_ADMIN)
                                : users.existsByCompany_IdAndRoleAndDeletedFalseAndIdNot(
                                                company.getId(), UserRole.COMPANY_ADMIN, editedUserId);
                if (occupied) {
                        throw new ConflictException("Bu şirkete zaten bir şirket yöneticisi atanmış.");
                }
        }

        private void ensureUniqueCompany(
                        AdminCompanyRequest request,
                        UUID excludedId) {
                String name = normalizeSpaces(
                                request.name());

                boolean duplicateName = excludedId == null
                                ? companies
                                                .existsByNameIgnoreCaseAndSystemCompanyFalse(
                                                                name)
                                : companies
                                                .existsByNameIgnoreCaseAndSystemCompanyFalseAndIdNot(
                                                                name,
                                                                excludedId);

                if (duplicateName) {
                        throw new ConflictException(
                                        "Bu şirket adıyla kayıtlı başka bir şirket bulunuyor.");
                }

                String taxNumber = request.taxNumber() == null
                                ? ""
                                : request.taxNumber().trim();

                if (taxNumber.isBlank()) {
                        return;
                }

                boolean duplicateTax = excludedId == null
                                ? companies
                                                .existsByTaxNumberAndSystemCompanyFalse(
                                                                taxNumber)
                                : companies
                                                .existsByTaxNumberAndSystemCompanyFalseAndIdNot(
                                                                taxNumber,
                                                                excludedId);

                if (duplicateTax) {
                        throw new ConflictException(
                                        "Bu vergi numarasıyla kayıtlı başka bir şirket bulunuyor.");
                }
        }

        private void ensureCompanyCanHostActiveUser(
                        Company company,
                        boolean active) {
                if (active &&
                                !company.isActive()) {
                        throw new ForbiddenOperationException(
                                        "Pasif bir şirkette kullanıcı aktifleştirilemez.");
                }
        }

        private static String normalizeSpaces(
                        String value) {
                return value == null
                                ? ""
                                : value
                                                .trim()
                                                .replaceAll(
                                                                "\\s+",
                                                                " ");
        }

        private static String fullName(
                        AdminUserRequest request) {
                return (request
                                .firstName()
                                .trim() +
                                " " +
                                request
                                                .lastName()
                                                .trim())
                                .trim();
        }

        private static UserRole role(
                        String value) {
                return switch (value == null
                                ? ""
                                : value
                                                .trim()
                                                .toUpperCase(
                                                                Locale.ROOT)) {
                        case "COMPANY_ADMIN" ->
                                UserRole.COMPANY_ADMIN;

                        case "COMPANY_USER",
                                        "USER" ->
                                UserRole.USER;

                        default ->
                                throw new IllegalArgumentException(
                                                "Geçersiz kullanıcı rolü.");
                };
        }

        private void applyLogo(
                        Company company,
                        String dataUrl) {
                /*
                 * null = logo üzerinde değişiklik yok.
                 */
                if (dataUrl == null) {
                        return;
                }

                /*
                 * Boş string = logoyu kaldır.
                 */
                if (dataUrl.isBlank()) {
                        files.retire(company.getLogoStorageKey());
                        company.removeLogo();
                        return;
                }

                if (dataUrl.length() > 2_800_000) {
                        throw new InvalidFileException("Şirket logosu 2 MB sınırını aşamaz.");
                }

                String prefix = "data:image/png;base64,";

                if (!dataUrl.startsWith(prefix)) {
                        throw new InvalidFileException(
                                        "Şirket logosu geçerli bir PNG olmalıdır.");
                }

                byte[] bytes;

                try {
                        bytes = Base64
                                        .getDecoder()
                                        .decode(
                                                        dataUrl.substring(
                                                                        prefix.length()));
                } catch (IllegalArgumentException error) {
                        throw new InvalidFileException(
                                        "Şirket logosu okunamadı.");
                }

                pngFiles.validate(bytes, MAX_LOGO_BYTES, "Şirket logosu");

                String previousStorageKey = company.getLogoStorageKey();
                String storageKey = files.storeCompanyLogo(company.getId(), bytes);

                company.updateLogo(storageKey, "image/png");
                files.retire(previousStorageKey);
        }

        public record CompanyLogo(byte[] bytes, String contentType, long version) {
        }
}
