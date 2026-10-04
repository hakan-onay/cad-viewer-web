package tr.com.cadviewer.catalog;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import tr.com.cadviewer.common.exception.ConflictException;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.security.CurrentUser;
import tr.com.cadviewer.security.CurrentUserService;
import tr.com.cadviewer.user.UserAccount;
import tr.com.cadviewer.user.UserAccountRepository;

@RestController
@RequestMapping("/api/material-catalog")
public class MaterialCatalogController {

    private final MaterialCatalogRepository catalog;
    private final UserAccountRepository users;
    private final CurrentUserService current;

    public MaterialCatalogController(
            MaterialCatalogRepository catalog,
            UserAccountRepository users,
            CurrentUserService current
    ) {
        this.catalog = catalog;
        this.users = users;
        this.current = current;
    }

    /** CAD ve Teklif Hazırla autocomplete: şirket + ortak sistem malzemeleri. */
    @GetMapping
    @Transactional(readOnly = true)
    public List<MaterialCatalogView> search(
            @RequestParam(defaultValue = "") @Size(max = 100) String q
    ) {
        CurrentUser principal = current.require();
        String normalized = normalize(q);

        /*
         * Tek karakterlik aramalar binlerce aday üretip gereksiz DB ve ağ yükü
         * oluşturuyor. İki karakterden sonra arama başlatılır.
         */
        if (normalized.length() < 2) {
            return List.of();
        }

        return catalog
                .searchRows(principal.companyId(), normalized, PageRequest.of(0, 15))
                .stream()
                .map(MaterialCatalogView::from)
                .toList();
    }

    /** /malzemeler ekranı: sadece oturumdaki şirketin aktif kayıtları. */
    @GetMapping("/manage")
    @Transactional(readOnly = true)
    public List<MaterialCatalogView> manage() {
        CurrentUser principal = current.require();

        return catalog
                .findAllByCreatedByCompany_IdAndSystemEntryFalseAndActiveTrueOrderByNameAsc(
                        principal.companyId()
                )
                .stream()
                .map(MaterialCatalogView::from)
                .toList();
    }

    /** Yeni şirket malzemesi. companyId istemciden kabul edilmez. */
    @PostMapping
    @Transactional
    public ResponseEntity<MaterialCatalogView> create(
            @Valid @RequestBody MaterialCatalogRequest request
    ) {
        CurrentUser principal = current.require();

        String name = request.name().trim();
        String normalized = normalize(name);
        String unit = normalizeUnit(request.defaultUnit());

        if (normalized.isBlank()) {
            throw new IllegalArgumentException("Malzeme adı boş olamaz.");
        }

        var existing = catalog
                .findByCreatedByCompany_IdAndSystemEntryFalseAndNormalizedName(
                        principal.companyId(),
                        normalized
                );

        if (existing.isPresent()) {
            MaterialCatalogEntry found = existing.get();

            if (found.isActive()) {
                throw new ConflictException(
                        "Bu malzeme şirket kataloğunuzda zaten bulunuyor."
                );
            }

            found.update(name, normalized, unit);
            found.activate();

            MaterialCatalogEntry restored = catalog.saveAndFlush(found);
            return ResponseEntity
                    .status(HttpStatus.CREATED)
                    .body(MaterialCatalogView.from(restored));
        }

        UserAccount user = users
                .findWithCompanyById(principal.userId())
                .orElseThrow(
                        () -> new ResourceNotFoundException("Kullanıcı bulunamadı.")
                );

        MaterialCatalogEntry saved = catalog.saveAndFlush(
                new MaterialCatalogEntry(name, normalized, unit, user)
        );

        return ResponseEntity
                .status(HttpStatus.CREATED)
                .body(MaterialCatalogView.from(saved));
    }

    @PutMapping("/{id}")
    @Transactional
    public MaterialCatalogView update(
            @PathVariable UUID id,
            @Valid @RequestBody MaterialCatalogRequest request
    ) {
        CurrentUser principal = current.require();
        MaterialCatalogEntry entry = requireCompanyEntry(id, principal.companyId());

        String name = request.name().trim();
        String normalized = normalize(name);
        String unit = normalizeUnit(request.defaultUnit());

        if (normalized.isBlank()) {
            throw new IllegalArgumentException("Malzeme adı boş olamaz.");
        }

        catalog
                .findByCreatedByCompany_IdAndSystemEntryFalseAndNormalizedName(
                        principal.companyId(),
                        normalized
                )
                .filter(other -> !other.getId().equals(id))
                .ifPresent(other -> {
                    throw new ConflictException(
                            "Bu malzeme şirket kataloğunuzda zaten bulunuyor."
                    );
                });

        entry.update(name, normalized, unit);
        entry.activate();
        return MaterialCatalogView.from(catalog.saveAndFlush(entry));
    }

    /** Fiziksel silme yok; geçmiş teklifler için kayıt pasife alınır. */
    @DeleteMapping("/{id}")
    @Transactional
    public ResponseEntity<Void> remove(@PathVariable UUID id) {
        CurrentUser principal = current.require();
        MaterialCatalogEntry entry = requireCompanyEntry(id, principal.companyId());

        entry.deactivate();
        catalog.saveAndFlush(entry);
        return ResponseEntity.noContent().build();
    }

    private MaterialCatalogEntry requireCompanyEntry(UUID id, UUID companyId) {
        return catalog
                .findByIdAndCreatedByCompany_IdAndSystemEntryFalse(id, companyId)
                .orElseThrow(
                        () -> new ResourceNotFoundException("Malzeme kaydı bulunamadı.")
                );
    }

    static String normalize(String value) {
        String lowered = value == null
                ? ""
                : value.trim().toLowerCase(Locale.forLanguageTag("tr"));

        return Normalizer
                .normalize(lowered, Normalizer.Form.NFKC)
                .replaceAll("\\s+", " ");
    }

    static String normalizeUnit(String value) {
        return value.trim().toUpperCase(Locale.ROOT);
    }

    public record MaterialCatalogRequest(
            @NotBlank @Size(max = 300) String name,
            @NotBlank @Size(max = 30) String defaultUnit
    ) {
    }

    public record MaterialCatalogView(
            UUID id,
            String name,
            String defaultUnit,
            long usageCount,
            String scope
    ) {
        static MaterialCatalogView from(MaterialCatalogEntry item) {
            return new MaterialCatalogView(
                    item.getId(),
                    item.getName(),
                    item.getDefaultUnit(),
                    item.getUsageCount(),
                    item.isSystemEntry() ? "SYSTEM" : "COMPANY"
            );
        }

        static MaterialCatalogView from(MaterialCatalogRepository.MaterialCatalogRow item) {
            return new MaterialCatalogView(
                    item.getId(),
                    item.getName(),
                    item.getDefaultUnit(),
                    item.getUsageCount(),
                    item.getSystemEntry() ? "SYSTEM" : "COMPANY"
            );
        }
    }
}
