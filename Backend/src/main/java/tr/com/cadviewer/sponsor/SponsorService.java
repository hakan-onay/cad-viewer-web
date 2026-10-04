package tr.com.cadviewer.sponsor;

import java.util.*;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.common.exception.*;
import tr.com.cadviewer.common.file.PngFileValidator;
import tr.com.cadviewer.company.CompanyRepository;
import tr.com.cadviewer.security.*;
import tr.com.cadviewer.storage.ManagedFileStorage;
import tr.com.cadviewer.user.UserRole;

@Service
public class SponsorService {
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private final CompanySponsorRepository sponsors;
    private final CompanyRepository companies;
    private final CurrentUserService current;
    private final AuditService audit;
    private final PngFileValidator pngFiles;
    private final ManagedFileStorage files;

    public SponsorService(CompanySponsorRepository sponsors, CompanyRepository companies,
            CurrentUserService current, AuditService audit, PngFileValidator pngFiles,
            ManagedFileStorage files) {
        this.sponsors = sponsors;
        this.companies = companies;
        this.current = current;
        this.audit = audit;
        this.pngFiles = pngFiles;
        this.files = files;
    }

    @Transactional(readOnly = true)
    public List<SponsorView> list() {
        CurrentUser principal = current.require();
        return sponsors.findActiveRows(principal.companyId()).stream()
                .map(SponsorView::from).toList();
    }

    @Transactional
    public SponsorView upload(String displayName, MultipartFile file, String ip) {
        CurrentUser principal = requireCompanyAdmin();
        byte[] bytes = readPng(file);
        var company = companies.findById(principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Şirket bulunamadı."));
        int nextOrder = sponsors.findMaxSortOrder(principal.companyId()) + 1;
        String fallback = file.getOriginalFilename() == null ? "Sponsor" : file.getOriginalFilename();
        String name = displayName == null || displayName.isBlank() ? fallback.replaceFirst("(?i)\\.png$", "") : displayName;
        String storageKey = files.storeSponsor(principal.companyId(), bytes);
        CompanySponsor saved = sponsors.saveAndFlush(
                new CompanySponsor(company, name, fallback, storageKey, nextOrder));
        audit.record(principal.companyId(), principal.userId(), "SPONSOR_ADDED", true, ip,
                "sponsorId=" + saved.getId());
        return SponsorView.from(saved);
    }

    @Transactional
    public void remove(UUID id, String ip) {
        CurrentUser principal = requireCompanyAdmin();
        CompanySponsor sponsor = sponsors.findByIdAndCompany_Id(id, principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Sponsor logosu bulunamadı."));
        sponsor.deactivate();
        sponsors.save(sponsor);
        audit.record(principal.companyId(), principal.userId(), "SPONSOR_REMOVED", true, ip, "sponsorId=" + id);
    }

    @Transactional(readOnly = true)
    public SponsorFile image(UUID id) {
        CurrentUser principal = current.require();
        CompanySponsor sponsor = sponsors.findByIdAndCompany_Id(id, principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Sponsor logosu bulunamadı."));
        byte[] bytes = sponsor.getImageStorageKey() == null
                ? sponsor.getImageData()
                : files.readPng(sponsor.getImageStorageKey(), MAX_BYTES);
        return new SponsorFile(bytes, MediaType.IMAGE_PNG_VALUE, sponsor.getVersion());
    }

    private CurrentUser requireCompanyAdmin() {
        CurrentUser principal = current.require();
        if (principal.role() != UserRole.COMPANY_ADMIN)
            throw new ForbiddenOperationException("Sponsor logolarını yalnız şirket yöneticisi değiştirebilir.");
        return principal;
    }

    private byte[] readPng(MultipartFile file) {
        if (file == null || file.isEmpty() || file.getSize() > MAX_BYTES) {
            throw new InvalidFileException("Sponsor PNG dosyası boş olamaz ve 2 MB sınırını aşamaz.");
        }
        byte[] bytes;
        try { bytes = file.getBytes(); }
        catch (Exception error) { throw new InvalidFileException("Sponsor PNG dosyası okunamadı."); }
        return pngFiles.validate(bytes, MAX_BYTES, "Sponsor PNG dosyası");
    }

    public record SponsorFile(byte[] bytes, String contentType, long version) { }
}
