package tr.com.cadviewer.admin;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;
import tr.com.cadviewer.admin.dto.AdminUserRequest;
import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.auth.repository.RefreshTokenRepository;
import tr.com.cadviewer.common.exception.ForbiddenOperationException;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.common.file.PngFileValidator;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.company.CompanyRepository;
import tr.com.cadviewer.security.CurrentUser;
import tr.com.cadviewer.security.CurrentUserService;
import tr.com.cadviewer.storage.ManagedFileStorage;
import tr.com.cadviewer.user.UserAccountRepository;
import tr.com.cadviewer.user.UserRole;

class AdminServiceAuthorizationTest {
    private CompanyRepository companies;
    private UserAccountRepository users;
    private CurrentUserService current;
    private AdminService service;

    @BeforeEach
    void setUp() {
        companies = mock(CompanyRepository.class);
        users = mock(UserAccountRepository.class);
        current = mock(CurrentUserService.class);
        service = new AdminService(companies, users, mock(PasswordEncoder.class), current,
                mock(AuditService.class), mock(RefreshTokenRepository.class), new PngFileValidator(),
                mock(ManagedFileStorage.class));
    }

    @Test
    void superuserCanCreateOnlyCompanyManagerAccounts() {
        UUID systemCompanyId = UUID.randomUUID();
        UUID targetCompanyId = UUID.randomUUID();
        Company company = mock(Company.class);
        when(company.isSystemCompany()).thenReturn(false);
        when(companies.findById(targetCompanyId)).thenReturn(Optional.of(company));
        when(current.require()).thenReturn(
                new CurrentUser(UUID.randomUUID(), systemCompanyId, "superuser", UserRole.SUPERUSER));

        AdminUserRequest request = request(targetCompanyId, "USER");

        assertThrows(ForbiddenOperationException.class,
                () -> service.createUser(request, "127.0.0.1"));
    }

    @Test
    void companyManagerCannotTargetAnotherTenant() {
        UUID ownCompanyId = UUID.randomUUID();
        UUID foreignCompanyId = UUID.randomUUID();
        when(current.require()).thenReturn(
                new CurrentUser(UUID.randomUUID(), ownCompanyId, "manager", UserRole.COMPANY_ADMIN));

        assertThrows(ResourceNotFoundException.class,
                () -> service.createUser(request(foreignCompanyId, "COMPANY_USER"), "127.0.0.1"));
        verify(companies, never()).findById(foreignCompanyId);
    }

    @Test
    void companyManagerCannotCreateAnotherManager() {
        UUID ownCompanyId = UUID.randomUUID();
        Company company = mock(Company.class);
        when(company.isSystemCompany()).thenReturn(false);
        when(companies.findById(ownCompanyId)).thenReturn(Optional.of(company));
        when(current.require()).thenReturn(
                new CurrentUser(UUID.randomUUID(), ownCompanyId, "manager", UserRole.COMPANY_ADMIN));

        assertThrows(ForbiddenOperationException.class,
                () -> service.createUser(request(ownCompanyId, "COMPANY_ADMIN"), "127.0.0.1"));
    }

    private static AdminUserRequest request(UUID companyId, String role) {
        return new AdminUserRequest("Test", "Kullanıcı", "test.user", "", companyId, role,
                "Strong!Pass123", true);
    }
}
