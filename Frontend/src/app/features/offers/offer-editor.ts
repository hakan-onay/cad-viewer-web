import { Location } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  HostListener,
  OnDestroy,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { DomSanitizer, SafeResourceUrl } from "@angular/platform-browser";
import { ActivatedRoute, RouterLink } from "@angular/router";

import { AppNavigation } from "../../layout/app-navigation/app-navigation";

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

import type {
  MaterialEstimateItem,
  MaterialUnit,
} from "../../core/models/material-estimate";

type SummaryMode = "ROW" | "COLUMN";

type ToastType = "success" | "error" | "warning" | "info";

interface EditorToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

type EditableOfferCell =
  | "description"
  | "unit"
  | "quantity"
  | "brand"
  | "materialUnitPrice"
  | "laborUnitPrice";

@Component({
  selector: "app-offer-editor",
  imports: [RouterLink, AppNavigation],
  templateUrl: "./offer-editor.html",
  styleUrl: "./offer-editor.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OfferEditor implements OnDestroy {
  readonly estimate = inject(MaterialEstimateService);
  readonly offers = inject(OfferApiService);
  readonly sponsors = inject(SponsorApiService);
  readonly catalog = inject(MaterialCatalogService);

  private readonly exporter = inject(MaterialExportService);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly sanitizer = inject(DomSanitizer);

  /*
   * Mevcut teklif /teklifler/:id üzerinden açılmışsa
   * teklif ID'si burada bulunur.
   */
  readonly offerId = this.route.snapshot.paramMap.get("id");

  /*
   * İlk kayıt sonrasında oluşan teklif ID'sini burada tutuyoruz.
   *
   * Yeni teklif:
   * null -> POST
   *
   * İlk POST'tan sonra:
   * result.id -> persistedOfferId
   *
   * Sonraki PDF / Excel:
   * PUT /api/offers/{id}
   */
  readonly persistedOfferId = signal<string | null>(this.offerId);

  readonly activeSuggestionItemId = signal<string | null>(null);
  readonly activeSuggestionIndex = signal(-1);

  readonly successMessage = signal<string | null>(null);

  readonly toast = signal<EditorToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private toastSequence = 0;

  private ignoredEmptyRowsLastSave = 0;

  readonly sourceProjectId = signal<string | null>(null);

  readonly sourceRevisionNumber = signal<number | null>(null);

  readonly offerNumber = signal<string | null>(null);

  readonly isInitializing = signal(true);

  /*
   * PDF önizleme state.
   */
  readonly isPdfPreparing = signal(false);

  readonly pdfPreviewReady = signal(false);

  readonly pdfPreviewUrl = signal<SafeResourceUrl | null>(null);

  readonly pdfPreviewFileName = signal("teklif.pdf");

  private pdfPreviewBlob: Blob | null = null;
  private pdfObjectUrl: string | null = null;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  /*
   * Sponsor PNG'leri ağır olabildiği için edit ekranını bunları bekletmiyoruz.
   * Teklif detayı ekrana geldikten sonra arka planda yüklenir.
   *
   * Kaydet / PDF / Excel sırasında ise bu Promise beklenir; böylece
   * sponsor listesi henüz gelmeden boş sponsorIds gönderme riski oluşmaz.
   */
  private sponsorLoadTask: Promise<void> | null = null;

  readonly tableScroll = viewChild<ElementRef<HTMLDivElement>>("tableScroll");

  private readonly editableCellOrder: readonly EditableOfferCell[] = [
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
      count: rows.length,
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
    /*
     * API servislerinden gelen hataları tek toast sisteminde göster.
     * Toast sağ altta görünür ve 5 saniye sonra otomatik kapanır.
     */
    effect(() => {
      const errorMessage =
        this.offers.errorMessage() ||
        this.sponsors.errorMessage() ||
        this.catalog.errorMessage();

      if (errorMessage) {
        this.showToast("error", errorMessage);
      }
    });

    /*
     * Eski successMessage kullanan akışlar da toast'a düşsün.
     */
    effect(() => {
      const message = this.successMessage();

      if (message) {
        this.showToast("success", message);
      }
    });

    /*
     * Hücre seçimiyle ilgili uyarılar da panel içinde ayrı metin olarak
     * görünmek yerine uygulamanın standart 5 saniyelik toast sistemine düşer.
     */
    effect(() => {
      const message = this.estimate.cellSelectionMessage();

      if (message) {
        this.showToast("warning", message, "Hücre seçimi");
      }
    });

    /*
     * Edit ekranında ilk ve en önemli istek teklif detayıdır.
     *
     * Önceden burada katalog isteği de aynı anda başlıyordu ve initialize()
     * sponsorları await ediyordu. Özellikle uzak/Supabase DB bağlantısında
     * bu istekler teklif detayının ekrana gelişini gereksiz yere geciktiriyordu.
     */
    void this.initialize();
  }

  ngOnDestroy(): void {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }

    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.catalog.clear();
    this.releasePdfPreview();
  }

  @HostListener("document:keydown.escape")
  onEscape(): void {
    if (this.pdfPreviewUrl()) {
      this.closePdfPreview();
      return;
    }

    if (this.activeSuggestionItemId() !== null) {
      this.closeSuggestions();
    }
  }

  @HostListener("document:pointerdown", ["$event"])
  onDocumentPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement | null;

    if (
      this.activeSuggestionItemId() !== null &&
      !target?.closest(".description-cell")
    ) {
      this.closeSuggestions();
    }
  }

  /* =========================================================
     INITIALIZE
     ========================================================= */

  private async initialize(): Promise<void> {
    this.isInitializing.set(true);

    try {
      /*
       * KRİTİK YOL:
       * Düzenle ekranında önce SADECE teklif detayını getir.
       *
       * Sponsor ve katalog istekleri bu çağrının önüne geçmez.
       */
      if (this.offerId) {
        const detail = await this.offers.get(this.offerId);

        /*
         * HTTP cevabı gelir gelmez form state'ini doldur.
         * Bundan sonra kullanıcı verileri hemen görür.
         */
        this.estimate.hydratePersistenceSnapshot(
          detail.materialEstimate,
          920,
        );

        this.normalizeWholeQuantities();

        this.persistedOfferId.set(detail.id);
        this.offerNumber.set(detail.offerNumber);
        this.sourceProjectId.set(detail.sourceProjectId ?? null);
        this.sourceRevisionNumber.set(
          detail.sourceRevisionNumber ?? null,
        );
      } else {
        /*
         * Yeni teklif için DB beklemeye gerek yok.
         */
        this.estimate.resetTemplate();
        this.persistedOfferId.set(null);
      }
    } catch (error) {
      console.error("Teklif editörü hazırlanamadı:", error);

      this.offers.errorMessage.set(
        this.offerId
          ? "Teklif yüklenemedi."
          : "Teklif ekranı hazırlanamadı.",
      );
    } finally {
      /*
       * Formu önce görünür yap.
       */
      this.isInitializing.set(false);

      /*
       * Ağır/ikincil verileri bundan SONRA arka planda getir.
       * Bunlar edit ekranının açılmasını artık bloklamaz.
       */
      this.startBackgroundLoads();
    }
  }

  /**
   * Teklif detayı ekrana basıldıktan sonra gereken yardımcı verileri yükler.
   */
  private startBackgroundLoads(): void {
    /*
     * Sponsorlar ilk ekran açılışında gereksiz API/DB okuması oluşturmasın.
     * Kaydet/PDF/Excel gerektiğinde ensureSponsorsLoaded() zaten tek sefer
     * yükleyip Promise'i cache'ler.
     *
     * Malzeme kataloğu editörde kullanılacağı için arka planda bir kez hazırlanır.
     */
    void this.catalog.loadCompanyMaterials().catch((error) => {
      console.error("Malzeme kataloğu arka planda yüklenemedi:", error);
    });
  }

  /**
   * Sponsor listesini tek sefer yükler.
   *
   * Kaydet/PDF/Excel sponsorIds kullandığı için kayıt işleminden önce
   * bu Promise'in tamamlanması garanti edilir.
   */
  private ensureSponsorsLoaded(): Promise<void> {
    if (this.sponsorLoadTask) {
      return this.sponsorLoadTask;
    }

    const task = this.sponsors
      .load()
      .catch((error) => {
        /*
         * Sonraki denemede tekrar yüklenebilmesi için başarısız Promise'i
         * cache'te tutma.
         */
        if (this.sponsorLoadTask === task) {
          this.sponsorLoadTask = null;
        }

        throw error;
      });

    this.sponsorLoadTask = task;

    return task;
  }

  /* =========================================================
     HEADER
     ========================================================= */

  updateHeaderText(
    property:
      | "subject"
      | "related"
      | "address"
      | "date"
      | "sectionTitle"
      | "note",
    event: Event,
  ): void {
    const input = event.target as HTMLInputElement;

    this.estimate.updateHeader(property, input.value);
  }

  updateNote(event: Event): void {
    const textarea = event.target as HTMLTextAreaElement;

    this.estimate.updateHeader("note", textarea.value);

    /*
     * Teklif notunu kullanıcı köşeden sürükleyerek büyütemez.
     * İçerik arttıkça alan otomatik büyür; 140px sonrasında
     * kendi içinde kaydırma kullanır.
     */
    const minHeight = 42;
    const maxHeight = 140;

    textarea.style.height = "auto";

    const nextHeight = Math.min(
      Math.max(textarea.scrollHeight, minHeight),
      maxHeight,
    );

    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY =
      textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  }

  updateVat(event: Event): void {
    this.estimate.updateHeader("vatRate", this.number(event));
  }

  changeVat(direction: 1 | -1): void {
    const current = Number(this.estimate.header().vatRate) || 0;
    const next = Math.min(100, Math.max(0, Math.round(current + direction)));

    this.estimate.updateHeader("vatRate", next);
  }

  /* =========================================================
     MATERIAL ROWS
     ========================================================= */

  updateText(
    id: string,
    property: "description" | "brand",
    event: Event,
  ): void {
    const input = event.target as HTMLInputElement;
    const value = input.value;

    this.estimate.updateItem(id, property, value);

    if (property !== "description") {
      return;
    }

    this.activeSuggestionIndex.set(-1);

    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }

    if (!value.trim()) {
      this.closeSuggestions();
      return;
    }

    this.activeSuggestionItemId.set(id);

    this.searchTimer = setTimeout(() => {
      void this.catalog.search(value);
    }, 90);
  }

  updateNumber(
    id: string,
    property: "quantity" | "materialUnitPrice" | "laborUnitPrice",
    event: Event,
  ): void {
    let value = this.number(event);

    if (property === "quantity") {
      const item = this.estimate.items().find((row) => row.id === id);

      if (item && this.estimate.isWholeQuantityUnit(item.unit)) {
        value = Math.max(0, Math.trunc(value));
        (event.target as HTMLInputElement).value = String(value);
      }
    }

    this.estimate.updateItem(id, property, value);
  }

  updateUnit(id: string, event: Event): void {
    const select = event.target as HTMLSelectElement;
    const unit = select.value as MaterialUnit;

    this.estimate.updateItem(id, "unit", unit);

    if (this.estimate.isWholeQuantityUnit(unit)) {
      const item = this.estimate.items().find((row) => row.id === id);

      if (item) {
        this.estimate.updateItem(
          id,
          "quantity",
          Math.max(0, Math.trunc(item.quantity)),
        );
      }
    }
  }

  changeQuantity(item: MaterialEstimateItem, direction: 1 | -1): void {
    if (this.estimate.cellSelectionMode()) {
      return;
    }

    this.estimate.stepQuantity(item.id, direction);
  }

  changeUnitPrice(
    item: MaterialEstimateItem,
    property: "materialUnitPrice" | "laborUnitPrice",
    direction: 1 | -1,
  ): void {
    if (this.estimate.cellSelectionMode()) {
      return;
    }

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

  guardQuantityKey(unit: MaterialUnit, event: KeyboardEvent): void {
    if (!this.estimate.isWholeQuantityUnit(unit)) {
      return;
    }

    if ([".", ",", "e", "E", "+", "-"].includes(event.key)) {
      event.preventDefault();
    }
  }

  private normalizeWholeQuantities(): void {
    for (const item of this.estimate.items()) {
      if (
        this.estimate.isWholeQuantityUnit(item.unit) &&
        !Number.isInteger(item.quantity)
      ) {
        this.estimate.updateItem(
          item.id,
          "quantity",
          Math.max(0, Math.trunc(item.quantity)),
        );
      }
    }
  }

  /* =========================================================
     MATERIAL CATALOG
     ========================================================= */

  materialSuggestions(item: MaterialEstimateItem): MaterialSuggestion[] {
    const normalized = item.description
      .trim()
      .toLocaleLowerCase("tr-TR");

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

  selectSuggestion(itemId: string, suggestion: MaterialSuggestion): void {
    this.estimate.updateItem(itemId, "description", suggestion.name);

    this.estimate.updateItem(itemId, "unit", suggestion.defaultUnit);

    if (this.estimate.isWholeQuantityUnit(suggestion.defaultUnit)) {
      const item = this.estimate.items().find((row) => row.id === itemId);

      if (item) {
        this.estimate.updateItem(
          itemId,
          "quantity",
          Math.max(0, Math.trunc(item.quantity)),
        );
      }
    }

    this.closeSuggestions();
  }

  async addCurrentToCatalog(item: MaterialEstimateItem): Promise<void> {
    const saved = await this.catalog.add(item.description, item.unit);

    if (!saved) {
      return;
    }

    this.selectSuggestion(item.id, saved);
  }

  closeSuggestions(): void {
    this.activeSuggestionItemId.set(null);
    this.activeSuggestionIndex.set(-1);

    this.catalog.clear();
  }

  hasExactSuggestion(value: string): boolean {
    const normalized = value.trim().toLocaleLowerCase("tr-TR");

    return [
      ...this.catalog.companyMaterials(),
      ...this.catalog.suggestions(),
    ].some(
      (item) =>
        item.name.trim().toLocaleLowerCase("tr-TR") === normalized,
    );
  }

  onDescriptionFocus(): void {
    // Sadece odaklanınca öneri gösterme.
    this.activeSuggestionItemId.set(null);
    this.activeSuggestionIndex.set(-1);
  }

  onDescriptionKeydown(
    item: MaterialEstimateItem,
    event: Event,
  ): void {
    const keyboardEvent = event as KeyboardEvent;
    const suggestions = this.materialSuggestions(item);

    if (
      keyboardEvent.key === "ArrowDown" ||
      keyboardEvent.key === "ArrowUp"
    ) {
      if (!item.description.trim() || suggestions.length === 0) {
        return;
      }

      keyboardEvent.preventDefault();
      keyboardEvent.stopPropagation();

      const current = this.activeSuggestionIndex();
      const direction = keyboardEvent.key === "ArrowDown" ? 1 : -1;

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

    if (keyboardEvent.key === "Escape") {
      if (this.activeSuggestionItemId() === item.id) {
        keyboardEvent.preventDefault();
        keyboardEvent.stopPropagation();
        this.closeSuggestions();
      }
      return;
    }

    if (keyboardEvent.key !== "Enter") {
      return;
    }

    keyboardEvent.preventDefault();
    keyboardEvent.stopPropagation();

    const description = item.description.trim();

    if (description) {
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
          this.closeSuggestions();
        }
      }
    } else {
      this.closeSuggestions();
    }

    this.moveToNextEditableCell(item.id, "description");
  }

  onUnitKeydown(
    item: MaterialEstimateItem,
    event: Event,
  ): void {
    const keyboardEvent = event as KeyboardEvent;

    if (keyboardEvent.key !== "Enter") {
      return;
    }

    keyboardEvent.preventDefault();
    keyboardEvent.stopPropagation();
    this.moveToNextEditableCell(item.id, "unit");
  }

  onEditableCellEnter(
    item: MaterialEstimateItem,
    cell: Exclude<EditableOfferCell, "description" | "unit">,
    event: Event,
  ): void {
    event.preventDefault();
    event.stopPropagation();

    this.moveToNextEditableCell(item.id, cell);
  }

  /* =========================================================
     NEW ROW + AUTO SCROLL
     ========================================================= */

  editRow(itemId: string): void {
    this.focusEditableCell(itemId, "description");
  }

  addRowAndScroll(focusDescription = false): void {
    this.estimate.addItem();

    const newItem = this.estimate.items().at(-1);

    window.setTimeout(() => {
      const wrapper = this.tableScroll()?.nativeElement;

      if (!wrapper) {
        return;
      }

      wrapper.scrollTo({
        top: wrapper.scrollHeight,
        behavior: "smooth",
      });

      if (focusDescription && newItem) {
        this.focusEditableCell(newItem.id, "description");
      }
    }, 0);
  }

  private moveToNextEditableCell(
    itemId: string,
    currentCell: EditableOfferCell,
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

    this.addRowAndScroll(true);
  }

  private focusEditableCell(
    itemId: string,
    cell: EditableOfferCell,
  ): void {
    window.setTimeout(() => {
      const wrapper = this.tableScroll()?.nativeElement;

      if (!wrapper) {
        return;
      }

      const target = [...wrapper.querySelectorAll<HTMLElement>(
        "[data-offer-row][data-offer-cell]",
      )].find(
        (element) =>
          element.dataset["offerRow"] === itemId &&
          element.dataset["offerCell"] === cell,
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

  private scrollActiveSuggestionIntoView(): void {
    window.setTimeout(() => {
      this.tableScroll()
        ?.nativeElement
        .querySelector<HTMLElement>(
          ".catalog-suggestion.keyboard-active",
        )
        ?.scrollIntoView({
          block: "nearest",
          inline: "nearest",
        });
    }, 0);
  }

  /* =========================================================
     TOAST / UYARI
     ========================================================= */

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

  closeToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set(null);
  }

  private notifySuccessfulAction(message: string): void {
    if (this.ignoredEmptyRowsLastSave > 0) {
      this.showToast(
        "warning",
        `${message} ${this.ignoredEmptyRowsLastSave} boş satır kayda dahil edilmedi.`,
        "Boş satırlar atlandı",
      );
      return;
    }

    this.showToast("success", message);
  }

  /* =========================================================
     OFFER SAVE / UPDATE
     ========================================================= */

  /**
   * PDF veya Excel oluşturulmadan önce çalışır.
   *
   * persistedOfferId varsa:
   * PUT /api/offers/{id}
   *
   * persistedOfferId yoksa:
   * POST /api/offers
   *
   * İlk POST işleminden sonra dönen ID saklanır.
   * Böylece aynı teklif sonraki dışa aktarmalarda tekrar
   * oluşturulmaz, mevcut kayıt güncellenir.
   */
  async saveChanges(): Promise<void> {
    if (this.offers.isSaving() || this.isPdfPreparing()) {
      return;
    }

    this.successMessage.set(null);

    const existedBefore = !!(this.persistedOfferId() ?? this.offerId);

    const saved = await this.saveOfferAutomatically();

    if (!saved) {
      return;
    }

    this.notifySuccessfulAction(
      existedBefore
        ? "Malzeme listesi güncellendi."
        : "Malzeme listesi kaydedildi.",
    );
  }

  private async saveOfferAutomatically(): Promise<boolean> {
    if (this.offers.isSaving()) {
      return false;
    }

    this.offers.errorMessage.set(null);

    const snapshot = this.estimate.createPersistenceSnapshot();

    /*
     * DB ŞİŞMESİN:
     * - Malzeme adı olmayan satırlar gerçek teklif satırı değildir.
     * - Bu satırlar POST / PUT payload'ına hiç girmez.
     * - Metin alanları trimlenir.
     * - Arada boş satır bırakılmışsa sıra numarası yeniden 1..N yapılır.
     */
    const cleanItems = snapshot.items
      .filter((item) => item.description.trim().length > 0)
      .map((item, index) => ({
        ...item,
        order: index + 1,
        description: item.description.trim(),
        brand: item.brand.trim(),
      }));

    this.ignoredEmptyRowsLastSave = Math.max(
      0,
      snapshot.items.length - cleanItems.length,
    );

    /*
     * Boş teklif oluşturma / güncelleme yok.
     * Başlık veya not yazılmış olsa bile en az bir gerçek malzeme satırı
     * bulunmadan DB'ye POST / PUT yapılmaz. PDF ve Excel de bu metodu
     * kullandığı için boş teklif üzerinden dışa aktarma da engellenir.
     */
    if (cleanItems.length === 0) {
      this.ignoredEmptyRowsLastSave = 0;
      this.showToast(
        "warning",
        "Boş teklif kaydedilemez. En az bir malzeme satırı ekleyin.",
        "Boş teklif",
      );
      return false;
    }

    /*
     * Edit ekranını sponsor yüklemesine bekletmiyoruz; fakat kayıt sırasında
     * sponsorIds'in eksik/boş gitmemesi için burada tamamlanmasını bekliyoruz.
     */
    try {
      await this.ensureSponsorsLoaded();
    } catch (error) {
      console.error("Sponsorlar kayıt öncesi yüklenemedi:", error);
      this.offers.errorMessage.set(
        "Sponsor bilgileri yüklenemediği için teklif kaydedilemedi.",
      );
      return false;
    }

    /*
     * Mevcut teklif ID'sini bul.
     *
     * persistedOfferId:
     * - mevcut route'tan gelen ID
     * - veya ilk POST'tan sonra dönen ID
     *
     * offerId sadece güvenli fallback.
     */
    let existingOfferId = this.persistedOfferId() ?? this.offerId ?? null;

    try {
      /*
       * Route ID'si yoksa ama teklif bir CAD projesine bağlıysa,
       * aynı projeye ait daha önce kaydedilmiş teklifi bul.
       * Böylece yanlışlıkla ikinci POST atıp "kayıtlı teklif var"
       * hatasına düşmeyiz; bulunan kaydı PUT ile güncelleriz.
       */
      if (!existingOfferId && this.sourceProjectId()) {
        await this.offers.load();

        const existingProjectOffer = this.offers
          .offers()
          .find((offer) => offer.sourceProjectId === this.sourceProjectId());

        if (existingProjectOffer) {
          existingOfferId = existingProjectOffer.id;
          this.persistedOfferId.set(existingProjectOffer.id);
          this.offerNumber.set(existingProjectOffer.offerNumber ?? null);
        }
      }

      const result = await this.offers.save(
        {
          materialEstimate: {
            ...snapshot,
            items: cleanItems,
          },

          sponsorIds: this.sponsors.sponsors().map((item) => item.id),

          sourceProjectId: this.sourceProjectId(),

          sourceRevisionNumber: this.sourceRevisionNumber(),
        },

        existingOfferId,
      );

      if (!result) {
        if (!this.offers.errorMessage()) {
          this.offers.errorMessage.set(
            existingOfferId
              ? "Teklif değişiklikleri kaydedilemedi."
              : "Teklif otomatik olarak kaydedilemedi.",
          );
        }

        return false;
      }

      /*
       * Server'ın döndürdüğü ID artık gerçek teklif ID'sidir.
       */
      this.persistedOfferId.set(result.id);

      this.offerNumber.set(result.offerNumber ?? null);

      /*
       * Yeni teklif ilk kez oluşturulduysa URL'yi de
       * /teklifler/{id} yap.
       *
       * Router navigate kullanmıyoruz.
       * Böylece component yeniden yaratılmadan URL güncellenir.
       *
       * F5 sonrasında aynı teklif yeniden açılır.
       */
      if (!existingOfferId) {
        this.location.replaceState(`/teklifler/${result.id}`);
      }

      return true;
    } catch (error) {
      console.error(
        existingOfferId
          ? "Teklif güncelleme hatası:"
          : "Teklif oluşturma hatası:",
        error,
      );

      this.offers.errorMessage.set(
        existingOfferId
          ? "Teklif değişiklikleri kaydedilirken beklenmeyen bir hata oluştu."
          : "Teklif otomatik kaydedilirken beklenmeyen bir hata oluştu.",
      );

      return false;
    }
  }

  /* =========================================================
     EXPORT
     ========================================================= */

  async export(format: "pdf" | "excel"): Promise<void> {
    if (this.offers.isSaving() || this.isPdfPreparing()) {
      return;
    }

    this.successMessage.set(null);
    this.offers.errorMessage.set(null);

    /*
     * EXCEL
     */
    if (format === "excel") {
      /*
       * Önce mevcut teklif SAVE / UPDATE.
       */
      const saved = await this.saveOfferAutomatically();

      if (!saved) {
        return;
      }

      try {
        /*
         * Güncel state'ten Excel oluştur.
         */
        const snapshot = this.createExportSnapshot();

        await this.exporter.exportExcel(snapshot);

        this.notifySuccessfulAction(
          "Teklif güncellendi ve Excel dosyası oluşturuldu.",
        );
      } catch (error) {
        console.error("Excel oluşturulamadı:", error);

        this.offers.errorMessage.set(
          "Teklif kaydedildi ancak Excel dosyası oluşturulamadı.",
        );
      }

      return;
    }

    /*
     * PDF
     */
    await this.openPdfPreview();
  }

  /* =========================================================
     PDF PREVIEW
     ========================================================= */

  async openPdfPreview(): Promise<void> {
    if (this.isPdfPreparing() || this.offers.isSaving()) {
      return;
    }

    this.isPdfPreparing.set(true);
    this.pdfPreviewReady.set(false);
    this.successMessage.set(null);
    this.offers.errorMessage.set(null);

    try {
      /*
       * KURAL: PDF önizleme açılmadan ÖNCE teklif mutlaka DB'ye
       * kaydedilir/güncellenir. Kayıt başarısızsa eski veriden PDF
       * göstermiyoruz.
       */
      const saved = await this.saveOfferAutomatically();

      if (!saved) {
        return;
      }

      this.releasePdfPreview();

      const snapshot = this.createExportSnapshot();
      const blob = await this.exporter.createPdfBlob(snapshot);

      this.pdfPreviewBlob = blob;

      const objectUrl = URL.createObjectURL(blob);
      this.pdfObjectUrl = objectUrl;

      this.pdfPreviewUrl.set(
        this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl),
      );

      this.pdfPreviewFileName.set(this.buildPdfFileName());
      this.pdfPreviewReady.set(true);

      this.notifySuccessfulAction(
        "Teklif kaydedildi/güncellendi. PDF önizlemesi hazır.",
      );
    } catch (error) {
      console.error("PDF önizleme oluşturulamadı:", error);

      this.releasePdfPreview();

      if (!this.offers.errorMessage()) {
        this.offers.errorMessage.set("PDF önizlemesi oluşturulamadı.");
      }
    } finally {
      this.isPdfPreparing.set(false);
    }
  }

  savePreviewPdf(): void {
    if (!this.pdfPreviewBlob || !this.pdfPreviewReady()) {
      return;
    }

    const downloadUrl = URL.createObjectURL(this.pdfPreviewBlob);

    const link = document.createElement("a");

    link.href = downloadUrl;

    link.download = this.pdfPreviewFileName();

    document.body.appendChild(link);

    link.click();
    link.remove();

    this.showToast("success", "PDF dosyası indirildi.", "PDF hazır");

    window.setTimeout(() => {
      URL.revokeObjectURL(downloadUrl);
    }, 1000);
  }

  closePdfPreview(): void {
    this.releasePdfPreview();
  }

  private releasePdfPreview(): void {
    if (this.pdfObjectUrl) {
      URL.revokeObjectURL(this.pdfObjectUrl);

      this.pdfObjectUrl = null;
    }

    this.pdfPreviewUrl.set(null);

    this.pdfPreviewBlob = null;

    this.pdfPreviewReady.set(false);
  }

  /* =========================================================
     EXPORT SNAPSHOT
     ========================================================= */

  private createExportSnapshot() {
    const selectedUrls = this.sponsors
      .sponsors()
      .map((item) => item.dataUrl)
      .filter((value): value is string => !!value);

    const snapshot = this.estimate.createSnapshot();

    /*
     * DB'ye kaydedilmeyen boş satırlar PDF / Excel çıktısına da taşınmasın.
     */
    const cleanItems = snapshot.items
      .filter((item) => item.description.trim().length > 0)
      .map((item, index) => ({
        ...item,
        order: index + 1,
        description: item.description.trim(),
        brand: item.brand.trim(),
      }));

    snapshot.company.sponsorLogoUrls = selectedUrls;

    /*
     * PDF / Excel çıktısında gerçek teklif numarasını kullan.
     *
     * Excel'de exporttan önce saveOfferAutomatically() çalıştığı için,
     * yeni teklifte bile backend'in ürettiği teklif numarası burada hazırdır.
     *
     * PDF'de de yeni teklif için önce kayıt yapılıp numara alınıyor.
     */
    return Object.assign(snapshot, {
      items: cleanItems,
      offerNumber: this.offerNumber(),
    });
  }

  private buildPdfFileName(): string {
    const subject = this.estimate.header().subject?.trim();

    const base = subject || this.offerNumber() || "teklif";

    const safe = base
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);

    return `${safe || "teklif"}.pdf`;
  }

  /* =========================================================
     ROW / COLUMN SUMMARY
     ========================================================= */

  toggleSummaryMode(mode: SummaryMode): void {
    this.summaryMode.set(this.summaryMode() === mode ? null : mode);
  }

  formatNumber(value: number): string {
    return new Intl.NumberFormat("tr-TR", {
      maximumFractionDigits: 4,
    }).format(value);
  }

  /* =========================================================
     FORMAT
     ========================================================= */

  formatCurrency(value: number): string {
    return value.toLocaleString("tr-TR", {
      style: "currency",
      currency: "TRY",
    });
  }

  /* =========================================================
     CELL SELECTION
     ========================================================= */

  selectNumericCell(
    item: MaterialEstimateItem,
    field: MaterialNumericField,
    event: MouseEvent,
  ): void {
    if (!this.estimate.cellSelectionMode()) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    /*
     * Burası önceki build hatasının olduğu yerdi.
     *
     * Type assertion ayrı ve geçerli TypeScript biçiminde.
     */
    const target = event.currentTarget as HTMLElement;

    const input = target.querySelector<HTMLInputElement>("input");

    input?.blur();

    this.estimate.selectNumericCell(item, field);
  }

  formatCellSelection(): string {
    const summary = this.estimate.selectedCellSummary();

    if (summary.kind === "currency") {
      return this.formatCurrency(summary.sum);
    }

    const unit = summary.kind?.startsWith("quantity:")
      ? summary.kind.slice("quantity:".length)
      : "";

    return `${new Intl.NumberFormat("tr-TR", {
      maximumFractionDigits: 4,
    }).format(summary.sum)} ${unit}`.trim();
  }

  /* =========================================================
     NUMBER
     ========================================================= */

  private number(event: Event): number {
    /*
     * Burası da önceki build hatasının olduğu ikinci yerdi.
     */
    const input = event.target as HTMLInputElement;

    const normalized = input.value.replace(",", ".");

    const value = Number(normalized);

    return Number.isFinite(value) ? value : 0;
  }
}
