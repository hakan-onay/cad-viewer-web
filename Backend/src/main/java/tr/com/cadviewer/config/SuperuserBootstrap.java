package tr.com.cadviewer.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.company.CompanyRepository;
import tr.com.cadviewer.user.UserAccount;
import tr.com.cadviewer.user.UserAccountRepository;
import tr.com.cadviewer.user.UserRole;

@Component
public class SuperuserBootstrap implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(SuperuserBootstrap.class);
    private final SuperuserProperties properties;
    private final CompanyRepository companies;
    private final UserAccountRepository users;
    private final PasswordEncoder passwords;

    public SuperuserBootstrap(SuperuserProperties properties, CompanyRepository companies,
            UserAccountRepository users, PasswordEncoder passwords) {
        this.properties = properties;
        this.companies = companies;
        this.users = users;
        this.passwords = passwords;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        long count = users.countByRole(UserRole.SUPERUSER);
        if (count > 1)
            throw new IllegalStateException("Veritabanında birden fazla SuperUser hesabı bulunuyor.");
        if (count == 1) {
            log.info("SuperUser hesabı hazır.");
            return;
        }

        String username = UserAccount.normalizeUsername(properties.username());
        String password = properties.password() == null ? "" : properties.password();
        String fullName = properties.fullName() == null || properties.fullName().isBlank()
                ? "CAD Viewer SuperUser"
                : properties.fullName().trim();
        if (username.isBlank() || password.length() < 12 || password.length() > 128
                || !password.matches("^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^A-Za-z0-9]).+$"))
            throw new IllegalStateException(
                    "İlk kurulum için geçerli SUPERUSER_USERNAME ve 12-128 karakterlik; büyük/küçük harf, "
                            + "rakam ve özel karakter içeren SUPERUSER_PASSWORD zorunludur.");
        username = UserAccount.requireValidUsername(username);
        if (users.existsByUsernameNormalized(username))
            throw new IllegalStateException("SUPERUSER_USERNAME başka bir kullanıcı tarafından kullanılıyor.");

        Company systemCompany = companies.findBySystemCompanyTrue()
                .orElseGet(() -> companies.save(new Company("CAD Viewer Sistem Yönetimi", "", true)));
        users.saveAndFlush(new UserAccount(systemCompany, username, fullName, passwords.encode(password),
                UserRole.SUPERUSER));
        log.info("İlk SuperUser hesabı oluşturuldu: {}", username);
    }
}
