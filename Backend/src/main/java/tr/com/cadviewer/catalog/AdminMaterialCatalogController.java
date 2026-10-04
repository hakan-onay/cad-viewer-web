package tr.com.cadviewer.catalog;

import java.util.List;
import java.util.UUID;

import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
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

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.common.exception.ConflictException;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.security.CurrentUser;
import tr.com.cadviewer.security.CurrentUserService;
import tr.com.cadviewer.user.UserAccount;
import tr.com.cadviewer.user.UserAccountRepository;
import tr.com.cadviewer.user.UserRole;

@RestController
@RequestMapping("/api/admin/material-catalog")
@PreAuthorize("denyAll()")
public class AdminMaterialCatalogController {

    private final MaterialCatalogRepository catalog;
    private final UserAccountRepository users;
    private final CurrentUserService current;
    private final AuditService audit;

    public AdminMaterialCatalogController(
            MaterialCatalogRepository catalog,
            UserAccountRepository users,
            CurrentUserService current,
            AuditService audit
    ) {
        this.catalog = catalog;
        this.users = users;
        this.current = current;
        this.audit = audit;
    }

    @GetMapping
    @Transactional(readOnly = true)
    public AdminMaterialPage list(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size,
            @RequestParam(defaultValue = "") String q
    ) {
        requireSuperuser();

        int safePage = Math.max(0, page);
        int safeSize = Math.max(20, Math.min(size, 100));
        String normalized = MaterialCatalogController.normalize(q);

        var result = catalog.findSystemPage(
                normalized,
                PageRequest.of(safePage, safeSize)
        );

        return new AdminMaterialPage(
                result.getContent()
                        .stream()
                        .map(MaterialCatalogController.MaterialCatalogView::from)
                        .toList(),
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    @PostMapping
    @Transactional
    public ResponseEntity<MaterialCatalogController.MaterialCatalogView> create(
            @Valid @RequestBody MaterialCatalogController.MaterialCatalogRequest request,
            HttpServletRequest servlet
    ) {
        UserAccount superuser = requireSuperuser();
        CurrentUser principal = current.require();

        String name = request.name().trim();
        String normalized = MaterialCatalogController.normalize(name);
        String unit = MaterialCatalogController.normalizeUnit(request.defaultUnit());

        if (normalized.isBlank()) {
            throw new IllegalArgumentException("Malzeme adı boş olamaz.");
        }

        var existing = catalog.findBySystemEntryTrueAndNormalizedName(normalized);

        if (existing.isPresent()) {
            MaterialCatalogEntry found = existing.get();

            if (found.isActive()) {
                throw new ConflictException("Bu ortak malzeme zaten bulunuyor.");
            }

            found.update(name, normalized, unit);
            found.activate();
            MaterialCatalogEntry restored = catalog.saveAndFlush(found);

            audit.record(
                    principal.companyId(),
                    principal.userId(),
                    "ADMIN_SYSTEM_MATERIAL_RESTORED",
                    true,
                    servlet.getRemoteAddr(),
                    "materialId=" + restored.getId()
            );

            return ResponseEntity
                    .status(HttpStatus.CREATED)
                    .body(MaterialCatalogController.MaterialCatalogView.from(restored));
        }

        MaterialCatalogEntry saved = catalog.saveAndFlush(
                MaterialCatalogEntry.system(name, normalized, unit, superuser)
        );

        audit.record(
                principal.companyId(),
                principal.userId(),
                "ADMIN_SYSTEM_MATERIAL_CREATED",
                true,
                servlet.getRemoteAddr(),
                "materialId=" + saved.getId()
        );

        return ResponseEntity
                .status(HttpStatus.CREATED)
                .body(MaterialCatalogController.MaterialCatalogView.from(saved));
    }

    @PutMapping("/{id}")
    @Transactional
    public MaterialCatalogController.MaterialCatalogView update(
            @PathVariable UUID id,
            @Valid @RequestBody MaterialCatalogController.MaterialCatalogRequest request,
            HttpServletRequest servlet
    ) {
        requireSuperuser();
        CurrentUser principal = current.require();
        MaterialCatalogEntry entry = requireSystemEntry(id);

        String name = request.name().trim();
        String normalized = MaterialCatalogController.normalize(name);
        String unit = MaterialCatalogController.normalizeUnit(request.defaultUnit());

        if (normalized.isBlank()) {
            throw new IllegalArgumentException("Malzeme adı boş olamaz.");
        }

        catalog
                .findBySystemEntryTrueAndNormalizedName(normalized)
                .filter(other -> !other.getId().equals(id))
                .ifPresent(other -> {
                    throw new ConflictException("Bu ortak malzeme zaten bulunuyor.");
                });

        entry.update(name, normalized, unit);
        entry.activate();
        MaterialCatalogEntry saved = catalog.saveAndFlush(entry);

        audit.record(
                principal.companyId(),
                principal.userId(),
                "ADMIN_SYSTEM_MATERIAL_UPDATED",
                true,
                servlet.getRemoteAddr(),
                "materialId=" + saved.getId()
        );

        return MaterialCatalogController.MaterialCatalogView.from(saved);
    }

    @DeleteMapping("/{id}")
    @Transactional
    public ResponseEntity<Void> remove(
            @PathVariable UUID id,
            HttpServletRequest servlet
    ) {
        requireSuperuser();
        CurrentUser principal = current.require();
        MaterialCatalogEntry entry = requireSystemEntry(id);

        entry.deactivate();
        catalog.saveAndFlush(entry);

        audit.record(
                principal.companyId(),
                principal.userId(),
                "ADMIN_SYSTEM_MATERIAL_DEACTIVATED",
                true,
                servlet.getRemoteAddr(),
                "materialId=" + id
        );

        return ResponseEntity.noContent().build();
    }

    private UserAccount requireSuperuser() {
        CurrentUser principal = current.require();

        UserAccount user = users
                .findWithCompanyById(principal.userId())
                .orElseThrow(
                        () -> new ResourceNotFoundException("Kullanıcı bulunamadı.")
                );

        if (user.getRole() != UserRole.SUPERUSER) {
            throw new AccessDeniedException(
                    "Bu işlem yalnızca SuperUser tarafından yapılabilir."
            );
        }

        return user;
    }

    private MaterialCatalogEntry requireSystemEntry(UUID id) {
        return catalog
                .findByIdAndSystemEntryTrue(id)
                .orElseThrow(
                        () -> new ResourceNotFoundException("Ortak malzeme bulunamadı.")
                );
    }
    public record AdminMaterialPage(
            List<MaterialCatalogController.MaterialCatalogView> content,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {
    }

}
