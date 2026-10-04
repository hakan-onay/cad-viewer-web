package tr.com.cadviewer.admin;

import java.util.List;
import java.util.UUID;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import tr.com.cadviewer.admin.dto.AdminCompanyLookupView;
import tr.com.cadviewer.admin.dto.AdminCompanyRequest;
import tr.com.cadviewer.admin.dto.AdminCompanyView;
import tr.com.cadviewer.admin.dto.AdminOverviewResponse;
import tr.com.cadviewer.admin.dto.AdminStatusRequest;
import tr.com.cadviewer.admin.dto.AdminTemporaryPasswordRequest;
import tr.com.cadviewer.admin.dto.AdminUserCredentialView;
import tr.com.cadviewer.admin.dto.AdminUserRequest;
import tr.com.cadviewer.admin.dto.AdminUserView;

@RestController
@RequestMapping("/api/admin")
public class AdminController {

        private final AdminService service;

        public AdminController(AdminService service) {
                this.service = service;
        }

        @GetMapping("/overview")
        @PreAuthorize("hasRole('SUPERUSER')")
        public AdminOverviewResponse overview() {
                return service.overview();
        }

        @GetMapping("/companies")
        @PreAuthorize("hasRole('SUPERUSER')")
        public List<AdminCompanyView> companies() {
                return service.companies();
        }

        /**
         * Kullanıcı formundaki autocomplete için hafif endpoint.
         *
         * Örnek:
         * GET /api/admin/companies/lookup?q=onay&limit=8
         */
        @GetMapping("/companies/lookup")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public List<AdminCompanyLookupView> companyLookup(
                        @RequestParam(defaultValue = "") String q,
                        @RequestParam(defaultValue = "8") int limit) {
                return service.companyLookup(q, limit);
        }

        /**
         * Düzenleme ekranı artık bütün şirket listesini çekmek yerine
         * yalnızca seçilen şirketi yükler.
         */
        @GetMapping("/companies/{id}")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public AdminCompanyView company(@PathVariable UUID id) {
                return service.company(id);
        }

        @GetMapping("/companies/{id}/logo")
        @PreAuthorize("hasRole('SUPERUSER')")
        public ResponseEntity<byte[]> companyLogo(@PathVariable UUID id) {
                AdminService.CompanyLogo logo = service.companyLogo(id);
                return ResponseEntity.ok()
                                .cacheControl(CacheControl.noCache().cachePrivate())
                                .eTag("company-" + logo.version())
                                .contentType(MediaType.parseMediaType(logo.contentType()))
                                .body(logo.bytes());
        }

        @PostMapping("/companies")
        @PreAuthorize("hasRole('SUPERUSER')")
        public ResponseEntity<AdminCompanyView> createCompany(
                        @Valid @RequestBody AdminCompanyRequest request,
                        HttpServletRequest servlet) {
                return ResponseEntity
                                .status(HttpStatus.CREATED)
                                .body(
                                                service.createCompany(
                                                                request,
                                                                servlet.getRemoteAddr()));
        }

        @PutMapping("/companies/{id}")
        @PreAuthorize("hasRole('SUPERUSER')")
        public AdminCompanyView updateCompany(
                        @PathVariable UUID id,
                        @Valid @RequestBody AdminCompanyRequest request,
                        HttpServletRequest servlet) {
                return service.updateCompany(
                                id,
                                request,
                                servlet.getRemoteAddr());
        }

        @DeleteMapping("/companies/{id}")
        @PreAuthorize("hasRole('SUPERUSER')")
        public ResponseEntity<Void> deactivateCompany(
                        @PathVariable UUID id,
                        HttpServletRequest servlet) {
                service.setCompanyStatus(
                                id,
                                false,
                                servlet.getRemoteAddr());

                return ResponseEntity.noContent().build();
        }

        @PatchMapping("/companies/{id}/status")
        @PreAuthorize("hasRole('SUPERUSER')")
        public AdminCompanyView setCompanyStatus(
                        @PathVariable UUID id,
                        @RequestBody AdminStatusRequest request,
                        HttpServletRequest servlet) {
                return service.setCompanyStatus(
                                id,
                                request.active(),
                                servlet.getRemoteAddr());
        }

        @GetMapping("/users")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public List<AdminUserView> users(
                        @RequestParam(required = false) UUID companyId) {
                return service.users(companyId);
        }

        /**
         * Kullanıcı düzenleme ekranı için tek kayıt endpoint'i.
         */
        @GetMapping("/users/{id}")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public AdminUserView user(@PathVariable UUID id) {
                return service.user(id);
        }

        @PostMapping("/users")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public ResponseEntity<AdminUserCredentialView> createUser(
                        @Valid @RequestBody AdminUserRequest request,
                        HttpServletRequest servlet) {
                return ResponseEntity
                                .status(HttpStatus.CREATED)
                                .body(
                                                service.createUser(
                                                                request,
                                                                servlet.getRemoteAddr()));
        }

        @PutMapping("/users/{id}")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public AdminUserView updateUser(
                        @PathVariable UUID id,
                        @Valid @RequestBody AdminUserRequest request,
                        HttpServletRequest servlet) {
                return service.updateUser(
                                id,
                                request,
                                servlet.getRemoteAddr());
        }

        @DeleteMapping("/users/{id}")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public ResponseEntity<Void> deleteUser(
                        @PathVariable UUID id,
                        HttpServletRequest servlet) {
                service.deleteUser(
                                id,
                                servlet.getRemoteAddr());

                return ResponseEntity.noContent().build();
        }

        @PatchMapping("/users/{id}/status")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public AdminUserView setUserStatus(
                        @PathVariable UUID id,
                        @RequestBody AdminStatusRequest request,
                        HttpServletRequest servlet) {
                return service.setUserStatus(
                                id,
                                request.active(),
                                servlet.getRemoteAddr());
        }

        @PutMapping("/users/{id}/temporary-password")
        @PreAuthorize("hasAnyRole('SUPERUSER','COMPANY_ADMIN')")
        public AdminUserCredentialView resetTemporaryPassword(
                        @PathVariable UUID id,
                        @Valid @RequestBody AdminTemporaryPasswordRequest request,
                        HttpServletRequest servlet) {
                return service.resetTemporaryPassword(
                                id,
                                request.temporaryPassword(),
                                servlet.getRemoteAddr());
        }
}
