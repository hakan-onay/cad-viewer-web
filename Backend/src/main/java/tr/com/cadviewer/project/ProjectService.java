package tr.com.cadviewer.project;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.springframework.data.domain.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.core.*;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import tr.com.cadviewer.audit.AuditService;
import tr.com.cadviewer.auth.service.TokenHashService;
import tr.com.cadviewer.common.exception.*;
import tr.com.cadviewer.company.*;
import tr.com.cadviewer.project.dto.*;
import tr.com.cadviewer.security.*;
import tr.com.cadviewer.storage.*;
import tr.com.cadviewer.user.*;

@Service
public class ProjectService {
    private static final int MAX_REVISIONS_PER_PROJECT = 20;
    private static final long MAX_TOTAL_MEASUREMENT_POINTS = 50_000;
    private static final TypeReference<Map<String, Boolean>> LAYERS = new TypeReference<>() {
    };
    private static final TypeReference<List<CadPointDto>> POINTS = new TypeReference<>() {
    };
    private final CadProjectRepository projects;
    private final CadProjectRevisionRepository revisions;
    private final SavedMeasurementRepository measurements;
    private final MaterialEstimateRepository estimates;
    private final MaterialItemRepository items;
    private final CompanyRepository companies;
    private final UserAccountRepository users;
    private final CadFileStorage files;
    private final CurrentUserService current;
    private final ObjectMapper json;
    private final TokenHashService hashes;
    private final AuditService audit;

    public ProjectService(CadProjectRepository p, CadProjectRevisionRepository r, SavedMeasurementRepository m,
            MaterialEstimateRepository e, MaterialItemRepository i, CompanyRepository c, UserAccountRepository u,
            CadFileStorage f, CurrentUserService current, ObjectMapper j, TokenHashService h, AuditService a) {
        projects = p;
        revisions = r;
        measurements = m;
        estimates = e;
        items = i;
        companies = c;
        users = u;
        files = f;
        this.current = current;
        json = j;
        hashes = h;
        audit = a;
    }

    @Transactional
    public ProjectOpenResponse create(String name, MultipartFile file, ProjectStateRequest state, String ip) {
        validateStateComplexity(state);
        CurrentUser principal = current.require();
        Company company = companies.findById(principal.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Şirket bulunamadı."));
        UserAccount owner = users.findWithCompanyById(principal.userId())
                .filter(u -> u.getCompany().getId().equals(principal.companyId()))
                .orElseThrow(() -> new ResourceNotFoundException("Kullanıcı bulunamadı."));
        /*
         * FTP dosya deposu aynı şirket + aynı SHA-256 için yeni fiziksel CAD
         * nesnesi bırakmaz; var olan CadFileBlob metadata satırını döndürür.
         *
         * Önceki davranışta blob tekilleşse bile burada HER yüklemede yeni
         * CadProject + revision + measurement/material kayıtları oluşturuluyordu.
         * Bu yüzden arayüzde tek proje görünse bile DB gereksiz büyüyebiliyordu.
         */
        CadFileBlob blob = files.store(company, file);

        Optional<CadProject> existingProject = projects
                .findFirstByCompany_IdAndFileBlob_IdAndDeletedFalseOrderByLastOpenedAtDesc(
                        principal.companyId(), blob.getId());

        if (existingProject.isPresent()) {
            CadProject existing = existingProject.get();

            /*
             * Aynı dosya yeniden yüklendi: yeni proje/revizyon oluşturma.
             * Kullanıcının en son kaydettiği görünüm, ölçümler ve malzeme listesi
             * aynen korunarak mevcut proje açılır.
             */
            existing.opened();
            projects.save(existing);

            CadProjectRevision revision = requireRevision(existing);

            audit.record(principal.companyId(), principal.userId(), "PROJECT_REOPENED_DUPLICATE_UPLOAD", true, ip,
                    "projectId=" + existing.getId() + ";blobId=" + blob.getId());

            return new ProjectOpenResponse(ProjectSummaryResponse.from(existing), state(revision));
        }

        CadProject project = projects
                .save(new CadProject(company, owner, blob, projectName(name, blob.getOriginalFilename())));
        CadProjectRevision revision = persist(project, owner, 1, state, stateChecksum(state));
        project.current(revision);
        project.opened();
        projects.save(project);
        audit.record(principal.companyId(), principal.userId(), "PROJECT_CREATED", true, ip,
                "projectId=" + project.getId());
        return new ProjectOpenResponse(ProjectSummaryResponse.from(project), state(revision));
    }

    @Transactional
    public ProjectSaveResponse save(UUID id, ProjectStateRequest state, String ip) {
        validateStateComplexity(state);
        CurrentUser principal = current.require();
        CadProject project = locked(id, principal);
        long number = project.getCurrentRevision() == null ? 0 : project.getCurrentRevision().getRevisionNumber();
        if (state.expectedRevisionNumber() == null || state.expectedRevisionNumber() != number)
            throw new ConflictException("Proje başka bir oturumda güncellendi. Güncel sürümü açın.");
        String checksum = stateChecksum(state);
        CadProjectRevision currentRevision = project.getCurrentRevision();
        if (currentRevision != null && checksum.equals(currentRevision.getChecksum())) {
            project.opened();
            projects.save(project);
            return new ProjectSaveResponse(id, number, currentRevision.getCreatedAt());
        }
        UserAccount user = users.findWithCompanyById(principal.userId())
                .orElseThrow(() -> new ResourceNotFoundException("Kullanıcı bulunamadı."));
        CadProjectRevision revision = persist(project, user, number + 1, state, checksum);
        project.current(revision);
        project.opened();
        projects.saveAndFlush(project);
        pruneRevisionHistory(project.getId(), number + 1);
        audit.record(principal.companyId(), principal.userId(), "PROJECT_SAVED", true, ip,
                "projectId=" + id + ";revision=" + (number + 1));
        return new ProjectSaveResponse(id, number + 1, revision.getCreatedAt());
    }


    /**
     * Tekliflerim ile CAD ekranındaki malzeme listesini tek mantıksal kayıt gibi
     * tutar. Gelen malzeme listesi mevcut CAD revision ile aynıysa yeni revision
     * üretmez. Gerçek bir fark varsa CAD görünüm/katman/ölçüm state'ini aynen
     * kopyalayıp yalnızca malzeme listesini güncellediğimiz yeni revision oluşturur.
     *
     * @return teklif kaydına yazılması gereken güncel CAD revision numarası
     */
    @Transactional
    public long synchronizeMaterialEstimate(UUID projectId, MaterialEstimateDto incoming, String ip) {
        if (incoming == null || incoming.header() == null)
            throw new IllegalArgumentException("Senkronize edilecek malzeme listesi boş olamaz.");

        CurrentUser principal = current.require();
        CadProject project = locked(projectId, principal);
        return synchronizeMaterialEstimate(project, incoming, ip, principal);
    }

    private long synchronizeMaterialEstimate(CadProject project, MaterialEstimateDto incoming, String ip,
            CurrentUser principal) {
        CadProjectRevision currentRevision = requireRevision(project);

        // CAD ekranı önce normal project save yaptıysa malzeme zaten aynıdır.
        // Bu durumda teklif kaydı ikinci bir gereksiz revision oluşturmaz.
        if (materialEquals(currentRevision, incoming))
            return currentRevision.getRevisionNumber();

        UserAccount user = users.findWithCompanyById(principal.userId())
                .filter(u -> u.getCompany().getId().equals(principal.companyId()))
                .orElseThrow(() -> new ResourceNotFoundException("Kullanıcı bulunamadı."));

        long nextRevisionNumber = currentRevision.getRevisionNumber() + 1;

        String checksumSeed = currentRevision.getChecksum()
                + "|offer-material-sync|"
                + write(incoming);

        CadProjectRevision revision = revisions.saveAndFlush(
                new CadProjectRevision(
                        project,
                        user,
                        nextRevisionNumber,
                        currentRevision.getSchemaVersion(),
                        currentRevision.getZoom(),
                        currentRevision.getPanX(),
                        currentRevision.getPanY(),
                        currentRevision.getActiveTool(),
                        currentRevision.getLayerVisibilityJson(),
                        currentRevision.getMaterialPanelWidth(),
                        currentRevision.isLayersCollapsed(),
                        hashes.sha256(checksumSeed)));

        // Teklif ekranı yalnızca malzemeyi değiştirir. Ölçümler kaybolmasın diye
        // mevcut revision'daki ölçümleri yeni revision'a birebir taşıyoruz.
        List<SavedMeasurement> previousMeasurements = measurements
                .findAllByRevision_IdOrderByMeasuredAtAsc(currentRevision.getId());

        measurements.saveAll(previousMeasurements.stream()
                .map(m -> new SavedMeasurement(
                        revision,
                        m.getClientId(),
                        m.getKind(),
                        norm(m.getName()),
                        norm(m.getValue()),
                        nullable(m.getSecondaryValue()),
                        m.getPoints(),
                        m.getMeasuredAt()))
                .toList());

        persistMaterial(revision, incoming);

        project.current(revision);
        project.opened();
        projects.saveAndFlush(project);
        pruneRevisionHistory(project.getId(), nextRevisionNumber);

        audit.record(
                principal.companyId(),
                principal.userId(),
                "PROJECT_MATERIAL_SYNCED_FROM_OFFER",
                true,
                ip,
                "projectId=" + project.getId() + ";revision=" + nextRevisionNumber);

        return nextRevisionNumber;
    }

    /**
     * CAD kaynaklı teklif Tekliflerim'den silindiğinde projenin current
     * revision'ında eski malzeme satırları kalmasın. Görünüm/katman/ölçümler
     * synchronizeMaterialEstimate() tarafından korunur; yalnızca material state
     * boş bir şablona çevrilir.
     */
    @Transactional
    public long clearMaterialEstimate(UUID projectId, String ip) {
        return clearMaterialEstimateIfPresent(projectId, ip)
                .orElseThrow(() -> new ResourceNotFoundException("CAD projesi bulunamadı."));
    }

    /**
     * Teklif silme sırasında kaynak proje daha önce silinmiş olabilir. Bu varyant,
     * tenant/deleted filtresini aynı write lock sorgusunda uygular ve böyle bir
     * durumda teklif transaction'ını gereksiz yere bozmaz.
     */
    @Transactional
    public OptionalLong clearMaterialEstimateIfPresent(UUID projectId, String ip) {
        CurrentUser principal = current.require();
        Optional<CadProject> project = projects.findForUpdate(projectId, principal.companyId());

        if (project.isEmpty())
            return OptionalLong.empty();

        MaterialHeaderDto emptyHeader = new MaterialHeaderDto(
                "",
                "",
                "",
                LocalDate.now(),
                "",
                "",
                BigDecimal.valueOf(20));

        MaterialEstimateDto emptyEstimate = new MaterialEstimateDto(
                emptyHeader,
                List.of());

        long revisionNumber = synchronizeMaterialEstimate(
                project.get(),
                emptyEstimate,
                ip,
                principal);

        audit.record(
                principal.companyId(),
                principal.userId(),
                "PROJECT_MATERIAL_CLEARED_FROM_OFFER_DELETE",
                true,
                ip,
                "projectId=" + projectId + ";revision=" + revisionNumber);

        return OptionalLong.of(revisionNumber);
    }

    @Transactional
    public ProjectOpenResponse open(UUID id) {
        CurrentUser u = current.require();
        CadProject p = projects.findByIdAndCompany_IdAndDeletedFalse(id, u.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("CAD projesi bulunamadı."));
        p.opened();
        projects.save(p);
        return new ProjectOpenResponse(ProjectSummaryResponse.from(p), state(requireRevision(p)));
    }

    @Transactional
    public ProjectOpenResponse last() {
        CurrentUser u = current.require();
        CadProject p = projects
                .findFirstByCompany_IdAndDeletedFalseOrderByLastOpenedAtDesc(u.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("Kaydedilmiş CAD projesi yok."));
        p.opened();
        projects.save(p);
        return new ProjectOpenResponse(ProjectSummaryResponse.from(p), state(requireRevision(p)));
    }

    @Transactional(readOnly = true)
    public PageResponse<ProjectSummaryResponse> list(Pageable page) {
        CurrentUser u = current.require();
        return PageResponse.from(projects.findAllByCompany_IdAndDeletedFalse(u.companyId(), page)
                .map(ProjectSummaryResponse::from));
    }

    @Transactional(readOnly = true)
    public FileDescriptor file(UUID id) {
        CurrentUser u = current.require();
        CadProject p = projects.findByIdAndCompany_IdAndDeletedFalse(id, u.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("CAD projesi bulunamadı."));
        CadFileBlob b = p.getFileBlob();
        return new FileDescriptor(b.getId(), b.getOriginalFilename(), b.getContentType(), b.getFileSize(),
                b.getSha256());
    }

    @Transactional(readOnly = true)
    public ProjectOpenResponse sharedResponse(CadProject p) {
        return new ProjectOpenResponse(ProjectSummaryResponse.from(p), state(requireRevision(p)));
    }

    @Transactional(readOnly = true)
    public FileDescriptor sharedFile(CadProject p) {
        CadFileBlob b = p.getFileBlob();
        return new FileDescriptor(b.getId(), b.getOriginalFilename(), b.getContentType(), b.getFileSize(),
                b.getSha256());
    }

    @Transactional
    public void delete(UUID id, String ip) {
        CurrentUser u = current.require();
        CadProject p = locked(id, u);
        p.delete();
        projects.save(p);
        audit.record(u.companyId(), u.userId(), "PROJECT_DELETED", true, ip, "projectId=" + id);
    }

    /**
     * Şirket kapsamlı kilit. Sahiplik kontrolü kaldırıldı: aynı şirketteki her
     * kullanıcı projeyi kaydedebilir ve silebilir.
     */
    private CadProject locked(UUID id, CurrentUser u) {
        return projects.findForUpdate(id, u.companyId())
                .orElseThrow(() -> new ResourceNotFoundException("CAD projesi bulunamadı."));
    }

    private CadProjectRevision persist(CadProject project, UserAccount user, long number, ProjectStateRequest state,
            String checksum) {
        CadProjectRevision revision = revisions
                .saveAndFlush(new CadProjectRevision(project, user, number, state.schemaVersion(), state.zoom(),
                        state.panX(), state.panY(), state.activeTool(), write(state.layerVisibility()),
                        state.materialPanelWidth(), state.layersCollapsed(), checksum));
        measurements.saveAll(state.measurements().stream()
                .map(m -> new SavedMeasurement(revision, m.id(), MeasurementKind.valueOf(m.kind().toUpperCase()),
                        norm(m.name()), norm(m.value()), nullable(m.secondaryValue()),
                        write(m.points() == null ? List.of() : m.points()), Instant.ofEpochMilli(m.createdAt())))
                .toList());
        persistMaterial(revision, state.materialEstimate());
        return revision;
    }

    private String stateChecksum(ProjectStateRequest state) {
        return hashes.sha256(write(new PersistedProjectState(
                state.schemaVersion(), state.zoom(), state.panX(), state.panY(), state.activeTool(),
                new TreeMap<>(state.layerVisibility()), state.measurements(), state.materialEstimate(),
                state.materialPanelWidth(), state.layersCollapsed())));
    }

    private void pruneRevisionHistory(UUID projectId, long currentRevisionNumber) {
        long minimum = currentRevisionNumber - MAX_REVISIONS_PER_PROJECT + 1;
        if (minimum > 1) revisions.deleteOlderThan(projectId, minimum);
    }

    private void persistMaterial(CadProjectRevision revision, MaterialEstimateDto material) {
        if (material == null || material.header() == null)
            throw new IllegalArgumentException("Malzeme listesi boş olamaz.");

        MaterialHeaderDto h = material.header();
        MaterialEstimate estimate = estimates.save(new MaterialEstimate(
                revision,
                norm(h.subject()),
                norm(h.related()),
                norm(h.address()),
                h.date() == null ? LocalDate.now() : h.date(),
                norm(h.sectionTitle()),
                norm(h.note()),
                decimal(h.vatRate())));

        List<MaterialItemDto> materialItems = material.items() == null ? List.of() : material.items();

        items.saveAll(materialItems.stream()
                .map(i -> new MaterialItem(
                        estimate,
                        i.id(),
                        i.order(),
                        i.selected(),
                        norm(i.description()),
                        norm(i.unit()),
                        decimal(i.quantity()),
                        norm(i.brand()),
                        decimal(i.materialUnitPrice()),
                        decimal(i.laborUnitPrice())))
                .toList());
    }

    private static void validateStateComplexity(ProjectStateRequest state) {
        if (state == null || state.layerVisibility() == null || state.measurements() == null
                || state.materialEstimate() == null || state.materialEstimate().items() == null) {
            throw new IllegalArgumentException("Proje durumu eksik.");
        }
        if (state.layerVisibility().size() > 20_000 || state.measurements().size() > 2_000
                || state.materialEstimate().items().size() > 2_000) {
            throw new IllegalArgumentException("Proje durumu izin verilen kayıt sayısını aşıyor.");
        }

        long pointCount = 0;
        Set<String> measurementIds = new HashSet<>();
        for (MeasurementDto measurement : state.measurements()) {
            if (measurement == null || measurement.id() == null || !measurementIds.add(measurement.id())) {
                throw new IllegalArgumentException("Ölçüm kayıtları boş veya tekrarlı kimlik içeremez.");
            }
            int measurementPointCount = measurement.points() == null ? 0 : measurement.points().size();
            if (measurementPointCount > 5_000) {
                throw new IllegalArgumentException("Bir ölçüm en fazla 5.000 nokta içerebilir.");
            }
            pointCount += measurementPointCount;
        }
        if (pointCount > MAX_TOTAL_MEASUREMENT_POINTS) {
            throw new IllegalArgumentException("Bir revision en fazla 50.000 ölçüm noktası içerebilir.");
        }

        Set<String> materialIds = new HashSet<>();
        for (MaterialItemDto item : state.materialEstimate().items()) {
            if (item == null || item.id() == null || !materialIds.add(item.id())) {
                throw new IllegalArgumentException("Malzeme kayıtları boş veya tekrarlı kimlik içeremez.");
            }
        }
    }

    /**
     * Karşılaştırmada boş açıklamalı UI placeholder satırlarını dikkate almıyoruz.
     * CAD ekranı bu satırları project revision içinde tutabilir; teklif tarafı ise
     * bilinçli olarak DB'ye göndermeden filtreliyor.
     */
    private boolean materialEquals(CadProjectRevision revision, MaterialEstimateDto incoming) {
        MaterialEstimate currentEstimate = estimates.findByRevision_Id(revision.getId())
                .orElseThrow(() -> new ResourceNotFoundException("Malzeme listesi bulunamadı."));

        MaterialHeaderDto h = incoming.header();
        LocalDate incomingDate = h.date() == null ? LocalDate.now() : h.date();

        if (!sameText(currentEstimate.getSubject(), h.subject())
                || !sameText(currentEstimate.getRelated(), h.related())
                || !sameText(currentEstimate.getAddress(), h.address())
                || !Objects.equals(currentEstimate.getEstimateDate(), incomingDate)
                || !sameText(currentEstimate.getSectionTitle(), h.sectionTitle())
                || !sameText(currentEstimate.getNote(), h.note())
                || !sameDecimal(currentEstimate.getVatRate(), h.vatRate()))
            return false;

        List<MaterialItem> currentItems = items
                .findAllByEstimate_IdOrderByItemOrderAsc(currentEstimate.getId())
                .stream()
                .filter(i -> !norm(i.getDescription()).isBlank())
                .toList();

        List<MaterialItemDto> incomingItems = (incoming.items() == null ? List.<MaterialItemDto>of() : incoming.items())
                .stream()
                .filter(i -> !norm(i.description()).isBlank())
                .toList();

        if (currentItems.size() != incomingItems.size())
            return false;

        for (int index = 0; index < currentItems.size(); index++) {
            MaterialItem currentItem = currentItems.get(index);
            MaterialItemDto incomingItem = incomingItems.get(index);

            // item_order değerini ayrıca kıyaslamıyoruz: CAD state boş placeholder
            // satırlarını saklayabilir, teklif state'i bunları filtrelediği için sıra
            // numarası 1,3 -> 1,2 gibi normalize olabilir. Dizi sırası + clientId
            // gerçek yeniden sıralamayı zaten yakalar.
            if (!Objects.equals(currentItem.getClientId(), incomingItem.id())
                    || currentItem.isSelected() != incomingItem.selected()
                    || !sameText(currentItem.getDescription(), incomingItem.description())
                    || !sameText(currentItem.getUnit(), incomingItem.unit())
                    || !sameDecimal(currentItem.getQuantity(), incomingItem.quantity())
                    || !sameText(currentItem.getBrand(), incomingItem.brand())
                    || !sameDecimal(currentItem.getMaterialUnitPrice(), incomingItem.materialUnitPrice())
                    || !sameDecimal(currentItem.getLaborUnitPrice(), incomingItem.laborUnitPrice()))
                return false;
        }

        return true;
    }

    private static boolean sameText(String left, String right) {
        return norm(left).equals(norm(right));
    }

    private static boolean sameDecimal(BigDecimal left, BigDecimal right) {
        return decimal(left).compareTo(decimal(right)) == 0;
    }

    private ProjectStateResponse state(CadProjectRevision r) {
        Map<String, Boolean> layers = read(r.getLayerVisibilityJson(), LAYERS);
        List<MeasurementDto> ms = measurements.findAllByRevision_IdOrderByMeasuredAtAsc(r.getId()).stream()
                .map(m -> new MeasurementDto(m.getClientId(), m.getKind().name().toLowerCase(), m.getName(),
                        m.getValue(), m.getSecondaryValue(), read(m.getPoints(), POINTS),
                        m.getMeasuredAt().toEpochMilli()))
                .toList();
        MaterialEstimate e = estimates.findByRevision_Id(r.getId())
                .orElseThrow(() -> new ResourceNotFoundException("Malzeme listesi bulunamadı."));
        MaterialHeaderDto h = new MaterialHeaderDto(e.getSubject(), e.getRelated(), e.getAddress(), e.getEstimateDate(),
                e.getSectionTitle(), e.getNote(), e.getVatRate());
        List<MaterialItemDto> material = items.findAllByEstimate_IdOrderByItemOrderAsc(e.getId()).stream()
                .map(i -> new MaterialItemDto(i.getClientId(), i.getItemOrder(), i.isSelected(), i.getDescription(),
                        i.getUnit(), i.getQuantity(), i.getBrand(), i.getMaterialUnitPrice(), i.getLaborUnitPrice()))
                .toList();
        return new ProjectStateResponse(r.getRevisionNumber(), r.getSchemaVersion(), r.getZoom(), r.getPanX(),
                r.getPanY(), r.getActiveTool(), layers, ms, new MaterialEstimateDto(h, material),
                r.getMaterialPanelWidth(), r.isLayersCollapsed());
    }

    private CadProjectRevision requireRevision(CadProject p) {
        if (p.getCurrentRevision() == null)
            throw new ResourceNotFoundException("Proje görünümü bulunamadı.");
        return p.getCurrentRevision();
    }

    private String write(Object o) {
        try {
            return json.writeValueAsString(o);
        } catch (JacksonException e) {
            throw new IllegalStateException("Proje durumu yazılamadı.", e);
        }
    }

    private <T> T read(String s, TypeReference<T> t) {
        try {
            return json.readValue(s, t);
        } catch (JacksonException e) {
            throw new IllegalStateException("Proje durumu okunamadı.", e);
        }
    }

    private static String projectName(String requested, String filename) {
        String n = requested == null ? "" : requested.trim();
        if (n.isBlank()) {
            int dot = filename.lastIndexOf('.');
            n = dot > 0 ? filename.substring(0, dot) : filename;
        }
        return n.length() > 180 ? n.substring(0, 180) : n;
    }

    private static String norm(String s) {
        return s == null ? "" : s.trim();
    }

    private static String nullable(String s) {
        String n = norm(s);
        return n.isBlank() ? null : n;
    }

    private static BigDecimal decimal(BigDecimal n) {
        return n == null ? BigDecimal.ZERO : n;
    }

    public record FileDescriptor(UUID blobId, String filename, String contentType, long size, String sha256) {
    }

    private record PersistedProjectState(
            int schemaVersion,
            double zoom,
            double panX,
            double panY,
            String activeTool,
            Map<String, Boolean> layerVisibility,
            List<MeasurementDto> measurements,
            MaterialEstimateDto materialEstimate,
            int materialPanelWidth,
            boolean layersCollapsed) {
    }
}
