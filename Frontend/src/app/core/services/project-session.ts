import { computed, effect, inject, Injectable, signal } from "@angular/core";
import { HttpErrorResponse } from "@angular/common/http";
import { Router } from "@angular/router";

import type {
  ProjectOpenResponse,
  ProjectState,
  ProjectSummary,
} from "../models/project-state";
import { AuthService } from "./auth";
import { CadFileService } from "./cad-file";
import { CadStateService } from "./cad-state";
import { MaterialEstimateService } from "./material-estimate";
import { MeasurementHistoryService } from "./measurement-history";
import { ProjectApiService } from "./project-api";
import { ProjectCacheService } from "./project-cache";

type PendingAction =
  | "close"
  | "dashboard"
  | "logout"
  | "replace"
  | "open-saved";

type ProjectSaveCompanion = () => Promise<void>;

@Injectable({ providedIn: "root" })
export class ProjectSessionService {
  private static readonly PROJECT_PAGE_SIZE = 100;
  private static readonly MAX_DUPLICATE_LOOKUP_PAGES = 50;
  private static readonly RECENT_PROJECTS_CACHE_TTL_MS = 15_000;

  private readonly api = inject(ProjectApiService);
  private readonly cache = inject(ProjectCacheService);
  private readonly cadFile = inject(CadFileService);
  private readonly cadState = inject(CadStateService);
  private readonly measurementHistory = inject(MeasurementHistoryService);
  private readonly materialEstimate = inject(MaterialEstimateService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  private readonly baselineFingerprint = signal("");
  private readonly hasUnsavedLocalFile = signal(false);
  private readonly pendingAction = signal<PendingAction | null>(null);

  private pendingFile: File | null = null;
  private pendingProjectId: string | null = null;
  private initialized = false;
  private lastRecentProjectsLoadedAt = 0;
  private refreshRecentProjectsTask: Promise<void> | null = null;
  private readonly projectSaveCompanions = new Set<ProjectSaveCompanion>();

  readonly currentProject = signal<ProjectSummary | null>(null);
  readonly recentProjects = signal<ProjectSummary[]>([]);
  readonly isSaving = signal(false);
  readonly isRestoring = signal(false);
  readonly isLoadingProjects = signal(false);
  readonly isProjectLibraryOpen = signal(false);
  readonly errorMessage = signal<string | null>(null);

  readonly closeDialogOpen = computed(() => this.pendingAction() !== null);

  readonly currentFingerprint = computed(() =>
    JSON.stringify(this.captureState(false)),
  );

  readonly isDirty = computed(
    () =>
      this.cadFile.hasOpenFile() &&
      (this.hasUnsavedLocalFile() ||
        this.currentFingerprint() !== this.baselineFingerprint()),
  );

  constructor() {
    effect((onCleanup) => {
      const handler = (event: BeforeUnloadEvent): void => {
        if (!this.isDirty()) return;

        event.preventDefault();
        event.returnValue = "";
      };

      globalThis.addEventListener?.("beforeunload", handler);
      onCleanup(() =>
        globalThis.removeEventListener?.("beforeunload", handler),
      );
    });
  }

  async initializeLastProject(): Promise<void> {
    if (this.initialized) return;

    this.initialized = true;
    this.errorMessage.set(null);

    // Dashboard açıldığında yalnızca liste yenilenir. Kullanıcının çalışma alanı
    // kendiliğinden başka bir projeye geçirilmez.
    await this.refreshRecentProjects();
  }

  async refreshRecentProjects(force = false): Promise<void> {
    const cacheIsFresh =
      this.recentProjects().length > 0 &&
      Date.now() - this.lastRecentProjectsLoadedAt <
        ProjectSessionService.RECENT_PROJECTS_CACHE_TTL_MS;

    if (!force && cacheIsFresh) {
      return;
    }

    // Dashboard constructor'ı ile dosya yükleme aynı anda bu metoda girerse ikinci
    // çağrı yeni bir HTTP isteği başlatmasın; devam eden isteği beklesin.
    if (this.refreshRecentProjectsTask) {
      await this.refreshRecentProjectsTask;
      return;
    }

    this.refreshRecentProjectsTask = this.loadRecentProjects();

    try {
      await this.refreshRecentProjectsTask;
    } finally {
      this.refreshRecentProjectsTask = null;
    }
  }

  toggleProjectLibrary(): void {
    this.isProjectLibraryOpen.update((open) => !open);

    if (this.isProjectLibraryOpen()) {
      void this.refreshRecentProjects();
    }
  }

  openProjectLibrary(): void {
    this.isProjectLibraryOpen.set(true);
    void this.refreshRecentProjects();
  }

  closeProjectLibrary(): void {
    this.isProjectLibraryOpen.set(false);
  }

  /**
   * Viewer içindeki bağlı modüller (örn. MaterialPanel) normal CAD proje kaydına
   * eşlik eden kendi DB kayıtlarını burada kaydedebilir. Böylece üstteki genel
   * "Kaydet" butonu yalnızca CAD revision'ını değil, bağlı teklif kaydını da
   * tek işlem akışı içinde günceller.
   */
  registerProjectSaveCompanion(companion: ProjectSaveCompanion): () => void {
    this.projectSaveCompanions.add(companion);

    return () => {
      this.projectSaveCompanions.delete(companion);
    };
  }

  /**
   * Teklif başka ekrandan silindiğinde backend CAD projesinde boş bir material
   * revision oluşturur. Viewer belleğindeki eski revision numarasını ve material
   * state'ini yeniden sunucudan alır; böylece sonraki Kaydet 409'a düşmez.
   */
  async refreshCurrentProjectMaterialState(): Promise<boolean> {
    const project = this.currentProject();

    if (!project?.id) return false;

    try {
      const response = await this.api.open(project.id);
      const state = response.state;

      this.currentProject.set({
        ...project,
        ...response.project,
        revisionNumber: state.revisionNumber,
      });

      this.materialEstimate.hydratePersistenceSnapshot(
        state.materialEstimate,
        state.materialPanelWidth,
      );

      this.hasUnsavedLocalFile.set(false);
      this.baselineFingerprint.set(this.currentFingerprint());
      this.upsertRecentProject(this.currentProject());

      return true;
    } catch (error: unknown) {
      this.errorMessage.set(
        readProjectError(
          error,
          "Projenin güncel malzeme listesi alınamadı.",
        ),
      );
      return false;
    }
  }

  async openSavedProject(projectId: string): Promise<void> {
    if (this.currentProject()?.id === projectId) {
      /*
       * Aynı proje zaten açık olsa bile yalnızca route değiştirme.
       * Tekliflerim tarafında veya başka bir ekranda project revision güncellenmiş
       * olabilir. Kaydedilmemiş CAD değişikliği yoksa serverdaki son revision/state
       * tekrar açılır ve materialEstimate yeniden hydrate edilir.
       */
      if (this.isDirty()) {
        this.pendingProjectId = projectId;
        this.pendingAction.set("open-saved");
        return;
      }

      await this.restoreSavedProject(projectId);
      return;
    }

    if (this.isDirty()) {
      this.pendingProjectId = projectId;
      this.pendingAction.set("open-saved");
      return;
    }

    await this.restoreSavedProject(projectId);
  }

  async deleteSavedProject(projectId: string): Promise<void> {
    try {
      await this.api.delete(projectId);

      if (this.currentProject()?.id === projectId) {
        this.clearWorkspace();
      }

      /*
       * Silinen kaydı bellekteki listeden çıkar.
       * Başarılı DELETE'in hemen arkasından gereksiz ikinci bir liste GET'i
       * ve DB okuması yapma.
       */
      this.recentProjects.update((projects) =>
        projects.filter((project) => project.id !== projectId),
      );
    } catch (error: unknown) {
      this.errorMessage.set(readProjectError(error, "Proje silinemedi."));
    }
  }

  async openLocalFile(file: File): Promise<void> {
    if (this.isDirty()) {
      this.pendingFile = file;
      this.pendingAction.set("replace");
      return;
    }

    await this.openLocalFileNow(file);
  }

  private async runProjectSaveCompanions(): Promise<void> {
    for (const companion of [...this.projectSaveCompanions]) {
      await companion();
    }
  }

  async save(): Promise<boolean> {
    const file = this.cadFile.selectedFile();

    if (!file || this.isSaving()) return false;

    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      const project = this.currentProject();

      if (!project) {
        const created = await this.api.create(
          file,
          stripExtension(file.name),
          this.captureState(true),
        );

        // Backend aynı SHA-256'a ait kayıtlı bir proje bulduğunda yeni proje
        // oluşturmak yerine o projenin SON KAYITLI state'ini döndürür. Bu yüzden
        // yalnızca project id/revision yazmak yetmez; response state'in tamamını
        // hydrate etmeliyiz. Yeni projede de aynı işlem güvenlidir.
        await this.cache.write(created.project.sha256, file);
        await this.restore(created);
      } else {
        const saved = await this.api.saveRevision(
          project.id,
          this.captureState(true),
        );

        this.currentProject.set({
          ...project,
          revisionNumber: saved.revisionNumber,
          updatedAt: saved.savedAt,
        });
      }

      this.hasUnsavedLocalFile.set(false);
      this.baselineFingerprint.set(this.currentFingerprint());

      /*
       * CAD revision başarılı olduktan sonra MaterialPanel gibi bağlı kayıtları da
       * aynı genel Kaydet akışında güncelle. Companion revision numarasını
       * acceptExternalRevision() ile değiştirebilir; bu nedenle baseline'ı
       * companion'lardan sonra bir kez daha alıyoruz.
       */
      try {
        await this.runProjectSaveCompanions();
      } catch (error: unknown) {
        this.baselineFingerprint.set(this.currentFingerprint());
        this.errorMessage.set(
          readProjectError(
            error,
            "Proje kaydedildi ancak bağlı malzeme/teklif kaydı tamamlanamadı.",
          ),
        );
        return false;
      }

      this.baselineFingerprint.set(this.currentFingerprint());

      /*
       * Kayıt sonucu zaten elimizde. Aynı bilgiyi almak için hemen ardından
       * proje listesi GET'i atıp DB'yi tekrar okumuyoruz; bellekteki listeyi
       * güncelliyoruz. Liste gerçekten gerektiğinde normal TTL mekanizması
       * yine refreshRecentProjects() çalıştırabilir.
       */
      this.upsertRecentProject(this.currentProject());

      return true;
    } catch (error: unknown) {
      this.errorMessage.set(readProjectError(error, "Proje kaydedilemedi."));
      return false;
    } finally {
      this.isSaving.set(false);
    }
  }

  /**
   * Tekliflerim ekranından CAD kaynaklı bir teklif güncellendiğinde backend
   * aynı CAD projesi için yeni revision oluşturabilir. Açık olan proje de tam
   * olarak bu projeyse local revision numarasını sunucunun döndürdüğü değerle
   * eşitleriz. Böylece bir sonraki normal CAD kaydında yanlış 409 conflict
   * oluşmaz.
   */
  acceptExternalRevision(
    projectId: string,
    revisionNumber: number,
    updatedAt?: string | null,
    materialEstimate?: ProjectState["materialEstimate"] | null,
  ): void {
    const project = this.currentProject();

    if (!project || project.id !== projectId) return;

    if (revisionNumber < (project.revisionNumber ?? 0)) return;

    this.currentProject.set({
      ...project,
      revisionNumber,
      updatedAt: updatedAt ?? project.updatedAt,
    });

    /*
     * OfferEditor artık kendi MaterialEstimateService instance'ını kullanır.
     * CAD kaynaklı teklif kaydedildiğinde backendin döndürdüğü materialEstimate'i
     * açık Viewer'ın ROOT MaterialEstimateService'ine de uygula. Böylece kullanıcı
     * Viewer'a döndüğünde eski/boş liste değil güncel teklif satırlarını görür.
     */
    if (materialEstimate) {
      this.materialEstimate.hydratePersistenceSnapshot(
        materialEstimate,
        this.materialEstimate.panelWidth(),
      );
    }

    this.hasUnsavedLocalFile.set(false);
    this.baselineFingerprint.set(this.currentFingerprint());

    /*
     * Güncel proje zaten elimizde; aynı veriyi tekrar DB'den listelemek yerine
     * bellek listesini güncelle.
     */
    this.upsertRecentProject(this.currentProject());
  }

  requestCloseFile(): void {
    if (this.isDirty()) {
      this.pendingAction.set("close");
    } else {
      void this.closeWorkspaceAndOpenDashboard();
    }
  }

  requestDashboard(): void {
    if (this.isDirty()) {
      this.pendingAction.set("dashboard");
    } else {
      void this.closeWorkspaceAndOpenDashboard();
    }
  }

  async requestLogout(): Promise<void> {
    if (this.isDirty()) {
      this.pendingAction.set("logout");
    } else {
      await this.logoutNow();
    }
  }

  async saveAndContinue(): Promise<void> {
    if (await this.save()) {
      await this.performPendingAction();
    }
  }

  async discardAndContinue(): Promise<void> {
    await this.performPendingAction();
  }

  cancelPendingAction(): void {
    this.pendingAction.set(null);
    this.pendingFile = null;
    this.pendingProjectId = null;
  }

  clearError(): void {
    this.errorMessage.set(null);
  }

  captureState(withRevision: boolean): ProjectState {
    const project = this.currentProject();

    return {
      expectedRevisionNumber: withRevision
        ? (project?.revisionNumber ?? null)
        : null,
      schemaVersion: 1,
      zoom: this.cadState.zoom(),
      panX: this.cadState.panX(),
      panY: this.cadState.panY(),
      activeTool: this.cadState.activeTool(),
      layerVisibility: this.cadState.layerVisibilitySnapshot(),
      measurements: this.measurementHistory
        .measurements()
        .map((measurement) => ({
          id: measurement.id,
          kind: measurement.kind,
          name: measurement.name,
          value: measurement.value,
          secondaryValue: measurement.secondaryValue,
          points: measurement.points.map((point) => ({ ...point })),
          createdAt: measurement.createdAt,
        })),
      materialEstimate: this.materialEstimate.createPersistenceSnapshot(),
      materialPanelWidth: this.materialEstimate.panelWidth(),
      layersCollapsed: this.cadState.layersCollapsed(),
    };
  }

  private async loadRecentProjects(): Promise<void> {
    this.isLoadingProjects.set(true);

    try {
      const page = await this.api.list(
        0,
        ProjectSessionService.PROJECT_PAGE_SIZE,
      );

      this.recentProjects.set(page.content);
      this.lastRecentProjectsLoadedAt = Date.now();
    } catch (error: unknown) {
      if (!(error instanceof HttpErrorResponse && error.status === 404)) {
        this.errorMessage.set(
          readProjectError(error, "Son yüklenen projeler alınamadı."),
        );
      }
    } finally {
      this.isLoadingProjects.set(false);
    }
  }

  /**
   * Dashboard'dan veya dosya seçiciden gelen bir DWG/DXF'i açar.
   *
   * 1) Dosyanın SHA-256 özeti hesaplanır.
   * 2) Aynı şirkette aynı SHA-256'a sahip kayıtlı proje varsa API'den son
   *    revision/state alınır ve doğrudan restore edilir.
   * 3) Eşleşme yoksa dosya yeni yerel çalışma olarak açılır.
   */
  private async openLocalFileNow(file: File): Promise<void> {
    if (this.isRestoring()) return;

    this.isRestoring.set(true);
    this.errorMessage.set(null);

    try {
      const hashPromise = sha256File(file);

      // Dashboard açılırken zaten liste isteği başlamış olabilir. Bu metot artık
      // devam eden refresh'i beklediği için yarış durumu oluşmaz.
      await this.refreshRecentProjects();

      const hash = await hashPromise;
      const existing = hash
        ? await this.findSavedProjectByHash(hash)
        : null;

      if (existing) {
        // Cache yazımı ile proje state isteğini seri çalıştırmak yerine paralel
        // başlatıyoruz. Büyük DWG/DXF dosyalarında açılış süresini belirgin azaltır.
        const [response] = await Promise.all([
          this.api.open(existing.id),
          this.cache.write(existing.sha256, file),
        ]);

        await this.restore(response);
        this.closeProjectLibrary();
        this.upsertRecentProject(this.currentProject());

        /*
         * restore cevabı zaten güncel projeyi içeriyor.
         * Sırf liste görünümü için tekrar liste GET'i atma.
         */
        await this.router.navigateByUrl("/viewer");
        return;
      }

      if (await this.loadLocalFile(file)) {
        await this.router.navigateByUrl("/viewer");
      }
    } catch (error: unknown) {
      this.errorMessage.set(
        readProjectError(error, "CAD dosyası açılamadı."),
      );
    } finally {
      this.isRestoring.set(false);
    }
  }

  /**
   * İlk 100 kayıtta bulunamazsa sonraki sayfaları da tarar. Böylece şirketin
   * 100'den fazla projesi olsa bile eski bir proje aynı dosyayla tekrar
   * yüklendiğinde bulunabilir.
   */
  private async findSavedProjectByHash(
    hash: string,
  ): Promise<ProjectSummary | null> {
    const normalizedHash = hash.toLowerCase();

    const fromMemory = this.recentProjects().find(
      (project) => project.sha256?.toLowerCase() === normalizedHash,
    );

    if (fromMemory) return fromMemory;

    if (
      this.recentProjects().length < ProjectSessionService.PROJECT_PAGE_SIZE
    ) {
      return null;
    }

    for (
      let pageIndex = 1;
      pageIndex < ProjectSessionService.MAX_DUPLICATE_LOOKUP_PAGES;
      pageIndex += 1
    ) {
      const page = await this.api.list(
        pageIndex,
        ProjectSessionService.PROJECT_PAGE_SIZE,
      );

      const match = page.content.find(
        (project) => project.sha256?.toLowerCase() === normalizedHash,
      );

      if (match) return match;

      if (page.content.length < ProjectSessionService.PROJECT_PAGE_SIZE) {
        break;
      }
    }

    return null;
  }

  private async restore(response: ProjectOpenResponse): Promise<void> {
    this.cadState.prepareViewRestore();

    try {
      let blob = await this.cache.read(response.project.sha256);

      if (!blob) {
        blob = await this.api.downloadFile(response.project.id);
        await this.cache.write(response.project.sha256, blob);
      }

      const file = new File([blob], response.project.originalFilename, {
        type:
          response.project.format === "dwg"
            ? "image/vnd.dwg"
            : "application/dxf",
      });

      if (!(await this.cadFile.selectFile(file))) {
        throw new Error(
          this.cadFile.errorMessage() ?? "CAD dosyası çözümlenemedi.",
        );
      }

      const state = response.state;

      this.currentProject.set({
        ...response.project,
        revisionNumber: state.revisionNumber,
      });

      this.cadState.setZoom(state.zoom);
      this.cadState.setPan(state.panX, state.panY);
      this.cadState.setActiveTool(state.activeTool);
      this.cadState.restoreLayerVisibility(state.layerVisibility);
      this.cadState.setLayersCollapsed(state.layersCollapsed);

      this.measurementHistory.hydrateMeasurements(state.measurements);
      this.materialEstimate.hydratePersistenceSnapshot(
        state.materialEstimate,
        state.materialPanelWidth,
      );

      this.hasUnsavedLocalFile.set(false);
      this.baselineFingerprint.set(this.currentFingerprint());
    } finally {
      this.cadState.completeViewRestore();
    }
  }

  private async loadLocalFile(file: File): Promise<boolean> {
    this.errorMessage.set(null);

    if (!(await this.cadFile.selectFile(file))) {
      return false;
    }

    this.currentProject.set(null);
    this.measurementHistory.clearMeasurements();
    this.materialEstimate.resetTemplate();
    this.hasUnsavedLocalFile.set(true);
    this.baselineFingerprint.set("");

    return true;
  }

  private async performPendingAction(): Promise<void> {
    const action = this.pendingAction();
    const file = this.pendingFile;
    const projectId = this.pendingProjectId;

    this.pendingAction.set(null);
    this.pendingFile = null;
    this.pendingProjectId = null;

    if (action === "logout") {
      this.clearWorkspace();
      await this.logoutNow();
    } else if (action === "replace" && file) {
      // Eski kod burada yalnızca loadLocalFile() çağırdığı için dashboard'da
      // kalıyor ve duplicate proje state'i hiç restore edilmiyordu.
      this.clearWorkspace();
      await this.openLocalFileNow(file);
    } else if (action === "close" || action === "dashboard") {
      this.clearWorkspace();
      await this.router.navigateByUrl("/dashboard");
    } else if (action === "open-saved" && projectId) {
      this.clearWorkspace();
      await this.restoreSavedProject(projectId);
    }
  }

  private async restoreSavedProject(projectId: string): Promise<void> {
    if (this.isRestoring()) return;

    this.isRestoring.set(true);
    this.errorMessage.set(null);

    try {
      await this.restore(await this.api.open(projectId));
      this.closeProjectLibrary();
      this.upsertRecentProject(this.currentProject());

      /*
       * api.open() güncel proje özetini zaten getirdi.
       * Aynı projeyi tekrar liste endpointinden okumuyoruz.
       */
      await this.router.navigateByUrl("/viewer");
    } catch (error: unknown) {
      this.errorMessage.set(readProjectError(error, "Proje açılamadı."));
    } finally {
      this.isRestoring.set(false);
    }
  }

  /**
   * Elimizde zaten güncel ProjectSummary varken liste endpointine tekrar
   * gitmemek için local recentProjects cache'ini günceller.
   *
   * Liste daha önce hiç yüklenmemişse TTL'i fresh işaretlemiyoruz; böylece
   * Projeler paneli ilk gerçek açılışında tam listeyi API'den alabilir.
   */
  private upsertRecentProject(project: ProjectSummary | null): void {
    if (!project) return;

    const hadLoadedList = this.recentProjects().length > 0;

    this.recentProjects.update((projects) => [
      project,
      ...projects.filter((item) => item.id !== project.id),
    ].slice(0, ProjectSessionService.PROJECT_PAGE_SIZE));

    if (hadLoadedList) {
      this.lastRecentProjectsLoadedAt = Date.now();
    }
  }

  private clearWorkspace(): void {
    this.cadFile.clearFile();
    this.currentProject.set(null);
    this.measurementHistory.clearMeasurements();
    this.materialEstimate.resetTemplate();
    this.hasUnsavedLocalFile.set(false);
    this.baselineFingerprint.set("");
  }

  private async closeWorkspaceAndOpenDashboard(): Promise<void> {
    this.clearWorkspace();
    await this.router.navigateByUrl("/dashboard");
  }

  private async logoutNow(): Promise<void> {
    // Root servis aynı tarayıcı sekmesindeki sonraki kullanıcı için yaşamaya
    // devam eder. Proje belleğini sıfırlayıp ilk açılışı yeniden etkinleştiririz.
    this.clearWorkspace();
    this.recentProjects.set([]);
    this.isProjectLibraryOpen.set(false);
    this.initialized = false;
    this.lastRecentProjectsLoadedAt = 0;
    this.refreshRecentProjectsTask = null;

    await this.auth.logout();
    await this.router.navigateByUrl("/giris");
  }
}

function stripExtension(filename: string): string {
  return filename.replace(/\.(dwg|dxf)$/i, "").slice(0, 200) || "CAD Projesi";
}

async function sha256File(file: File): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;

  if (!subtle) return null;

  try {
    const data = await file.arrayBuffer();
    const digest = await subtle.digest("SHA-256", data);

    return Array.from(new Uint8Array(digest))
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    // Hash hesaplanamazsa normal yerel dosya açılışı devam eder. Backend save
    // aşamasında yine SHA-256 bazlı duplicate koruması uygulayacaktır.
    return null;
  }
}

function readProjectError(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 409) {
      return "Proje başka bir oturumda güncellendi. Yeniden açıp tekrar deneyin.";
    }

    const detail = error.error?.detail;

    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }

    const message = error.error?.message;

    if (typeof message === "string" && message.trim()) {
      return message;
    }
  }

  return error instanceof Error && error.message ? error.message : fallback;
}
