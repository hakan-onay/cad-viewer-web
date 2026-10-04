import { computed, inject, Injectable, signal } from "@angular/core";

import type {
  MaterialEstimateHeader,
  MaterialEstimateItem,
  MaterialEstimateSnapshot,
  MaterialEstimateTotals,
  MaterialUnit,
} from "../models/material-estimate";
import { CompanyContextService } from "./company-context";

const DEFAULT_PANEL_WIDTH = 620;
const MIN_PANEL_WIDTH = 420;
const MAX_PANEL_WIDTH = 920;
const PANEL_WIDTH_STORAGE_KEY = "cad-viewer.material-panel-width";

/*
 * Birim bazlı miktar artışları.
 * Paket / takım / adet tam sayı ilerler.
 * Metraj, ağırlık, alan, hacim ve litre 0,01 hassasiyetle ilerler.
 */
const QUANTITY_STEP_BY_UNIT: Readonly<Record<MaterialUnit, number>> = {
  ADET: 1,
  METRE: 0.01,
  KG: 0.01,
  "M²": 0.01,
  "M³": 0.01,
  "LİTRE": 0.01,
  TAKIM: 1,
  PAKET: 1,
};

const WHOLE_QUANTITY_UNITS = new Set<MaterialUnit>([
  "ADET",
  "TAKIM",
  "PAKET",
]);

const DEFAULT_HEADER: MaterialEstimateHeader = {
  subject: "",
  related: "",
  address: "",
  date: new Date().toISOString().slice(0, 10),
  sectionTitle: "",
  note: "",
  vatRate: 20,
};

@Injectable({
  providedIn: "root",
})
export class MaterialEstimateService {
  private readonly companyContext = inject(CompanyContextService);
  private nextItemNumber = 2;

  readonly isPanelOpen = signal(false);
  readonly panelWidth = signal(readStoredPanelWidth());
  readonly isExporting = signal<"pdf" | "excel" | null>(null);
  readonly exportError = signal<string | null>(null);
  readonly header = signal<MaterialEstimateHeader>({ ...DEFAULT_HEADER });
  readonly items = signal<MaterialEstimateItem[]>(createTemplateItems());
  readonly cellSelectionMode = signal(false);
  readonly selectedCellKeys = signal<ReadonlySet<string>>(new Set());
  readonly cellSelectionMessage = signal<string | null>(null);

  readonly units: readonly MaterialUnit[] = [
    "ADET",
    "METRE",
    "KG",
    "M²",
    "M³",
    "LİTRE",
    "TAKIM",
    "PAKET",
  ];

  readonly selectedItems = computed(() =>
    this.items().filter((item) => item.selected && isMeaningfulItem(item)),
  );

  /**
   * DB / PDF / Excel açısından gerçek malzeme satırları.
   * Açılmış fakat Malzeme Cinsi boş bırakılmış satırlar burada yok sayılır.
   */
  readonly meaningfulItems = computed(() =>
    this.items().filter((item) => isMeaningfulItem(item)),
  );
  readonly allSelected = computed(
    () =>
      this.items().length > 0 && this.items().every((item) => item.selected),
  );
  readonly totals = computed<MaterialEstimateTotals>(() => {
    let materialSubtotal = 0;
    let laborSubtotal = 0;

    for (const item of this.selectedItems()) {
      materialSubtotal += this.materialPrice(item);
      laborSubtotal += this.laborPrice(item);
    }

    materialSubtotal = roundCurrency(materialSubtotal);
    laborSubtotal = roundCurrency(laborSubtotal);
    const subtotal = roundCurrency(materialSubtotal + laborSubtotal);
    const vatAmount = roundCurrency(
      subtotal * (clampRate(this.header().vatRate) / 100),
    );

    return {
      selectedItemCount: this.selectedItems().length,
      materialSubtotal,
      laborSubtotal,
      subtotal,
      vatAmount,
      grandTotal: roundCurrency(subtotal + vatAmount),
    };
  });
  readonly selectedCellSummary = computed(() => {
    const cells = [...this.selectedCellKeys()]
      .map((key) => this.resolveNumericCell(key))
      .filter((cell): cell is MaterialNumericCell => cell !== null);
    const kind = cells[0]?.kind ?? null;
    const compatible =
      kind !== null && cells.every((cell) => cell.kind === kind);
    return {
      count: cells.length,
      sum: compatible ? cells.reduce((sum, cell) => sum + cell.value, 0) : 0,
      kind,
      ready: compatible && cells.length >= 2,
    };
  });

  /**
   * Miktar inputunun birime göre artış miktarı.
   *
   * ADET / TAKIM / PAKET -> 1
   * METRE / KG / M² / M³ / LİTRE -> 0.01
   */
  quantityStep(unit: MaterialUnit): number {
    return QUANTITY_STEP_BY_UNIT[unit] ?? 0.01;
  }

  isWholeQuantityUnit(unit: MaterialUnit): boolean {
    return WHOLE_QUANTITY_UNITS.has(unit);
  }

  /**
   * En az bir gerçek malzeme satırı var mı?
   * Malzeme Cinsi boş olan geçici satırlar içerik sayılmaz.
   */
  hasMaterialContent(): boolean {
    return this.items().some((item) => isMeaningfulItem(item));
  }

  /**
   * PDF / Excel için seçili en az bir gerçek malzeme satırı var mı?
   */
  hasSelectedMaterialContent(): boolean {
    return this.items().some(
      (item) => item.selected && isMeaningfulItem(item),
    );
  }

  /**
   * Özel spinner butonları için miktarı bir adım artırır / azaltır.
   */
  stepQuantity(id: string, direction: 1 | -1): void {
    const item = this.items().find((candidate) => candidate.id === id);
    if (!item) return;

    const step = this.quantityStep(item.unit);
    const precision = step >= 1 ? 0 : 2;
    const factor = 10 ** precision;
    const next = Math.max(
      0,
      Math.round((item.quantity + direction * step + Number.EPSILON) * factor) /
        factor,
    );

    this.updateItem(id, "quantity", next);
  }

  togglePanel(): void {
    this.isPanelOpen.update((open) => !open);
  }

  openPanel(): void {
    this.isPanelOpen.set(true);
  }

  closePanel(): void {
    this.isPanelOpen.set(false);
  }

  setPanelWidth(width: number, viewportWidth = readViewportWidth()): void {
    const availableMaximum = Math.max(
      MIN_PANEL_WIDTH,
      Math.min(MAX_PANEL_WIDTH, viewportWidth - 320),
    );
    const normalized = Math.round(
      Math.min(
        Math.max(finiteNumber(width), MIN_PANEL_WIDTH),
        availableMaximum,
      ),
    );

    this.panelWidth.set(normalized);
    writeStoredPanelWidth(normalized);
  }

  resetPanelWidth(): void {
    this.setPanelWidth(DEFAULT_PANEL_WIDTH);
  }

  updateHeader<K extends keyof MaterialEstimateHeader>(
    property: K,
    value: MaterialEstimateHeader[K],
  ): void {
    this.header.update((header) => ({
      ...header,
      [property]: property === "vatRate" ? clampRate(Number(value)) : value,
    }));
  }

  updateItem<K extends keyof MaterialEstimateItem>(
    id: string,
    property: K,
    value: MaterialEstimateItem[K],
  ): void {
    this.items.update((items) =>
      items.map((item) => {
        if (item.id !== id) return item;

        if (property === "unit") {
          const unit = value as MaterialUnit;
          return {
            ...item,
            unit,
            quantity: normalizeQuantity(item.quantity, unit),
          };
        }

        if (property === "quantity") {
          return {
            ...item,
            quantity: normalizeQuantity(value as number, item.unit),
          };
        }

        if (property === "materialUnitPrice" || property === "laborUnitPrice") {
          return { ...item, [property]: Math.max(0, finiteNumber(value)) };
        }

        return { ...item, [property]: value };
      }),
    );
    if (property === "unit") this.clearSelectedCells();
  }

  toggleItem(id: string): void {
    this.items.update((items) =>
      items.map((item) =>
        item.id === id ? { ...item, selected: !item.selected } : item,
      ),
    );
  }

  setAllSelected(selected: boolean): void {
    this.items.update((items) => items.map((item) => ({ ...item, selected })));
  }

  addItem(): void {
    const id = `material-${this.nextItemNumber++}`;

    this.items.update((items) => [
      ...items,
      {
        id,
        order: items.length + 1,
        selected: true,
        description: "",
        unit: "ADET",
        quantity: 1,
        brand: "",
        materialUnitPrice: 0,
        laborUnitPrice: 0,
      },
    ]);
  }

  duplicateItem(id: string): void {
    const source = this.items().find((item) => item.id === id);
    if (!source) return;

    const newId = `material-${this.nextItemNumber++}`;
    this.items.update((items) => [
      ...items,
      { ...source, id: newId, order: items.length + 1 },
    ]);
  }

  removeItem(id: string): void {
    this.items.update((items) =>
      items
        .filter((item) => item.id !== id)
        .map((item, index) => ({ ...item, order: index + 1 })),
    );
    this.selectedCellKeys.update(
      (keys) => new Set([...keys].filter((key) => !key.startsWith(`${id}|`))),
    );
  }

  resetTemplate(): void {
    this.header.set({ ...DEFAULT_HEADER });
    this.items.set(createTemplateItems());
    this.nextItemNumber = 2;
    this.cellSelectionMode.set(false);
    this.clearSelectedCells();
    this.clearExportError();
  }

  materialPrice(item: MaterialEstimateItem): number {
    return roundCurrency(item.quantity * item.materialUnitPrice);
  }

  laborPrice(item: MaterialEstimateItem): number {
    return roundCurrency(item.quantity * item.laborUnitPrice);
  }

  totalPrice(item: MaterialEstimateItem): number {
    return roundCurrency(this.materialPrice(item) + this.laborPrice(item));
  }

  createSnapshot(): MaterialEstimateSnapshot {
    const items = this.selectedItems()
      .filter((item) => isMeaningfulItem(item))
      .map((item, index) => ({
        ...item,
        order: index + 1,
        quantity: normalizeQuantity(item.quantity, item.unit),
      }));

    return {
      company: { ...this.companyContext.profile() },
      header: { ...this.header(), vatRate: clampRate(this.header().vatRate) },
      items,
      totals: calculateTotals(items, this.header().vatRate),
      exportedAt: new Date().toISOString(),
    };
  }

  createPersistenceSnapshot(): {
    header: MaterialEstimateHeader;
    items: MaterialEstimateItem[];
  } {
    return {
      header: { ...this.header(), vatRate: clampRate(this.header().vatRate) },
      items: this.items()
        .filter((item) => isMeaningfulItem(item))
        .map((item, index) => ({
          ...item,
          order: index + 1,
          quantity: normalizeQuantity(item.quantity, item.unit),
        })),
    };
  }

  hydratePersistenceSnapshot(
    snapshot: {
      header: MaterialEstimateHeader;
      items: MaterialEstimateItem[];
    },
    panelWidth: number,
  ): void {
    this.header.set({
      ...snapshot.header,
      vatRate: clampRate(snapshot.header.vatRate),
    });
    const cleanItems = snapshot.items
      .filter((item) => isMeaningfulItem(item))
      .map((item, index) => ({
        ...item,
        order: index + 1,
        quantity: normalizeQuantity(item.quantity, item.unit),
      }));

    /*
     * DB'de kayıtlı gerçek satır yoksa kullanıcı boş ekran /
     * "İlk satırı ekle" butonu görmez. Düzenlemeye hazır ilk satır
     * otomatik oluşturulur; açıklaması boş olduğu için DB'ye kaydolmaz.
     */
    const hydratedItems = cleanItems.length > 0 ? cleanItems : createTemplateItems();

    this.items.set(hydratedItems);

    this.nextItemNumber =
      hydratedItems.reduce((highest, item) => {
        const match = /^material-(\d+)$/.exec(item.id);
        return Math.max(highest, match ? Number(match[1]) : 0);
      }, 0) + 1;
    this.setPanelWidth(panelWidth);
    this.cellSelectionMode.set(false);
    this.clearSelectedCells();
    this.clearExportError();
  }

  toggleCellSelectionMode(): void {
    this.cellSelectionMode.update((enabled) => !enabled);
    this.clearSelectedCells();
  }

  selectNumericCell(
    item: MaterialEstimateItem,
    field: MaterialNumericField,
  ): void {
    if (!this.cellSelectionMode()) return;
    const key = this.numericCellKey(item.id, field);
    const selected = this.selectedCellKeys();
    if (selected.has(key)) {
      const next = new Set(selected);
      next.delete(key);
      this.selectedCellKeys.set(next);
      this.cellSelectionMessage.set(null);
      return;
    }

    const target = this.numericCell(item, field);
    const first = [...selected]
      .map((selectedKey) => this.resolveNumericCell(selectedKey))
      .find((cell): cell is MaterialNumericCell => cell !== null);
    if (first && first.kind !== target.kind) {
      this.cellSelectionMessage.set(
        target.kind.startsWith("quantity:")
          ? "Miktarlar yalnız aynı birimdeki miktar hücreleriyle toplanabilir."
          : "Para hücreleriyle miktar hücreleri aynı seçimde toplanamaz.",
      );
      return;
    }
    this.selectedCellKeys.set(new Set([...selected, key]));
    this.cellSelectionMessage.set(null);
  }

  isNumericCellSelected(itemId: string, field: MaterialNumericField): boolean {
    return this.selectedCellKeys().has(this.numericCellKey(itemId, field));
  }

  clearSelectedCells(): void {
    this.selectedCellKeys.set(new Set());
    this.cellSelectionMessage.set(null);
  }

  private numericCellKey(itemId: string, field: MaterialNumericField): string {
    return `${itemId}|${field}`;
  }

  private resolveNumericCell(key: string): MaterialNumericCell | null {
    const separator = key.lastIndexOf("|");
    if (separator < 1) return null;
    const item = this.items().find(
      (candidate) => candidate.id === key.slice(0, separator),
    );
    const field = key.slice(separator + 1) as MaterialNumericField;
    if (!item || !NUMERIC_FIELDS.includes(field)) return null;
    return this.numericCell(item, field);
  }

  private numericCell(
    item: MaterialEstimateItem,
    field: MaterialNumericField,
  ): MaterialNumericCell {
    const value =
      field === "quantity"
        ? item.quantity
        : field === "materialUnitPrice"
          ? item.materialUnitPrice
          : field === "materialPrice"
            ? this.materialPrice(item)
            : field === "laborUnitPrice"
              ? item.laborUnitPrice
              : field === "laborPrice"
                ? this.laborPrice(item)
                : this.totalPrice(item);
    return {
      kind: field === "quantity" ? `quantity:${item.unit}` : "currency",
      value: finiteNumber(value),
    };
  }

  setExporting(format: "pdf" | "excel" | null): void {
    this.isExporting.set(format);
  }

  setExportError(message: string): void {
    this.exportError.set(message);
  }

  clearExportError(): void {
    this.exportError.set(null);
  }
}

function createTemplateItems(): MaterialEstimateItem[] {
  return [
    {
      id: "material-1",
      order: 1,
      selected: true,
      description: "",
      unit: "ADET",
      quantity: 1,
      brand: "",
      materialUnitPrice: 0,
      laborUnitPrice: 0,
    },
  ];
}

function normalizeQuantity(value: number, unit: MaterialUnit): number {
  const quantity = Math.max(0, finiteNumber(value));

  if (WHOLE_QUANTITY_UNITS.has(unit)) {
    return Math.round(quantity);
  }

  return Math.round((quantity + Number.EPSILON) * 100) / 100;
}

function isMeaningfulItem(item: MaterialEstimateItem): boolean {
  return item.description.trim().length > 0;
}

function calculateTotals(
  items: readonly MaterialEstimateItem[],
  vatRate: number,
): MaterialEstimateTotals {
  const materialSubtotal = roundCurrency(
    items.reduce(
      (sum, item) => sum + item.quantity * item.materialUnitPrice,
      0,
    ),
  );

  const laborSubtotal = roundCurrency(
    items.reduce(
      (sum, item) => sum + item.quantity * item.laborUnitPrice,
      0,
    ),
  );

  const subtotal = roundCurrency(materialSubtotal + laborSubtotal);
  const vatAmount = roundCurrency(subtotal * (clampRate(vatRate) / 100));

  return {
    selectedItemCount: items.length,
    materialSubtotal,
    laborSubtotal,
    subtotal,
    vatAmount,
    grandTotal: roundCurrency(subtotal + vatAmount),
  };
}

export type MaterialNumericField =
  | "quantity"
  | "materialUnitPrice"
  | "materialPrice"
  | "laborUnitPrice"
  | "laborPrice"
  | "totalPrice";

interface MaterialNumericCell {
  kind: string;
  value: number;
}

const NUMERIC_FIELDS: readonly MaterialNumericField[] = [
  "quantity",
  "materialUnitPrice",
  "materialPrice",
  "laborUnitPrice",
  "laborPrice",
  "totalPrice",
];

function finiteNumber(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function clampRate(value: number): number {
  return Math.min(Math.max(Number.isFinite(value) ? value : 0, 0), 100);
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function readStoredPanelWidth(): number {
  try {
    const stored = globalThis.localStorage?.getItem(PANEL_WIDTH_STORAGE_KEY);
    const numeric = Number(stored);
    return Number.isFinite(numeric)
      ? Math.min(
          Math.max(Math.round(numeric), MIN_PANEL_WIDTH),
          MAX_PANEL_WIDTH,
        )
      : DEFAULT_PANEL_WIDTH;
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

function writeStoredPanelWidth(width: number): void {
  try {
    globalThis.localStorage?.setItem(PANEL_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Gizli sekme veya kapalı depolama panel kullanımını engellememeli.
  }
}

function readViewportWidth(): number {
  return Number.isFinite(globalThis.innerWidth) && globalThis.innerWidth > 0
    ? globalThis.innerWidth
    : 1440;
}
