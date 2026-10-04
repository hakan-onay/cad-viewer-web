package tr.com.cadviewer.offer;

import java.math.BigDecimal;
import java.time.Year;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.common.exception.ConflictException;
import tr.com.cadviewer.common.exception.ResourceNotFoundException;
import tr.com.cadviewer.company.Company;
import tr.com.cadviewer.company.CompanyRepository;
import tr.com.cadviewer.offer.dto.OfferRequest;
import tr.com.cadviewer.offer.dto.OfferResponse;
import tr.com.cadviewer.offer.dto.OfferSummaryResponse;
import tr.com.cadviewer.project.CadProject;
import tr.com.cadviewer.project.CadProjectRepository;
import tr.com.cadviewer.project.ProjectService;
import tr.com.cadviewer.project.dto.MaterialEstimateDto;
import tr.com.cadviewer.project.dto.MaterialHeaderDto;
import tr.com.cadviewer.project.dto.MaterialItemDto;
import tr.com.cadviewer.security.CurrentUser;
import tr.com.cadviewer.security.CurrentUserService;
import tr.com.cadviewer.sponsor.CompanySponsor;
import tr.com.cadviewer.sponsor.CompanySponsorRepository;
import tr.com.cadviewer.sponsor.SponsorView;
import tr.com.cadviewer.user.UserAccount;
import tr.com.cadviewer.user.UserAccountRepository;

@Service
public class OfferService {

    private final OfferRepository offers;
    private final CompanyRepository companies;
    private final UserAccountRepository users;
    private final CadProjectRepository projects;
    private final ProjectService projectService;
    private final CompanySponsorRepository sponsors;
    private final CurrentUserService current;
    private final AuditService audit;

    public OfferService(
            OfferRepository offers,
            CompanyRepository companies,
            UserAccountRepository users,
            CadProjectRepository projects,
            ProjectService projectService,
            CompanySponsorRepository sponsors,
            CurrentUserService current,
            AuditService audit) {

        this.offers = offers;
        this.companies = companies;
        this.users = users;
        this.projects = projects;
        this.projectService = projectService;
        this.sponsors = sponsors;
        this.current = current;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<OfferSummaryResponse> list() {
        CurrentUser principal = current.require();

        return offers
                .findSummariesByCompanyId(
                        principal.companyId())
                .stream()
                .map(row -> new OfferSummaryResponse(
                        row.getId(), row.getOfferNumber(), row.getSubject(), row.getRelated(),
                        row.getOfferDate(), row.getItemCount() == null ? 0 : row.getItemCount(),
                        row.getGrandTotal() == null ? BigDecimal.ZERO : row.getGrandTotal(),
                        row.getSourceProjectId(), row.getSourceProjectName(), row.getCreatedBy(), row.getUpdatedAt()))
                .toList();
    }

    @Transactional(readOnly = true)
    public OfferResponse get(UUID id) {
        CurrentUser principal = current.require();

        Offer offer = requireOffer(
                id,
                principal);

        return response(offer);
    }

    /*
     * =========================================================
     * CREATE
     * =========================================================
     */

    @Transactional
    public OfferResponse create(
            OfferRequest request,
            String ip) {

        CurrentUser principal = current.require();
        MaterialEstimateDto estimate = cleanEstimate(request);
        Long synchronizedRevision = synchronizeSource(request.sourceProjectId(), estimate, ip);

        /*
         * Bir CAD projesi tek mantıksal teklife bağlıdır. İstemci ilk POST'un
         * yanıtını kaybetse veya iki sekme aynı anda kaydetse bile proje kilidi
         * altında mevcut kayıt tekrar aranır ve mükerrer satır oluşturulmaz.
         */
        if (request.sourceProjectId() != null) {
            Offer existing = offers
                    .findFirstByCompany_IdAndSourceProject_IdOrderByUpdatedAtDesc(
                            principal.companyId(), request.sourceProjectId())
                    .orElse(null);

            if (existing != null) {
                apply(existing, request, estimate, synchronizedRevision, principal);
                Offer saved = offers.saveAndFlush(existing);
                audit.record(principal.companyId(), principal.userId(), "OFFER_UPDATED_FROM_SOURCE_POST", true, ip,
                        "offerId=" + saved.getId() + ";projectId=" + request.sourceProjectId());
                return response(saved);
            }
        }

        Company company = companies
                .findById(
                        principal.companyId())
                .orElseThrow(
                        () -> new ResourceNotFoundException(
                                "Şirket bulunamadı."));

        UserAccount user = users
                .findWithCompanyById(
                        principal.userId())
                .orElseThrow(
                        () -> new ResourceNotFoundException(
                                "Kullanıcı bulunamadı."));

        /*
         * new Offer SADECE POST/create işleminde.
         */
        Offer offer = new Offer(
                company,
                user,
                nextNumber());

        apply(offer, request, estimate, synchronizedRevision, principal);

        Offer saved = offers.saveAndFlush(
                offer);

        audit.record(
                principal.companyId(),
                principal.userId(),
                "OFFER_CREATED",
                true,
                ip,
                "offerId=" + saved.getId());

        return response(saved);
    }

    /*
     * =========================================================
     * UPDATE
     * =========================================================
     */

    @Transactional
    public OfferResponse update(
            UUID id,
            OfferRequest request,
            String ip) {

        CurrentUser principal = current.require();

        /*
         * Yeni Offer oluşturulmuyor.
         *
         * DB'deki AYNI teklif ID'si alınıyor.
         */
        Offer offer = requireOffer(
                id,
                principal);

        UUID previousProjectId = offer.getSourceProject() == null
                ? null
                : offer.getSourceProject().getId();
        MaterialEstimateDto estimate = cleanEstimate(request);
        Long synchronizedRevision = synchronizeSource(request.sourceProjectId(), estimate, ip);

        if (request.sourceProjectId() != null) {
            Offer linked = offers
                    .findFirstByCompany_IdAndSourceProject_IdOrderByUpdatedAtDesc(
                            principal.companyId(), request.sourceProjectId())
                    .orElse(null);
            if (linked != null && !linked.getId().equals(id)) {
                throw new ConflictException("Bu CAD projesine bağlı başka bir teklif zaten var.");
            }
        }

        if (previousProjectId != null && !previousProjectId.equals(request.sourceProjectId())) {
            projectService.clearMaterialEstimateIfPresent(previousProjectId, ip);
        }

        /*
         * Aynı entity üzerinde güncel değerler uygulanıyor.
         */
        apply(offer, request, estimate, synchronizedRevision, principal);

        /*
         * Hibernate UPDATE çalıştıracak.
         */
        Offer saved = offers.saveAndFlush(
                offer);

        audit.record(
                principal.companyId(),
                principal.userId(),
                "OFFER_UPDATED",
                true,
                ip,
                "offerId=" + id);

        return response(saved);
    }

    /*
     * =========================================================
     * ARCHIVE
     * =========================================================
     */

    /*
     * =========================================================
     * DELETE
     * =========================================================
     */

    @Transactional
    public void delete(
                    UUID id,
                    String ip) {

            CurrentUser principal = current.require();

            /*
             * requireOffer hem teklifin var olduğunu
             * hem de giriş yapan şirketin teklifine ait olduğunu
             * kontrol ediyor.
             *
             * Böylece kullanıcı başka şirketin teklif ID'sini
             * request'e yazarak silemez.
             */
            Offer offer = requireOffer(
                            id,
                            principal);

            String offerNumber = offer.getOfferNumber();
            UUID sourceProjectId = offer.getSourceProject() == null
                            ? null
                            : offer.getSourceProject().getId();

            /*
             * Teklif DB'den fiziksel olarak silinir.
             *
             * offer_items ve offer_sponsors tablolarındaki
             * foreign key'ler ON DELETE CASCADE olduğu için
             * bağlı satırlar PostgreSQL tarafından temizlenir.
             */
            offers.delete(offer);
            offers.flush();

            if (sourceProjectId != null) {
                    projectService.clearMaterialEstimateIfPresent(sourceProjectId, ip);
            }

            audit.record(
                            principal.companyId(),
                            principal.userId(),
                            "OFFER_DELETED",
                            true,
                            ip,
                            "offerId=" + id
                                            + ", offerNumber=" + offerNumber);
    }

    /*
     * =========================================================
     * APPLY
     * =========================================================
     */

    private void apply(
            Offer offer,
            OfferRequest request,
            MaterialEstimateDto estimate,
            Long synchronizedRevision,
            CurrentUser principal) {

        /*
         * BACKEND GARANTİSİ:
         * Frontend kontrolü atlatılsa bile boş teklif veya yalnızca
         * boş satırlardan oluşan teklif DB'ye yazılamaz.
         *
         * description boş/blank olan satırlar gerçek teklif kalemi
         * kabul edilmez ve offer_items tablosuna hiç gönderilmez.
         */
        List<MaterialItemDto> validItems = estimate.items();
        MaterialHeaderDto header = estimate.header();

        CadProject source = null;

        if (request.sourceProjectId() != null) {

            source = projects
                    .findByIdAndCompany_IdAndDeletedFalse(
                            request.sourceProjectId(),
                            principal.companyId())
                    .orElseThrow(
                            () -> new ResourceNotFoundException(
                                    "Kaynak CAD projesi bulunamadı."));
        }

        /*
         * Teklif başlık bilgilerini aynı entity üzerinde güncelle.
         */
        offer.update(
                header.subject(),
                header.related(),
                header.address(),
                header.date(),
                header.sectionTitle(),
                header.note(),
                header.vatRate(),
                source,
                synchronizedRevision);

        /*
         * Güncel malzeme listesini oluştur.
         */
        List<OfferItem> items = new ArrayList<>();

        int order = 1;

        for (MaterialItemDto item : validItems) {

            items.add(
                    new OfferItem(
                            offer,
                            item,
                            order++));
        }

        /*
         * Aynı teklif üzerindeki item listesi yenilenir.
         */
        offer.replaceItems(
                items);

        /*
         * Sponsorlar da aynı teklif üzerinde güncellenir.
         */
        offer.replaceSponsors(
                resolveSponsors(
                        request.sponsorIds(),
                        principal.companyId()));
    }

    

    private Long synchronizeSource(UUID sourceProjectId, MaterialEstimateDto estimate, String ip) {
        if (sourceProjectId == null)
            return null;

        return projectService.synchronizeMaterialEstimate(sourceProjectId, estimate, ip);
    }

    private static MaterialEstimateDto cleanEstimate(OfferRequest request) {
        List<MaterialItemDto> validItems = requireValidItems(request);
        List<MaterialItemDto> normalizedItems = new ArrayList<>(validItems.size());

        int order = 1;
        for (MaterialItemDto item : validItems) {
            normalizedItems.add(new MaterialItemDto(
                    item.id(),
                    order++,
                    item.selected(),
                    item.description(),
                    item.unit(),
                    item.quantity(),
                    item.brand(),
                    item.materialUnitPrice(),
                    item.laborUnitPrice()));
        }

        return new MaterialEstimateDto(request.materialEstimate().header(), List.copyOf(normalizedItems));
    }

    /**
     * Request içindeki gerçek malzeme satırlarını döndürür.
     *
     * Kurallar:
     * - null item atılır
     * - description null/boş/yalnızca boşluk ise satır atılır
     * - en az 1 geçerli satır yoksa teklif kaydedilmez
     *
     * Bu kontrol CREATE ve UPDATE için ortaktır. Böylece mevcut bir
     * teklif de yanlışlıkla 0 satıra düşürülemez.
     */
    private static List<MaterialItemDto> requireValidItems(OfferRequest request) {
        if (request == null
                || request.materialEstimate() == null
                || request.materialEstimate().items() == null) {

            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Teklif malzeme listesi zorunludur.");
        }

        List<MaterialItemDto> validItems = request
                .materialEstimate()
                .items()
                .stream()
                .filter(item -> item != null)
                .filter(item -> item.description() != null)
                .filter(item -> !item.description().isBlank())
                .toList();

        if (validItems.isEmpty()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Boş teklif kaydedilemez. En az bir malzeme satırı ekleyin.");
        }

        if (validItems.stream().map(MaterialItemDto::id).distinct().count() != validItems.size()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Aynı malzeme kimliği bir teklifte tekrar edemez.");
        }

        return validItems;
    }

    /*
     * =========================================================
     * SPONSORS
     * =========================================================
     */

    private List<CompanySponsor> resolveSponsors(
            List<UUID> ids,
            UUID companyId) {

        if (ids == null
                || ids.isEmpty()) {

            return List.of();
        }

        Map<UUID, CompanySponsor> found = sponsors
                .findAllByIdInAndCompany_IdAndActiveTrue(
                        ids,
                        companyId)
                .stream()
                .collect(
                        Collectors.toMap(
                                CompanySponsor::getId,
                                Function.identity()));

        if (found.size() != new HashSet<>(ids)
                .size()) {

            throw new IllegalArgumentException(
                    "Sponsor seçimlerinden biri bu şirkete ait değil.");
        }

        return ids
                .stream()
                .distinct()
                .map(found::get)
                .toList();
    }

    /*
     * =========================================================
     * REQUIRE OFFER
     * =========================================================
     */

    private Offer requireOffer(
            UUID id,
            CurrentUser principal) {

        return offers
                .findWithDetailsByIdAndCompany_Id(
                        id,
                        principal.companyId())
                .orElseThrow(
                        () -> new ResourceNotFoundException(
                                "Teklif bulunamadı."));
    }

    /*
     * =========================================================
     * RESPONSE
     * =========================================================
     */

    private OfferResponse response(
            Offer offer) {

        List<MaterialItemDto> items = offer
                .getItems()
                .stream()
                .map(
                        item -> new MaterialItemDto(
                                item.getClientId(),
                                item.getItemOrder(),
                                item.isSelected(),
                                item.getDescription(),
                                item.getUnit(),
                                item.getQuantity(),
                                item.getBrand(),
                                item.getMaterialUnitPrice(),
                                item.getLaborUnitPrice()))
                .toList();

        return new OfferResponse(
                offer.getId(),
                offer.getOfferNumber(),

                new MaterialEstimateDto(
                        header(offer),
                        items),

                offer
                        .getSponsors()
                        .stream()
                        .map(
                                SponsorView::from)
                        .toList(),

                offer.getSourceProject() == null
                        ? null
                        : offer
                                .getSourceProject()
                                .getId(),

                offer.getSourceRevisionNumber(),
                offer.getCreatedAt(),
                offer.getUpdatedAt());
    }

    private static MaterialHeaderDto header(
            Offer offer) {

        return new MaterialHeaderDto(
                offer.getSubject(),
                offer.getRelated(),
                offer.getAddress(),
                offer.getOfferDate(),
                offer.getSectionTitle(),
                offer.getNote(),
                offer.getVatRate());
    }

    /*
     * =========================================================
     * OFFER NUMBER
     * =========================================================
     */

    private static String nextNumber() {
        return "TKL-"
                + Year
                        .now(
                                ZoneOffset.UTC)
                        .getValue()
                + "-"
                + UUID
                        .randomUUID()
                        .toString()
                        .substring(
                                0,
                                8)
                        .toUpperCase(
                                Locale.ROOT);
    }

}
