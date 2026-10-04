import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  HostBinding,
  HostListener,
  inject,
  OnDestroy,
  signal,
  viewChild,
} from "@angular/core";
import { DomSanitizer, SafeResourceUrl } from "@angular/platform-browser";

import type {
  MaterialEstimateHeader,
  MaterialEstimateItem,
  MaterialUnit,
} from "../../core/models/material-estimate";
import { CompanyContextService } from "../../core/services/company-context";
import {
  MaterialEstimateService,
  type MaterialNumericField,
} from "../../core/services/material-estimate";
import { MaterialExportService } from "../../core/services/material-export";
import {
  MaterialCatalogService,
  type MaterialSuggestion,
} from "../../core/services/material-catalog";
import { OfferApiService } from "../../core/services/offer-api";
import { SponsorApiService } from "../../core/services/sponsor-api";
import { ProjectSessionService } from "../../core/services/project-session";

type SummaryMode = "ROW" | "COLUMN";

type ToastType = "success" | "error" | "warning" | "info";

interface MaterialPanelToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

type EditableMaterialCell =
  | "description"
  | "unit"
  | "quantity"
  | "brand"
  | "materialUnitPrice"
  | "laborUnitPrice";

@Component({
  selector: "app-material-panel",
  imports: [],
  templateUrl: "./material-panel.html",
  styleUrl: "./material-panel.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MaterialPanel implements OnDestroy {
  readonly estimate = inject(MaterialEstimateService);
  readonly company = inject(CompanyContextService);
  readonly openUnitMenuItemId = signal<string | null>(null);
  readonly activeSuggestionItemId = signal<string | null>(null);
  readonly activeSuggestionIndex = signal(-1);
  readonly catalog = inject(MaterialCatalogService);
  readonly sponsors = inject(SponsorApiService);
  readonly offers = inject(OfferApiService);
  private readonly session = inject(ProjectSessionService);
  private readonly exporter = inject(MaterialExportService);
  private readonly sanitizer = inject(DomSanitizer);

  /*
   * CAD ekranı ve OfferEditor aynı kayıt kuralını kullanır:
   * Kaydet / PDF / Excel önce mevcut teklifi DB'ye yazar.
   * Mevcut teklif varsa POST değil PUT/UPDATE yapılır.
   */
  readonly persistedOfferId = signal<string | null>(null);
  readonly offerNumber = signal<string | null>(null);
  readonly isPdfPreparing = signal(false);
  readonly pdfPreviewReady = signal(false);
  readonly pdfPreviewUrl = signal<SafeResourceUrl | null>(null);
  readonly pdfPreviewFileName = signal("malzeme-listesi.pdf");

  readonly toast = signal<MaterialPanelToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  readonly pdfPreviewDialog =
    viewChild<ElementRef<HTMLDialogElement>>("pdfPreviewDialog");

  private pdfPreviewBlob: Blob | null = null;
  private pdfObjectUrl: string | null = null;

  private resizePointerId: number | null = null;
  private resizeStartX = 0;
  private resizeStartWidth = 0;
  private suggestionTimer: ReturnType<typeof setTimeout> | null = null;
  private linkedOfferProjectId: string | null = null;
  private linkedOfferLoadSequence = 0;
  private unregisterProjectSaveCompanion: (() => void) | null = null;

  readonly tableScroll = viewChild<ElementRef<HTMLDivElement>>("tableScroll");

  private readonly editableCellOrder: readonly EditableMaterialCell[] = [
    "description",
    "unit",
    "quantity",
    "brand",
    "materialUnitPrice",
    "laborUnitPrice",
  ];


  readonly summaryMode = signal<SummaryMode | null>(null);

  readonly summaryRows = computed(() => this.estimate.selectedItems());

  readonly rowSummary = computed(() => {
    const rows = this.summaryRows();

    return {
      count: rows.length,
      material: rows.reduce(
        (sum, item) => sum + this.estimate.materialPrice(item),
        0,
      ),
      labor: rows.reduce(
        (sum, item) => sum + this.estimate.laborPrice(item),
        0,
      ),
      total: rows.reduce(
        (sum, item) => sum + this.estimate.totalPrice(item),
        0,
      ),
    };
  });

  readonly columnSummary = computed(() => {
    const rows = this.summaryRows();
    const quantities = new Map<string, number>();

    let materialUnitPrice = 0;
    let materialPrice = 0;
    let laborUnitPrice = 0;
    let laborPrice = 0;
    let totalPrice = 0;

    for (const item of rows) {
      quantities.set(
        item.unit,
        (quantities.get(item.unit) ?? 0) + item.quantity,
      );

      materialUnitPrice += item.materialUnitPrice;
      materialPrice += this.estimate.materialPrice(item);
      laborUnitPrice += item.laborUnitPrice;
      laborPrice += this.estimate.laborPrice(item);
      totalPrice += this.estimate.totalPrice(item);
    }

    return {
      quantities: [...quantities.entries()]
        .map(([unit, value]) => `${this.formatNumber(value)} ${unit}`)
        .join(" · "),
      materialUnitPrice,
      materialPrice,
      laborUnitPrice,
      laborPrice,
      totalPrice,
    };
  });

  constructor() {
    void this.sponsors.load();
    void this.catalog.loadCompanyMaterials();

    /*
     * Viewer genelindeki proje Kaydet butonu ProjectSession.save() çağırır.
     * MaterialPanel kapalı olsa bile component viewer içinde yaşamaya devam ettiği
     * için bu companion kaydı, proje revision'ından hemen sonra aynı CAD'e bağlı
     * teklifi de kaydeder/günceller.
     */
    this.unregisterProjectSaveCompanion =
      this.session.registerProjectSaveCompanion(
        () => this.saveLinkedOfferAfterProjectSave(),
      );

    /*
     * MaterialPanel yalnızca ekrandaki local signal'i göstermesin. Viewer'a hangi
     * CAD projesi açılırsa o projeye sourceProjectId ile bağlı teklif doğrudan
     * teklif DB'sinden tekrar alınır. Böylece Projeler/Son Yüklenenler'den bir
     * proje seçildiğinde o projenin daha önce kaydedilmiş malzeme tablosu geri
     * gelir ve persistedOfferId de doğru teklif ID'sine bağlanır.
     *
     * Sadece project ID değişimini izliyoruz. Revision değişikliklerini izlememek
     * önemli: kullanıcı Kaydet'e bastığında session.save() revision yükseltir; o
     * sırada eski teklif DB kaydını tekrar çekip kullanıcının yeni satırlarını
     * ezmemeliyiz.
     */
    effect(() => {
      const projectId = this.session.currentProject()?.id ?? null;

      if (projectId === this.linkedOfferProjectId) {
        return;
      }

      this.linkedOfferProjectId = projectId;
      const sequence = ++this.linkedOfferLoadSequence;

      if (!projectId) {
        this.persistedOfferId.set(null);
        this.offerNumber.set(null);
        return;
      }

      queueMicrotask(() => {
        void this.loadSelectedProjectOfferFromDb(projectId, sequence);
      });
    });

    /*
     * Panel içindeki servis hatalarını OfferEditor ile aynı toast sistemine taşır.
     * Aynı anda birden fazla hata varsa kullanıcıya en anlamlı ilk mesaj gösterilir.
     */
    effect(() => {
      const errorMessage =
        this.offers.errorMessage() ||
        this.sponsors.errorMessage() ||
        this.catalog.errorMessage() ||
        this.session.errorMessage();

      if (errorMessage) {
        this.showToast("error", errorMessage);
      }
    });

    /*
     * Export hatası MaterialEstimateService içinde tutulduğu için gösterildikten
     * sonra state'i temizlenir; kullanıcı toast'ı kapattığında aynı hata tekrar açılmaz.
     */
    effect(() => {
      const exportError = this.estimate.exportError();

      if (!exportError) {
        return;
      }

      this.showToast("error", exportError);

      queueMicrotask(() => {
        this.estimate.clearExportError();
      });
    });

    /*
     * Hücre toplamı/seçim uyarıları da panel içinde küçük sarı kutu yerine
     * uygulamanın standart 5 saniyelik warning toast'ını kullanır.
     */
    effect(() => {
      const warningMessage = this.estimate.cellSelectionMessage();

      if (warningMessage) {
        this.showToast("warning", warningMessage, "Hücre seçimi");
      }
    });
  }

  /**
   * Seçili CAD projesine bağlı teklifi DB'den bulur ve detayını MaterialPanel'e
   * hydrate eder. Proje revision state'i zaten ProjectSession tarafından yüklenir;
   * burada teklif tablosu ayrıca sourceProjectId üzerinden doğrulanır.
   */
  private async loadSelectedProjectOfferFromDb(
    projectId: string,
    sequence: number,
  ): Promise<void> {
    try {
      await this.offers.load();

      if (
        sequence !== this.linkedOfferLoadSequence ||
        this.session.currentProject()?.id !== projectId
      ) {
        return;
      }

      // Backend listeyi updatedAt DESC döndürüyor. Aynı projeye ait eski
      // duplicate kayıtlar varsa ilk eşleşme en güncel teklif olur.
      const summary = this.offers
        .offers()
        .find((offer) => offer.sourceProjectId === projectId);

      if (!summary) {
        /*
         * Tekliflerim'den CAD kaynaklı teklif silinmişse eski project revision
         * material state'ini ekranda bırakma. Backend silme sırasında CAD tarafında
         * boş material revision oluşturur; onu yeniden alarak hem revision numarasını
         * hem listeyi eşitleriz.
         */
        this.persistedOfferId.set(null);
        this.offerNumber.set(null);

        const refreshed =
          await this.session.refreshCurrentProjectMaterialState();

        /*
         * Eski backend/veri kalıntısı gibi bir nedenle project state hâlâ dolu
         * geldiyse teklif kaydı olmadığı için UI'da eski listeyi göstermeyiz.
         * Bu fallback sonraki proje Kaydet'te boş state'i de kalıcılaştırır.
         */
        if (!refreshed || this.estimate.hasMaterialContent()) {
          this.estimate.resetTemplate();
        }

        return;
      }

      const detail = await this.offers.get(summary.id);

      if (
        sequence !== this.linkedOfferLoadSequence ||
        this.session.currentProject()?.id !== projectId ||
        detail.sourceProjectId !== projectId
      ) {
        return;
      }

      this.persistedOfferId.set(detail.id);
      this.offerNumber.set(detail.offerNumber ?? null);

      /*
       * Kullanıcının istediği davranış: seçili projenin teklif/malzeme tablosu
       * teklif DB'sindeki kayıtla açılır. Project revision tarafı eski veya boş
       * kalmış olsa bile burada gerçek OfferResponse.materialEstimate kullanılır.
       */
      this.estimate.hydratePersistenceSnapshot(
        detail.materialEstimate,
        this.estimate.panelWidth(),
      );

      /*
       * Teklif backend'i daha yeni/eşit bir CAD revision numarası döndürüyorsa
       * session'ı da eşitle. Daha eski revision ise ProjectSession'ın güncel CAD
       * revision numarasını geriye çekmiyoruz.
       */
      const currentRevision =
        this.session.currentProject()?.revisionNumber ?? 0;

      if (
        detail.sourceRevisionNumber != null &&
        detail.sourceRevisionNumber >= currentRevision
      ) {
        this.session.acceptExternalRevision(
          projectId,
          detail.sourceRevisionNumber,
          detail.updatedAt,
          detail.materialEstimate,
        );
      }
    } catch (error: unknown) {
      // Proje revision state'i zaten hydrate edilmiş olabilir. Teklif GET geçici
      // olarak başarısızsa ekrandaki mevcut veriyi sıfırlamıyoruz.
      console.error(
        `Proje ${projectId} için malzeme listesi DB'den alınamadı:`,
        error,
      );
    }
  }

  @HostBinding("style.--material-panel-width")
  get panelWidthCss(): string {
    return `${this.estimate.panelWidth()}px`;
  }

  @HostBinding("class.pdf-preview-open")
  get pdfPreviewOpen(): boolean {
    return this.pdfPreviewUrl() !== null;
  }

  private readonly currencyFormatter = new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  @HostListener("window:keydown", ["$event"])
  onWindowKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.pdfPreviewDialog()?.nativeElement.open) {
      event.preventDefault();
      this.closePdfPreview();
      return;
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      event.shiftKey &&
      event.key.toLowerCase() === "m"
    ) {
      event.preventDefault();
      this.estimate.togglePanel();
      return;
    }

    if (event.key === "Escape" && this.openUnitMenuItemId() !== null) {
      event.preventDefault();
      this.openUnitMenuItemId.set(null);
      return;
    }

    if (event.key === "Escape" && this.activeSuggestionItemId() !== null) {
      event.preventDefault();
      this.closeSuggestions();
      return;
    }

    if (event.key === "Escape" && this.estimate.isPanelOpen()) {
      this.estimate.closePanel();
    }
  }

  @HostListener("document:pointerdown", ["$event"])
  onDocumentPointerDown(event: PointerEvent): void {
    const target =
      event.target as HTMLElement | null;

    if (
      this.openUnitMenuItemId() !== null &&
      !target?.closest(".unit-select")
    ) {
      this.openUnitMenuItemId.set(null);
    }

    if (
      this.activeSuggestionItemId() !== null &&
      !target?.closest(".material-autocomplete")
    ) {
      this.closeSuggestions();
    }
  }

  @HostListener("document:pointermove", ["$event"])
  onDocumentPointerMove(event: PointerEvent): void {
    if (this.resizePointerId !== event.pointerId) return;

    event.preventDefault();
    this.estimate.setPanelWidth(
      this.resizeStartWidth + this.resizeStartX - event.clientX,
      window.innerWidth,
    );
  }

  @HostListener("document:pointerup", ["$event"])
  @HostListener("document:pointercancel", ["$event"])
  onDocumentPointerUp(event: PointerEvent): void {
    if (this.resizePointerId !== event.pointerId) return;
    this.finishResize();
  }

  startResize(event: PointerEvent): void {
    if (event.button !== 0 || window.matchMedia("(max-width: 900px)").matches)
      return;

    event.preventDefault();
    event.stopPropagation();
    this.resizePointerId = event.pointerId;
    this.resizeStartX = event.clientX;
    this.resizeStartWidth = this.estimate.panelWidth();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    document.body.classList.add("material-panel-resizing");
  }

  resizeWithKeyboard(event: KeyboardEvent): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

    event.preventDefault();
    const direction = event.key === "ArrowLeft" ? 1 : -1;
    const step = event.shiftKey ? 50 : 20;
    this.estimate.setPanelWidth(
      this.estimate.panelWidth() + direction * step,
      window.innerWidth,
    );
  }

  ngOnDestroy(): void {
    this.unregisterProjectSaveCompanion?.();
    this.unregisterProjectSaveCompanion = null;

    if (this.suggestionTimer) {
      clearTimeout(this.suggestionTimer);
      this.suggestionTimer = null;
    }

    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.releasePdfPreview();
    this.catalog.clear();
    this.finishResize();
  }

  updateHeaderText(
    property: Exclude<keyof MaterialEstimateHeader, "vatRate">,
    event: Event,
  ): void {
    this.estimate.updateHeader(property, this.inputValue(event));
  }

  updateVatRate(event: Event): void {
    this.estimate.updateHeader("vatRate", this.inputNumber(event));
  }

  changeVatRate(direction: 1 | -1): void {
    const current = Number(this.estimate.header().vatRate) || 0;
    const next = Math.min(100, Math.max(0, Math.round(current + direction)));
    this.estimate.updateHeader("vatRate", next);
  }

  updateItemText(
    id: string,
    property: "description" | "brand",
    event: Event,
  ): void {
    this.estimate.updateItem(id, property, this.inputValue(event));
  }

  onDescriptionFocus(): void {
    // Boş hücreye sadece odaklanınca öneri açma.
    // Öneriler kullanıcı yazmaya başladıktan sonra görünür.
    this.activeSuggestionItemId.set(null);
    this.activeSuggestionIndex.set(-1);
  }

  updateDescription(id: string, event: Event): void {
    const value = this.inputValue(event);
    this.estimate.updateItem(id, "description", value);
    this.activeSuggestionIndex.set(-1);

    if (this.suggestionTimer) {
      clearTimeout(this.suggestionTimer);
      this.suggestionTimer = null;
    }

    if (!value.trim()) {
      this.closeSuggestions();
      return;
    }

    this.activeSuggestionItemId.set(id);

    this.suggestionTimer = setTimeout(
      () => void this.catalog.search(value),
      90,
    );
  }

  materialSuggestions(item: MaterialEstimateItem): MaterialSuggestion[] {
    const normalized = item.description
      .trim()
      .toLocaleLowerCase("tr-TR");

    // Kullanıcı yazmaya başlamadan öneri üretme.
    if (!normalized) {
      return [];
    }

    const merged = new Map<string, MaterialSuggestion>();

    for (const suggestion of this.catalog.companyMaterials()) {
      const name = suggestion.name.trim().toLocaleLowerCase("tr-TR");
      if (name.includes(normalized)) {
        merged.set(suggestion.id, suggestion);
      }
    }

    for (const suggestion of this.catalog.suggestions()) {
      const name = suggestion.name.trim().toLocaleLowerCase("tr-TR");
      if (name.includes(normalized)) {
        merged.set(suggestion.id, suggestion);
      }
    }

    return [...merged.values()]
      .sort(
        (left, right) =>
          right.usageCount - left.usageCount ||
          left.name.localeCompare(right.name, "tr-TR"),
      )
      .slice(0, 25);
  }

  selectSuggestion(id: string, suggestion: MaterialSuggestion): void {
    this.estimate.updateItem(id, "description", suggestion.name);
    this.estimate.updateItem(id, "unit", suggestion.defaultUnit);

    const selectedItem = this.estimate.items().find((item) => item.id === id);
    if (selectedItem && selectedItem.quantity <= 0) {
      this.estimate.updateItem(id, "quantity", 1);
    }

    this.closeSuggestions();
  }

  onDescriptionKeydown(
    item: MaterialEstimateItem,
    event: KeyboardEvent,
  ): void {
    const suggestions = this.materialSuggestions(item);

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!item.description.trim() || suggestions.length === 0) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const current = this.activeSuggestionIndex();
      const direction = event.key === "ArrowDown" ? 1 : -1;

      let nextIndex: number;

      if (current < 0) {
        nextIndex = direction === 1 ? 0 : suggestions.length - 1;
      } else {
        nextIndex =
          (current + direction + suggestions.length) % suggestions.length;
      }

      this.activeSuggestionIndex.set(nextIndex);
      this.scrollActiveSuggestionIntoView();
      return;
    }

    if (event.key === "Escape") {
      if (this.activeSuggestionItemId() === item.id) {
        event.preventDefault();
        event.stopPropagation();
        this.closeSuggestions();
      }
      return;
    }

    if (event.key !== "Enter") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const description = item.description.trim();

    if (!description) {
      return;
    }

    const selectedIndex = this.activeSuggestionIndex();

    if (selectedIndex >= 0 && selectedIndex < suggestions.length) {
      this.selectSuggestion(item.id, suggestions[selectedIndex]);
    } else {
      const normalized = description.toLocaleLowerCase("tr-TR");
      const exact = suggestions.find(
        (suggestion) =>
          suggestion.name.trim().toLocaleLowerCase("tr-TR") === normalized,
      );

      if (exact) {
        this.selectSuggestion(item.id, exact);
      } else {
        // Öneri seçilmediyse kullanıcının yazdığı özel malzeme adını koru.
        this.closeSuggestions();
      }
    }

    this.moveToNextEditableCell(item.id, "description");
  }

  onUnitKeydown(
    item: MaterialEstimateItem,
    event: KeyboardEvent,
  ): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();

      const units = this.estimate.units;
      const currentIndex = units.indexOf(item.unit);
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex =
        (Math.max(0, currentIndex) + direction + units.length) % units.length;

      this.selectItemUnit(item.id, units[nextIndex]);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      this.openUnitMenuItemId.set(null);
      this.moveToNextEditableCell(item.id, "unit");
    }
  }

  onEditableCellEnter(
    item: MaterialEstimateItem,
    cell: Exclude<EditableMaterialCell, "description" | "unit">,
    event: Event,
  ): void {
    event.preventDefault();
    event.stopPropagation();

    this.moveToNextEditableCell(item.id, cell);
  }

  addRowAndScroll(focusDescription = false): void {
    this.estimate.addItem();

    const newItem = this.estimate.items().at(-1);

    /*
     * Yeni satır Angular tarafından DOM'a eklendikten sonra
     * tabloyu en alta kaydır. Enter ile geldiysek yeni satırın
     * Malzeme Cinsi alanına da otomatik odaklan.
     */
    window.setTimeout(() => {
      const scrollContainer = this.tableScroll()?.nativeElement;

      scrollContainer?.scrollTo({
        top: scrollContainer.scrollHeight,
        behavior: "smooth",
      });

      if (focusDescription && newItem) {
        this.focusDescriptionInput(newItem.id);
      }
    }, 0);
  }

  editRow(itemId: string): void {
    this.closeSuggestions();
    this.openUnitMenuItemId.set(null);
    this.focusDescriptionInput(itemId);
  }

  async addToCatalog(item: MaterialEstimateItem): Promise<void> {
    const saved = await this.catalog.add(item.description, item.unit);

    if (!saved) {
      return;
    }

    this.selectSuggestion(item.id, saved);
    this.showToast(
      "success",
      `“${saved.name}” şirket malzeme listesine eklendi.`,
      "Malzeme eklendi",
    );
  }

  hasExactSuggestion(value: string): boolean {
    const normalized = value.trim().toLocaleLowerCase("tr-TR");
    return [
      ...this.catalog.companyMaterials(),
      ...this.catalog.suggestions(),
    ].some((item) => item.name.trim().toLocaleLowerCase("tr-TR") === normalized);
  }

  closeSuggestions(): void {
    this.activeSuggestionItemId.set(null);
    this.activeSuggestionIndex.set(-1);
    this.catalog.clear();
  }

  toggleUnitMenu(id: string): void {
    this.openUnitMenuItemId.update((openId) => (openId === id ? null : id));
  }

  selectItemUnit(id: string, unit: MaterialUnit): void {
    this.estimate.updateItem(id, "unit", unit);
    this.openUnitMenuItemId.set(null);
  }

  changeQuantity(item: MaterialEstimateItem, direction: 1 | -1): void {
    if (this.estimate.cellSelectionMode()) return;
    this.estimate.stepQuantity(item.id, direction);
  }

  changeUnitPrice(
    item: MaterialEstimateItem,
    property: "materialUnitPrice" | "laborUnitPrice",
    direction: 1 | -1,
  ): void {
    if (this.estimate.cellSelectionMode()) return;

    const current =
      property === "materialUnitPrice"
        ? item.materialUnitPrice
        : item.laborUnitPrice;

    const next = Math.max(
      0,
      Math.round((current + direction * 0.01 + Number.EPSILON) * 100) / 100,
    );

    this.estimate.updateItem(item.id, property, next);
  }

  quantityStep(unit: MaterialUnit): number {
    return this.estimate.quantityStep(unit);
  }

  quantityInputMode(unit: MaterialUnit): "numeric" | "decimal" {
    return this.estimate.isWholeQuantityUnit(unit) ? "numeric" : "decimal";
  }

  updateItemNumber(
    id: string,
    property: "quantity" | "materialUnitPrice" | "laborUnitPrice",
    event: Event,
  ): void {
    this.estimate.updateItem(id, property, this.inputNumber(event));
  }

  async exportPdf(): Promise<void> {
    if (
      this.isPdfPreparing() ||
      this.estimate.isExporting() ||
      this.offers.isSaving()
    ) {
      return;
    }

    this.isPdfPreparing.set(true);
    this.pdfPreviewReady.set(false);
    this.estimate.clearExportError();
    this.estimate.setExporting("pdf");

    try {
      /*
       * PDF de diğer işlemler gibi önce SAVE/UPDATE yapar.
       * Kayıt başarısızsa önizleme açılmaz.
       */
      await this.saveOfferAutomatically();

      this.releasePdfPreview();

      const snapshot = this.createPdfExportSnapshot();
      const blob = await this.exporter.createPdfBlob(snapshot);

      this.pdfPreviewBlob = blob;

      const objectUrl = URL.createObjectURL(blob);
      this.pdfObjectUrl = objectUrl;

      this.pdfPreviewUrl.set(
        this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl),
      );

      this.pdfPreviewFileName.set(this.buildPdfFileName());
      this.pdfPreviewReady.set(true);

      queueMicrotask(() => {
        const dialog = this.pdfPreviewDialog()?.nativeElement;

        if (dialog && !dialog.open) {
          dialog.showModal();
        }
      });

      this.showToast(
        "success",
        "PDF önizlemesi hazırlandı.",
        "PDF hazır",
      );
    } catch (error: unknown) {
      console.error("PDF önizleme oluşturulamadı:", error);

      this.releasePdfPreview();

      this.estimate.setExportError(
        error instanceof Error
          ? error.message
          : "PDF önizlemesi oluşturulamadı.",
      );
    } finally {
      this.isPdfPreparing.set(false);
      this.estimate.setExporting(null);
    }
  }

  savePreviewPdf(): void {
    if (
      !this.pdfPreviewBlob ||
      !this.pdfPreviewReady()
    ) {
      return;
    }

    const downloadUrl =
      URL.createObjectURL(
        this.pdfPreviewBlob,
      );

    const link =
      document.createElement("a");

    link.href = downloadUrl;
    link.download =
      this.pdfPreviewFileName();

    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(
      () => URL.revokeObjectURL(downloadUrl),
      1000,
    );
  }

  closePdfPreview(event?: Event): void {
    event?.preventDefault();

    const dialog =
      this.pdfPreviewDialog()?.nativeElement;

    if (dialog?.open) {
      dialog.close();
      return;
    }

    this.releasePdfPreview();
  }

  onPdfDialogClosed(): void {
    this.releasePdfPreview();
  }

  onPdfDialogClick(event: MouseEvent): void {
    const dialog =
      event.currentTarget as HTMLDialogElement;

    if (event.target !== dialog) {
      return;
    }

    const rect =
      dialog.getBoundingClientRect();

    const outside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;

    if (outside) {
      this.closePdfPreview();
    }
  }

  private releasePdfPreview(): void {
    if (this.pdfObjectUrl) {
      URL.revokeObjectURL(
        this.pdfObjectUrl,
      );

      this.pdfObjectUrl = null;
    }

    this.pdfPreviewUrl.set(null);
    this.pdfPreviewBlob = null;
    this.pdfPreviewReady.set(false);
  }

  private createPdfExportSnapshot() {
    const snapshot = this.exportSnapshot();

    return Object.assign(snapshot, {
      offerNumber: this.offerNumber(),
    });
  }

  private buildPdfFileName(): string {
    const subject =
      this.estimate
        .header()
        .subject
        ?.trim();

    const projectName =
      this.session
        .currentProject()
        ?.name
        ?.trim();

    const base =
      subject ||
      projectName ||
      "malzeme-listesi";

    const safe =
      base
        .replace(
          /[<>:"/\\|?*\u0000-\u001F]/g,
          "-",
        )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 100);

    return `${safe || "malzeme-listesi"}.pdf`;
  }

  async saveChanges(): Promise<void> {
    if (
      this.offers.isSaving() ||
      this.estimate.isExporting() ||
      this.isPdfPreparing()
    ) {
      return;
    }

    this.estimate.clearExportError();

    try {
      const saved = await this.session.save();

      if (!saved) {
        throw new Error(
          this.session.errorMessage() ||
            "Proje ve malzeme listesi kaydedilemedi.",
        );
      }

      this.showToast(
        "success",
        "Proje ve malzeme listesi kaydedildi.",
      );
    } catch (error: unknown) {
      this.estimate.setExportError(
        error instanceof Error
          ? error.message
          : "Teklif kaydedilemedi.",
      );
    }
  }

  async exportExcel(): Promise<void> {
    await this.runExport("excel", async () => {
      await this.saveOfferAutomatically();
      await this.exporter.exportExcel(this.exportSnapshot());
    });
  }

  toggleSummaryMode(mode: SummaryMode): void {
    this.summaryMode.set(this.summaryMode() === mode ? null : mode);
  }

  formatNumber(value: number): string {
    return new Intl.NumberFormat("tr-TR", {
      maximumFractionDigits: 4,
    }).format(Number.isFinite(value) ? value : 0);
  }

  formatCurrency(value: number): string {
    return this.currencyFormatter.format(Number.isFinite(value) ? value : 0);
  }

  trackItem(_index: number, item: MaterialEstimateItem): string {
    return item.id;
  }

  selectNumericCell(
    item: MaterialEstimateItem,
    field: MaterialNumericField,
    event: MouseEvent,
  ): void {
    if (!this.estimate.cellSelectionMode()) return;
    event.preventDefault();
    event.stopPropagation();
    const target =
      event.currentTarget as HTMLElement;

    const input =
      target.querySelector<HTMLInputElement>(
        "input",
      );

    input?.blur();

    this.estimate.selectNumericCell(
      item,
      field,
    );
  }

  formatCellSelection(): string {
    const summary = this.estimate.selectedCellSummary();
    if (summary.kind === "currency") return this.formatCurrency(summary.sum);
    const unit = summary.kind?.startsWith("quantity:")
      ? summary.kind.slice("quantity:".length)
      : "";
    return `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 4 }).format(summary.sum)} ${unit}`.trim();
  }

  /**
   * PDF veya Excel dışa aktarılmadan hemen önce malzeme listesini
   * Teklifler'e otomatik kaydeder.
   *
   * Aynı CAD projesine ait daha önce oluşturulmuş bir teklif varsa
   * yeni teklif oluşturmak yerine mevcut teklifi günceller.
   */
  private async saveOfferAutomatically(): Promise<void> {
    /*
     * MaterialPanel içinde yapılan bir değişiklik ProjectSession fingerprint'ine
     * dahildir. Dirty proje varsa önce normal CAD Kaydet akışını çalıştırıyoruz.
     * Bu akış kayıt companion'ı üzerinden teklifi de zaten kaydeder; ikinci PUT
     * göndermemek için başarılı proje kaydından sonra doğrudan dönüyoruz.
     */
    if (!this.session.currentProject() || this.session.isDirty()) {
      const projectSaved = await this.session.save();

      if (!projectSaved) {
        throw new Error(
          this.session.errorMessage() ||
            "Proje kaydedilemediği için teklif kaydedilemedi.",
        );
      }

      return;
    }

    /*
     * Proje zaten temiz olabilir fakat legacy bir CAD state'inde henüz teklif
     * kaydı oluşmamış olabilir. Bu durumda sadece bağlı teklif kısmını çalıştır.
     */
    await this.saveLinkedOfferAfterProjectSave();
  }

  /**
   * Yalnızca bağlı Offer kaydını yazar. Buradan session.save() ÇAĞRILMAZ;
   * aksi halde genel proje Kaydet companion'ı ile sonsuz döngü oluşur.
   */
  private async saveLinkedOfferAfterProjectSave(): Promise<void> {
    const project = this.session.currentProject();

    if (!project?.id) {
      return;
    }

    const snapshot = this.estimate.createPersistenceSnapshot();
    const cleanItems = snapshot.items.filter(
      (item) => item.description.trim().length > 0,
    );

    /*
     * Hiç gerçek satır yok ve daha önce bu CAD için teklif de oluşturulmamışsa
     * genel proje Kaydet yeni boş bir teklif üretmesin.
     *
     * Mevcut teklif varsa ise bütün satırların silinmesi de gerçek bir değişikliktir;
     * boş items dizisiyle aynı teklif UPDATE edilir.
     */
    if (cleanItems.length === 0 && !this.persistedOfferId()) {
      return;
    }

    /*
     * persistedOfferId varsa doğrudan PUT yapılır. İlk CAD kayıt işleminde
     * persistedOfferId henüz yoksa POST gönderilir; backend sourceProjectId
     * üzerinden aynı CAD projesine ait mevcut teklifi bulup UPSERT yapar.
     *
     * Burada ayrıca offers.load() çağırmıyoruz. Böylece teklif UPDATE başarılı
     * olduktan sonra liste GET'i geçici olarak hata verirse kullanıcıya yanlış
     * "Teklif güncellenemedi" mesajı gösterilmez.
     */
    const existingOfferId = this.persistedOfferId();

    const saved = await this.offers.save(
      {
        materialEstimate: {
          ...snapshot,
          items: cleanItems,
        },
        sponsorIds: this.sponsors.sponsors().map((item) => item.id),
        sourceProjectId: project.id,
        sourceRevisionNumber: project.revisionNumber ?? null,
      },
      existingOfferId,
    );

    if (!saved) {
      throw new Error(
        existingOfferId
          ? "Teklif güncellenemedi."
          : "Teklif oluşturulamadı.",
      );
    }

    /*
     * İlk POST'tan dönen ID artık bu ekranın kalıcı teklif ID'sidir.
     * Bundan sonraki Kaydet / PDF / Excel işlemleri aynı ID ile UPDATE olur.
     */
    this.persistedOfferId.set(saved.id);
    this.offerNumber.set(saved.offerNumber ?? null);

    /*
     * Teklif backend tarafından CAD projesinde yeni bir revision oluşturduysa
     * aynı tarayıcı oturumundaki ProjectSession revision numarasını da güncelle.
     * CAD panelinden gelen normal kayıtta revision zaten aynı kalır.
     */
    if (saved.sourceProjectId && saved.sourceRevisionNumber != null) {
      this.session.acceptExternalRevision(
        saved.sourceProjectId,
        saved.sourceRevisionNumber,
        saved.updatedAt,
        saved.materialEstimate,
      );
    }

    /*
     * Listeyi kayıt zincirinin parçası yapma. Tekliflerim ekranı açıldığında
     * zaten kendi load() işlemini yapar. Buradaki kayıt sonucunu ikinci bir GET
     * isteğine bağlamamak yanlış hata mesajını ortadan kaldırır.
     */
  }

  showToast(
    type: ToastType,
    message: string,
    title = this.defaultToastTitle(type),
  ): void {
    const cleanTitle = title.trim();
    const cleanMessage = message.trim();

    if (!cleanTitle && !cleanMessage) {
      return;
    }

    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set({
      id: ++this.toastSequence,
      type,
      title: cleanTitle,
      message: cleanMessage,
    });

    this.toastTimer = window.setTimeout(() => {
      this.toast.set(null);
      this.toastTimer = null;
    }, 5000);
  }

  closeToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set(null);
  }

  private defaultToastTitle(type: ToastType): string {
    switch (type) {
      case "success":
        return "İşlem tamamlandı";
      case "warning":
        return "Dikkat";
      case "error":
        return "İşlem başarısız";
      default:
        return "Bilgi";
    }
  }

  private async runExport(
    format: "pdf" | "excel",
    action: () => Promise<void>,
  ): Promise<void> {
    if (this.estimate.isExporting()) return;

    this.estimate.clearExportError();
    this.estimate.setExporting(format);

    try {
      await action();

      if (format === "excel") {
        this.showToast(
          "success",
          "Excel dosyası hazırlandı.",
          "Excel hazır",
        );
      }
    } catch (error: unknown) {
      this.estimate.setExportError(
        error instanceof Error
          ? error.message
          : "Malzeme listesi dışa aktarılırken bilinmeyen bir hata oluştu.",
      );
    } finally {
      this.estimate.setExporting(null);
    }
  }

  private moveToNextEditableCell(
    itemId: string,
    currentCell: EditableMaterialCell,
  ): void {
    const currentIndex = this.editableCellOrder.indexOf(currentCell);

    if (
      currentIndex >= 0 &&
      currentIndex < this.editableCellOrder.length - 1
    ) {
      this.focusEditableCell(
        itemId,
        this.editableCellOrder[currentIndex + 1],
      );
      return;
    }

    const rows = this.estimate.items();
    const rowIndex = rows.findIndex((row) => row.id === itemId);
    const nextRow = rowIndex >= 0 ? rows[rowIndex + 1] : undefined;

    if (nextRow) {
      this.focusEditableCell(nextRow.id, "description");
      return;
    }

    // Son düzenlenebilir hücrede Enter:
    // yeni satır aç ve Malzeme Cinsi hücresine geç.
    this.addRowAndScroll(true);
  }

  private focusEditableCell(
    itemId: string,
    cell: EditableMaterialCell,
  ): void {
    window.setTimeout(() => {
      const target = [...document.querySelectorAll<HTMLElement>(
        "[data-material-row][data-material-cell]",
      )].find(
        (element) =>
          element.dataset["materialRow"] === itemId &&
          element.dataset["materialCell"] === cell,
      );

      if (!target) {
        return;
      }

      target.focus();

      if (
        target instanceof HTMLInputElement &&
        target.type !== "number"
      ) {
        target.select();
      }
    }, 0);
  }

  private focusDescriptionInput(itemId: string): void {
    this.focusEditableCell(itemId, "description");
  }

  private scrollActiveSuggestionIntoView(): void {
    window.setTimeout(() => {
      document
        .querySelector<HTMLElement>(
          ".catalog-suggestion.keyboard-active",
        )
        ?.scrollIntoView({
          block: "nearest",
          inline: "nearest",
        });
    }, 0);
  }

  private inputValue(event: Event): string {
    return (
      event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    ).value;
  }

  private exportSnapshot() {
    const snapshot = this.estimate.createSnapshot();

    // Service zaten boş satırları temizler. Buradaki filtre export katmanında
    // ikinci emniyet olarak kalır.
    snapshot.items = snapshot.items
      .filter((item) => item.description.trim().length > 0)
      .map((item, index) => ({ ...item, order: index + 1 }));

    snapshot.company.sponsorLogoUrls = this.sponsors
      .sponsors()
      .map((item) => item.dataUrl)
      .filter((value): value is string => !!value);
    return snapshot;
  }

  private inputNumber(event: Event): number {
    const value = Number(this.inputValue(event).replace(",", "."));
    return Number.isFinite(value) ? value : 0;
  }

  private finishResize(): void {
    this.resizePointerId = null;
    document.body.classList.remove("material-panel-resizing");
  }
}
