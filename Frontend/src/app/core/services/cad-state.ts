import { computed, Injectable, signal } from "@angular/core";

import type { CadDrawingLayer } from "../models/cad-drawing";

export type CadLayerId = string;

export type ViewerTool = "select" | "pan" | "measure" | "area" | "angle";

export interface CadCursorPosition {
  x: number;
  y: number;
}

export interface CadLayer {
  id: CadLayerId;
  name: string;
  color: string;
  visible: boolean;
  entityCount: number;
}

export interface CadEntityProperty {
  label: string;
  value: string;
}

export interface CadEntity {
  id: string;
  name: string;
  type: string;
  layerId: CadLayerId;
  layerName: string;
  color: string;
  properties: CadEntityProperty[];
}

const DEMO_LAYERS: ReadonlyArray<CadLayer> = [
  {
    id: "walls",
    name: "Duvarlar",
    color: "#e2e8f0",
    visible: true,
    entityCount: 10,
  },
  {
    id: "openings",
    name: "Kapı ve Pencereler",
    color: "#38bdf8",
    visible: true,
    entityCount: 7,
  },
  {
    id: "furniture",
    name: "Mobilyalar",
    color: "#fbbf24",
    visible: true,
    entityCount: 12,
  },
  {
    id: "electrical",
    name: "Elektrik",
    color: "#f472b6",
    visible: true,
    entityCount: 6,
  },
  {
    id: "labels",
    name: "Mahal İsimleri",
    color: "#a7f3d0",
    visible: true,
    entityCount: 6,
  },
];

function createDemoLayers(): CadLayer[] {
  return DEMO_LAYERS.map((layer) => ({
    ...layer,
  }));
}

@Injectable({
  providedIn: "root",
})
export class CadStateService {
  readonly layers = signal<CadLayer[]>(createDemoLayers());

  readonly selectedEntity = signal<CadEntity | null>(null);

  /**
   * Viewer ilk açıldığında varsayılan araç Kaydır'dır.
   */
  readonly activeTool = signal<ViewerTool>("pan");

  readonly zoom = signal(1);

  readonly panX = signal(0);

  readonly panY = signal(0);

  readonly layersCollapsed = signal(false);

  readonly mobileSidePanel = signal<"layers" | "properties" | null>(null);

  /**
   * Kayıtlı görünüm yüklenirken viewport'un
   * otomatik sığdırmasını engeller.
   */
  readonly viewRestorePending = signal(false);

  /**
   * Yüklenen mevcut çizimin otomatik sığdırılıp
   * sığdırılmayacağını sabitler.
   */
  readonly shouldAutoFitDrawing = signal(true);

  readonly cursorPosition = signal<CadCursorPosition>({
    x: 0,
    y: 0,
  });

  readonly viewResetVersion = signal(0);

  private readonly layerVisibilityById = computed(
    () =>
      new Map<CadLayerId, boolean>(
        this.layers().map((layer) => [layer.id, layer.visible]),
      ),
  );

  readonly zoomPercent = computed(() => Math.round(this.zoom() * 100));

  readonly totalEntityCount = computed(() =>
    this.layers().reduce((total, layer) => total + layer.entityCount, 0),
  );

  readonly visibleLayerCount = computed(
    () => this.layers().filter((layer) => layer.visible).length,
  );

  readonly hiddenLayerCount = computed(
    () => this.layers().length - this.visibleLayerCount(),
  );

  readonly allLayersVisible = computed(() => {
    const layers = this.layers();

    return layers.length > 0 && layers.every((layer) => layer.visible);
  });

  readonly allLayersHidden = computed(() => {
    const layers = this.layers();

    return layers.length > 0 && layers.every((layer) => !layer.visible);
  });

  toggleLayer(layerId: CadLayerId): void {
    this.layers.update((layers) =>
      layers.map((layer) =>
        layer.id === layerId
          ? {
              ...layer,
              visible: !layer.visible,
            }
          : layer,
      ),
    );

    const selectedEntity = this.selectedEntity();

    if (selectedEntity?.layerId === layerId && !this.isLayerVisible(layerId)) {
      this.clearSelectedEntity();
    }
  }

  setAllLayersVisibility(visible: boolean): void {
    this.layers.update((layers) =>
      layers.map((layer) => ({
        ...layer,
        visible,
      })),
    );

    if (!visible) {
      this.clearSelectedEntity();
    }
  }

  showAllLayers(): void {
    this.setAllLayersVisibility(true);
  }

  hideAllLayers(): void {
    this.setAllLayersVisibility(false);
  }

  isLayerVisible(layerId: CadLayerId): boolean {
    return this.layerVisibilityById().get(layerId) ?? false;
  }

  selectEntity(entity: CadEntity): void {
    this.selectedEntity.set(entity);
  }

  clearSelectedEntity(): void {
    this.selectedEntity.set(null);
  }

  setActiveTool(tool: ViewerTool): void {
    this.activeTool.set(tool);
  }

  setZoom(value: number): void {
    const limitedZoom = Math.min(Math.max(value, 0.05), 2000);

    this.zoom.set(limitedZoom);
  }

  setPan(x: number, y: number): void {
    this.panX.set(Number.isFinite(x) ? x : 0);
    this.panY.set(Number.isFinite(y) ? y : 0);
  }

  setLayersCollapsed(collapsed: boolean): void {
    this.layersCollapsed.set(collapsed);
  }

  setMobileSidePanel(panel: "layers" | "properties" | null): void {
    this.mobileSidePanel.set(panel);
  }

  prepareViewRestore(): void {
    this.viewRestorePending.set(true);
  }

  completeViewRestore(): void {
    this.viewRestorePending.set(false);
  }

  layerVisibilitySnapshot(): Record<string, boolean> {
    return Object.fromEntries(
      this.layers().map((layer) => [layer.id, layer.visible]),
    );
  }

  restoreLayerVisibility(visibility: Readonly<Record<string, boolean>>): void {
    this.layers.update((layers) =>
      layers.map((layer) => ({
        ...layer,
        visible: visibility[layer.id] ?? layer.visible,
      })),
    );
  }

  setCursorPosition(x: number, y: number): void {
    this.cursorPosition.set({
      x: Math.round(x),
      y: Math.round(y),
    });
  }

  loadDrawingLayers(drawingLayers: CadDrawingLayer[]): void {
    /*
     * Restore bayrağı daha sonra kapansa bile bu çizime ait
     * karar değişmemeli.
     *
     * Aksi halde gecikmeli Angular effect'i kayıtlı zoom/pan
     * değerini ezebilir.
     */
    this.shouldAutoFitDrawing.set(!this.viewRestorePending());

    this.layers.set(
      drawingLayers.map((layer) => ({
        id: layer.name,
        name: layer.name,
        color: layer.color,
        visible: layer.visible,
        entityCount: layer.entityCount,
      })),
    );

    /*
     * Yeni çizim yüklenirken önceki seçili nesneyi temizle.
     */
    this.clearSelectedEntity();

    /*
     * DWG/DXF açıldıktan sonra varsayılan araç Kaydır olsun.
     */
    this.setActiveTool("pan");

    this.resetViewState();
  }

  resetToDemoDrawing(): void {
    this.shouldAutoFitDrawing.set(true);

    this.layers.set(createDemoLayers());

    this.clearSelectedEntity();

    /*
     * Demo/reset sonrasında da Seç yerine Kaydır aktif olsun.
     */
    this.setActiveTool("pan");

    this.resetViewState();
  }

  private resetViewState(): void {
    /*
     * Görünümü başlangıç değerlerine getir.
     *
     * activeTool burada değiştirilmez.
     * Böylece loadDrawingLayers() veya resetToDemoDrawing()
     * tarafından seçilen "pan" korunur.
     */
    this.zoom.set(1);

    this.setPan(0, 0);

    this.layersCollapsed.set(false);

    this.mobileSidePanel.set(null);

    this.cursorPosition.set({
      x: 0,
      y: 0,
    });

    this.viewResetVersion.update((version) => version + 1);
  }
}
