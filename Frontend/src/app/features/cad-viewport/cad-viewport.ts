import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  inject,
  input,
  NgZone,
  OnDestroy,
  signal,
  ViewChild,
} from "@angular/core";

import {
  CadEntity,
  CadStateService,
  ViewerTool,
} from "../../core/services/cad-state";

import { CadFileService } from "../../core/services/cad-file";

import { CadExportService } from "../../core/services/cad-export";

import {
  MeasurementHistoryService,
  type MeasurementKind,
  type SavedMeasurement,
} from "../../core/services/measurement-history";

import {
  CadRenderOptimizerService,
  type CadOptimizedScene,
} from "../../core/services/cad-render-optimizer";

import { MeasurementPanel } from "../measurement-panel/measurement-panel";
import { MaterialPanel } from "../material-panel/material-panel";
import { MaterialEstimateService } from "../../core/services/material-estimate";

import type {
  CadArcEntity,
  CadDrawing,
  CadDrawingEntity,
  CadEllipseEntity,
  CadHatchEntity,
  CadPreparedFillBatch,
  CadPreparedStrokeBatch,
  CadPolylineEntity,
  CadSplineEntity,
  CadTextEntity,
} from "../../core/models/cad-drawing";

interface DragStart {
  clientX: number;
  clientY: number;
  panX: number;
  panY: number;
}

interface CadPoint {
  x: number;
  y: number;
}

type SnapTargetType = "endpoint" | "vertex" | "center" | "insertion";

interface SnapTarget extends CadPoint {
  type: SnapTargetType;
  label: string;
  closesArea?: boolean;
}

interface ImportedDrawingView {
  scale: number;
  translateX: number;
  translateY: number;
  transform: string;
}

interface AngleGeometry {
  vertex: CadPoint;
  startAngle: number;
  sweepAngle: number;
}

interface TextBlockMetrics {
  lines: readonly string[];
  lineHeight: number;
  width: number;
  height: number;
  x: number;
  y: number;
  firstBaselineY: number;
  padding: number;
}

interface PendingPointerMove {
  svg: SVGSVGElement;
  clientX: number;
  clientY: number;
}

interface TouchPointerPosition {
  clientX: number;
  clientY: number;
}

interface PinchGestureState {
  startDistance: number;
  startZoom: number;
  anchorDrawingPoint: CadPoint;
}

interface PendingWheelZoom {
  svg: SVGSVGElement;
  clientX: number;
  clientY: number;
  factor: number;
}

interface SnapSpatialIndex {
  cellSize: number;
  cells: ReadonlyMap<string, readonly SnapTarget[]>;
}

const SNAP_GRID_CELL_SIZE = 32;
const LARGE_DRAWING_ENTITY_LIMIT = 1_500;
const OPTIMIZED_RENDER_ENTITY_LIMIT = 350;
const MIN_VISIBLE_TEXT_HEIGHT = 0.75;

@Component({
  selector: "app-cad-viewport",
  imports: [MeasurementPanel, MaterialPanel],
  templateUrl: "./cad-viewport.html",
  styleUrl: "./cad-viewport.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CadViewport implements AfterViewInit, OnDestroy {
  readonly readOnly = input(false);
  readonly allowMeasurements = input(false);
  readonly canMeasure = computed(
    () => !this.readOnly() || this.allowMeasurements(),
  );

  @ViewChild("viewportRoot", { read: ElementRef })
  private viewportRoot?: ElementRef<HTMLElement>;

  @ViewChild("drawingCanvas", { read: ElementRef })
  private drawingCanvas?: ElementRef<SVGSVGElement>;

  readonly cadState = inject(CadStateService);
  readonly cadFile = inject(CadFileService);
  readonly cadExport = inject(CadExportService);
  readonly measurementHistory = inject(MeasurementHistoryService);
  readonly materialEstimate = inject(MaterialEstimateService);
  private readonly renderOptimizer = inject(CadRenderOptimizerService);
  private readonly ngZone = inject(NgZone);

  readonly activeTool = this.cadState.activeTool;
  readonly zoom = this.cadState.zoom;

  readonly selectedEntity = computed(() =>
    this.cadState.selectedEntity(),
  );

  readonly showPropertiesPanel = computed(
    () =>
      this.selectedEntity() !== null &&
      !this.materialEstimate.isPanelOpen(),
  );

  readonly panX = this.cadState.panX;
  readonly panY = this.cadState.panY;
  readonly isPanning = signal(false);
  readonly isFullscreen = signal(false);
  readonly mobileSidePanel = this.cadState.mobileSidePanel;
  readonly layersCollapsed = this.cadState.layersCollapsed;

  readonly measureStart = signal<CadPoint | null>(null);
  readonly measureEnd = signal<CadPoint | null>(null);
  readonly measurePreview = signal<CadPoint | null>(null);

  readonly areaPoints = signal<CadPoint[]>([]);
  readonly areaPreview = signal<CadPoint | null>(null);
  readonly isAreaComplete = signal(false);

  readonly anglePoints = signal<CadPoint[]>([]);
  readonly anglePreview = signal<CadPoint | null>(null);
  readonly isAngleComplete = computed(() => this.anglePoints().length === 3);

  readonly activeSnapTarget = signal<SnapTarget | null>(null);

  readonly activeMeasurementKind = computed<MeasurementKind | null>(() => {
    switch (this.activeTool()) {
      case "measure":
        return "distance";
      case "area":
        return "area";
      case "angle":
        return "angle";
      default:
        return null;
    }
  });

  readonly measurementNamePlaceholder = computed(() => {
    const kind = this.activeMeasurementKind();
    return kind ? this.measurementHistory.suggestedName(kind) : "";
  });

  readonly pendingMeasurementRenameId = signal<string | null>(null);
  readonly pendingMeasurementName = signal("");
  readonly pendingMeasurementRename = computed<SavedMeasurement | null>(() => {
    const id = this.pendingMeasurementRenameId();

    if (!id) {
      return null;
    }

    return (
      this.measurementHistory.measurements().find(
        (measurement) => measurement.id === id,
      ) ?? null
    );
  });

  private dragStart: DragStart | null = null;
  private livePanX = 0;
  private livePanY = 0;
  private pendingPointerMove: PendingPointerMove | null = null;
  private pointerMoveFrameId: number | null = null;
  private pendingWheelZoom: PendingWheelZoom | null = null;
  private wheelFrameId: number | null = null;
  private lastLoadedDrawing: CadDrawing | null = null;

  /*
   * Dokunmatik CAD kullanımı:
   * - Tek parmak, Kaydır aracı açıkken mevcut pan davranışını sürdürür.
   * - İki parmak, aktif araç ne olursa olsun pinch zoom + iki parmakla taşıma yapar.
   * Mouse davranışına dokunulmaz.
   */
  private readonly touchPointers = new Map<number, TouchPointerPosition>();
  private pinchGesture: PinchGestureState | null = null;
  private suppressCanvasClickUntil = 0;

  private readonly nativePointerMoveListener = (event: PointerEvent): void => {
    this.onPointerMove(event);
  };

  private readonly nativeWheelListener = (event: WheelEvent): void => {
    this.onWheel(event);
  };

  private readonly polylinePointsCache = new WeakMap<
    CadPolylineEntity,
    string
  >();
  private readonly polylineWidthPathCache = new WeakMap<
    CadPolylineEntity,
    string
  >();
  private readonly curvePointsCache = new WeakMap<
    CadEllipseEntity | CadSplineEntity,
    string
  >();
  private readonly splinePathCache = new WeakMap<CadSplineEntity, string>();
  private readonly hatchPathCache = new WeakMap<CadHatchEntity, string>();
  private readonly hatchPatternIdCache = new WeakMap<CadHatchEntity, string>();
  private readonly arcPathCache = new WeakMap<CadArcEntity, string>();
  private readonly entityStrokeWidthCache = new WeakMap<
    CadDrawingEntity,
    number
  >();
  private readonly entityStrokeDashArrayCache = new WeakMap<
    CadDrawingEntity,
    string | null
  >();
  private readonly textTransformCache = new WeakMap<CadTextEntity, string>();
  private readonly textGlyphTransformCache = new WeakMap<
    CadTextEntity,
    string | null
  >();
  private readonly textBlockMetricsCache = new WeakMap<
    CadTextEntity,
    TextBlockMetrics
  >();
  private readonly detailBoundsCache = new WeakMap<
    CadDrawingEntity,
    { minX: number; minY: number; maxX: number; maxY: number }
  >();

  constructor() {
    this.cadState.setActiveTool("pan");

    effect(() => {
      this.cadState.viewResetVersion();

      this.isPanning.set(false);

      this.measureStart.set(null);
      this.measureEnd.set(null);
      this.measurePreview.set(null);

      this.areaPoints.set([]);
      this.areaPreview.set(null);
      this.isAreaComplete.set(false);

      this.anglePoints.set([]);
      this.anglePreview.set(null);

      this.activeSnapTarget.set(null);

      this.dragStart = null;
      this.livePanX = 0;
      this.livePanY = 0;
      this.cancelPendingPointerMove();
      this.cancelPendingWheelZoom();
      this.touchPointers.clear();
      this.pinchGesture = null;
      this.suppressCanvasClickUntil = 0;
    });

    effect(() => {
      const drawing = this.cadFile.drawing();

      if (!drawing) {
        this.lastLoadedDrawing = null;
        return;
      }

      if (drawing === this.lastLoadedDrawing) {
        return;
      }

      this.lastLoadedDrawing = drawing;

      /*
       * Her yeni / yeniden açılan CAD çiziminde varsayılan araç Kaydır olsun.
       * Project/session state daha sonra yüklenmiş olsa bile çizim hazır olduğunda
       * pan aracını tekrar aktif ederek toolbar seçimini kesinleştirir.
       */
      this.cadState.setActiveTool("pan");

      const hasExistingViewport =
        Math.abs(this.zoom() - 1) > 0.000001 ||
        Math.abs(this.panX()) > 0.000001 ||
        Math.abs(this.panY()) > 0.000001;

      if (this.cadState.shouldAutoFitDrawing() && !hasExistingViewport) {
        queueMicrotask(() => this.fitDrawing());
      }
    });

  }

  ngAfterViewInit(): void {
    const svg = this.drawingCanvas?.nativeElement;

    if (!svg) {
      return;
    }

    this.ngZone.runOutsideAngular(() => {
      svg.addEventListener("pointermove", this.nativePointerMoveListener, {
        passive: true,
      });
      svg.addEventListener("wheel", this.nativeWheelListener, {
        passive: false,
      });
    });
  }

  ngOnDestroy(): void {
    const svg = this.drawingCanvas?.nativeElement;

    if (svg) {
      svg.removeEventListener("pointermove", this.nativePointerMoveListener);
      svg.removeEventListener("wheel", this.nativeWheelListener);
    }

    this.cancelPendingPointerMove();
    this.cancelPendingWheelZoom();
    this.touchPointers.clear();
    this.pinchGesture = null;

  }

  readonly selectableEntities: Record<string, CadEntity> = {
    "outer-wall": {
      id: "WALL-001",
      name: "Dış Duvar",
      type: "Dikdörtgen",
      layerId: "walls",
      layerName: "Duvarlar",
      color: "#e2e8f0",
      properties: [
        { label: "Başlangıç X", value: "100 mm" },
        { label: "Başlangıç Y", value: "80 mm" },
        { label: "Genişlik", value: "800 mm" },
        { label: "Yükseklik", value: "440 mm" },
      ],
    },

    "meeting-table": {
      id: "FURN-001",
      name: "Toplantı Masası",
      type: "Dikdörtgen",
      layerId: "furniture",
      layerName: "Mobilyalar",
      color: "#fbbf24",
      properties: [
        { label: "Başlangıç X", value: "170 mm" },
        { label: "Başlangıç Y", value: "150 mm" },
        { label: "Genişlik", value: "190 mm" },
        { label: "Yükseklik", value: "80 mm" },
      ],
    },

    "office-desk": {
      id: "FURN-002",
      name: "Ofis Masası",
      type: "Dikdörtgen",
      layerId: "furniture",
      layerName: "Mobilyalar",
      color: "#fbbf24",
      properties: [
        { label: "Başlangıç X", value: "510 mm" },
        { label: "Başlangıç Y", value: "145 mm" },
        { label: "Genişlik", value: "115 mm" },
        { label: "Yükseklik", value: "55 mm" },
      ],
    },

    outlet: {
      id: "ELEC-001",
      name: "Elektrik Prizi",
      type: "Daire",
      layerId: "electrical",
      layerName: "Elektrik",
      color: "#f472b6",
      properties: [
        { label: "Merkez X", value: "140 mm" },
        { label: "Merkez Y", value: "310 mm" },
        { label: "Yarıçap", value: "8 mm" },
      ],
    },

    "meeting-label": {
      id: "TEXT-001",
      name: "Toplantı Odası Yazısı",
      type: "Metin",
      layerId: "labels",
      layerName: "Mahal İsimleri",
      color: "#a7f3d0",
      properties: [
        { label: "Konum X", value: "190 mm" },
        { label: "Konum Y", value: "330 mm" },
        { label: "Metin", value: "TOPLANTI ODASI" },
      ],
    },
  };

  readonly zoomPercent = this.cadState.zoomPercent;

  readonly drawingTransform = computed(() =>
    this.createDrawingTransform(this.panX(), this.panY(), this.zoom()),
  );

  readonly isLargeDrawing = computed(() => {
    const drawing = this.cadFile.drawing();
    return (
      (drawing?.totalEntityCount ?? drawing?.entities.length ?? 0) >=
      LARGE_DRAWING_ENTITY_LIMIT
    );
  });

  readonly optimizedScene = computed<CadOptimizedScene | null>(() => {
    const drawing = this.cadFile.drawing();

    if (
      !drawing ||
      (!drawing.preparedRenderScene &&
        drawing.entities.length < OPTIMIZED_RENDER_ENTITY_LIMIT)
    ) {
      return null;
    }

    return this.renderOptimizer.buildScene(drawing);
  });

  readonly useOptimizedRenderer = computed(
    () => this.optimizedScene() !== null,
  );

  readonly importedRenderEntities = computed<readonly CadDrawingEntity[]>(
    () => {
      const scene = this.optimizedScene();

      return scene?.detailEntities ?? this.cadFile.drawing()?.entities ?? [];
    },
  );

  readonly importedEntityById = computed(
    () =>
      new Map(
        this.importedRenderEntities().map(
          (entity) => [entity.id, entity] as const,
        ),
      ),
  );

  readonly selectedOptimizedEntity = computed<{
    entity: CadDrawingEntity;
    path: string;
  } | null>(() => {
    const scene = this.optimizedScene();
    const drawing = this.cadFile.drawing();
    const selectedId = this.cadState.selectedEntity()?.id;

    if (!scene || !drawing || !selectedId) {
      return null;
    }

    const entity = this.importedEntityById().get(selectedId);
    const path = entity ? this.renderOptimizer.entityPath(entity) : null;

    return entity && path ? { entity, path } : null;
  });

  readonly importedDrawingView = computed<ImportedDrawingView>(() => {
    const drawing = this.cadFile.drawing();

    if (!drawing) {
      return {
        scale: 1,
        translateX: 0,
        translateY: 0,
        transform: "",
      };
    }

    const padding = 60;
    const availableWidth = 1000 - padding * 2;
    const availableHeight = 600 - padding * 2;

    const scale = Math.min(
      availableWidth / drawing.bounds.width,
      availableHeight / drawing.bounds.height,
    );

    const drawingWidth = drawing.bounds.width * scale;
    const drawingHeight = drawing.bounds.height * scale;

    const targetX = (1000 - drawingWidth) / 2;
    const targetY = (600 - drawingHeight) / 2;

    const translateX = targetX - drawing.bounds.minX * scale;

    const translateY = targetY + drawing.bounds.maxY * scale;

    return {
      scale,
      translateX,
      translateY,
      transform:
        `matrix(${scale} 0 0 ${-scale} ` + `${translateX} ${translateY})`,
    };
  });

  readonly importedDrawingTransform = computed(
    () => this.importedDrawingView().transform,
  );

  readonly visibleCadBounds = computed(() => {
    const drawing = this.cadFile.drawing();

    if (!drawing) {
      return null;
    }

    const view = this.importedDrawingView();
    const zoom = Math.max(this.zoom(), 0.000001);
    const toDrawingPoint = (x: number, y: number): CadPoint => ({
      x: 500 + (x - this.panX() - 500) / zoom,
      y: 300 + (y - this.panY() - 300) / zoom,
    });
    const corners = [
      toDrawingPoint(0, 0),
      toDrawingPoint(1000, 0),
      toDrawingPoint(1000, 600),
      toDrawingPoint(0, 600),
    ].map((point) => ({
      x: (point.x - view.translateX) / view.scale,
      y: (view.translateY - point.y) / view.scale,
    }));
    const margin = 80 / Math.max(view.scale * zoom, 0.000001);

    return {
      minX: Math.min(...corners.map((point) => point.x)) - margin,
      minY: Math.min(...corners.map((point) => point.y)) - margin,
      maxX: Math.max(...corners.map((point) => point.x)) + margin,
      maxY: Math.max(...corners.map((point) => point.y)) + margin,
    };
  });

  readonly visibleStrokeBatches = computed<readonly CadPreparedStrokeBatch[]>(
    () => {
      const scene = this.optimizedScene();
      const visibleBounds = this.visibleCadBounds();

      if (!scene || !visibleBounds) return [];
      return scene.batches.filter(
        (batch) =>
          this.cadState.isLayerVisible(batch.layerName) &&
          (!batch.bounds || this.boundsIntersect(batch.bounds, visibleBounds)),
      );
    },
  );

  readonly visibleFillBatches = computed<readonly CadPreparedFillBatch[]>(
    () => {
      const scene = this.optimizedScene();
      const visibleBounds = this.visibleCadBounds();

      if (!scene || !visibleBounds) return [];
      return scene.fillBatches.filter(
        (batch) =>
          this.cadState.isLayerVisible(batch.layerName) &&
          (!batch.bounds || this.boundsIntersect(batch.bounds, visibleBounds)),
      );
    },
  );

  readonly visibleMaskBatches = computed<readonly CadPreparedFillBatch[]>(
    () => {
      const scene = this.optimizedScene();
      const visibleBounds = this.visibleCadBounds();

      if (!scene || !visibleBounds) return [];
      return scene.maskBatches.filter(
        (batch) =>
          this.cadState.isLayerVisible(batch.layerName) &&
          (!batch.bounds || this.boundsIntersect(batch.bounds, visibleBounds)),
      );
    },
  );

  /**
   * Binlerce küçük metni aynı anda DOM'a eklemek yerine yalnız ekranda ve
   * okunabilir ölçekte olan ayrıntıları üretir. Yakınlaştırıldıkça ayrıntılar
   * otomatik olarak geri gelir; çizim verisi kaybolmaz.
   */
  readonly visibleImportedRenderEntities = computed<
    readonly CadDrawingEntity[]
  >(() => {
    const bounds = this.visibleCadBounds();
    const drawing = this.cadFile.drawing();
    const scene = this.optimizedScene();
    const entities =
      scene && bounds
        ? this.renderOptimizer.findVisibleDetailEntities(
            scene,
            bounds,
            (layerName) => this.cadState.isLayerVisible(layerName),
          )
        : this.importedRenderEntities();

    if (!bounds || !drawing) {
      return entities;
    }

    const displayScale = this.importedDrawingView().scale * this.zoom();
    const totalEntityCount =
      drawing.totalEntityCount ?? drawing.entities.length;
    const baseLimit =
      totalEntityCount >= 100_000
        ? 650
        : totalEntityCount >= 24_000
          ? 950
          : 1_800;
    const zoomBonus = Math.min(
      Math.max(Math.log2(Math.max(this.zoom(), 1)), 0),
      3,
    );
    const renderLimit = Math.round(baseLimit * (1 + zoomBonus * 0.28));
    const visible: CadDrawingEntity[] = [];

    for (const entity of entities) {
      if (!this.cadState.isLayerVisible(entity.layerName)) {
        continue;
      }

      if (entity.type === "text") {
        if (entity.height * displayScale < MIN_VISIBLE_TEXT_HEIGHT) {
          continue;
        }
      }

      const entityBounds = this.detailEntityBounds(entity);

      if (entityBounds && !this.boundsIntersect(entityBounds, bounds)) {
        continue;
      }

      visible.push(entity);
    }

    if (visible.length <= renderLimit) {
      return visible;
    }

    return visible
      .sort(
        (first, second) =>
          this.detailRenderPriority(second) - this.detailRenderPriority(first),
      )
      .slice(0, renderLimit);
  });

  readonly renderHatchEntities = computed<readonly CadHatchEntity[]>(() =>
    this.visibleImportedRenderEntities().filter(
      (entity): entity is CadHatchEntity => entity.type === "hatch",
    ),
  );

  readonly snapCandidates = computed<SnapTarget[]>(() => {
    const drawing = this.cadFile.drawing();
    const candidates: SnapTarget[] = [];

    if (
      this.activeTool() !== "measure" &&
      this.activeTool() !== "area" &&
      this.activeTool() !== "angle"
    ) {
      return candidates;
    }

    if (drawing) {
      const view = this.importedDrawingView();

      const addCandidate = (
        point: CadPoint,
        type: SnapTargetType,
        label: string,
      ): void => {
        candidates.push({
          x: point.x * view.scale + view.translateX,
          y: view.translateY - point.y * view.scale,
          type,
          label,
        });
      };

      // Snap yalnızca o anda ekranda çizilen ayrıntılardan üretilir. Yüz
      // binlerce kaynak nesneyi her pointer hareketinde taramak yerine Worker
      // batch'leri çizimde kalır, etkileşim dizini ise küçük ve güncel tutulur.
      for (const entity of this.visibleImportedRenderEntities()) {
        if (!this.cadState.isLayerVisible(entity.layerName)) {
          continue;
        }

        switch (entity.type) {
          case "line":
            addCandidate(entity.start, "endpoint", "Uç nokta");
            addCandidate(entity.end, "endpoint", "Uç nokta");
            break;

          case "polyline":
            entity.points.forEach((point) =>
              addCandidate(point, "vertex", "Köşe"),
            );
            break;

          case "circle":
            addCandidate(entity.center, "center", "Merkez");
            break;

          case "arc":
            addCandidate(
              {
                x:
                  entity.center.x + entity.radius * Math.cos(entity.startAngle),
                y:
                  entity.center.y + entity.radius * Math.sin(entity.startAngle),
              },
              "endpoint",
              "Yay ucu",
            );

            addCandidate(
              {
                x: entity.center.x + entity.radius * Math.cos(entity.endAngle),
                y: entity.center.y + entity.radius * Math.sin(entity.endAngle),
              },
              "endpoint",
              "Yay ucu",
            );

            addCandidate(entity.center, "center", "Merkez");
            break;

          case "point":
            addCandidate(entity.position, "vertex", "Nokta");
            break;

          case "ellipse": {
            addCandidate(entity.center, "center", "Elips merkezi");

            if (entity.closed) {
              const minorAxisVector = {
                x: -entity.majorAxisVector.y * entity.axisRatio,
                y: entity.majorAxisVector.x * entity.axisRatio,
              };

              addCandidate(
                {
                  x: entity.center.x + entity.majorAxisVector.x,
                  y: entity.center.y + entity.majorAxisVector.y,
                },
                "vertex",
                "Elips ekseni",
              );

              addCandidate(
                {
                  x: entity.center.x - entity.majorAxisVector.x,
                  y: entity.center.y - entity.majorAxisVector.y,
                },
                "vertex",
                "Elips ekseni",
              );

              addCandidate(
                {
                  x: entity.center.x + minorAxisVector.x,
                  y: entity.center.y + minorAxisVector.y,
                },
                "vertex",
                "Elips ekseni",
              );

              addCandidate(
                {
                  x: entity.center.x - minorAxisVector.x,
                  y: entity.center.y - minorAxisVector.y,
                },
                "vertex",
                "Elips ekseni",
              );
            } else {
              const firstPoint = entity.points[0];
              const lastPoint = entity.points[entity.points.length - 1];

              if (firstPoint) {
                addCandidate(firstPoint, "endpoint", "Elips ucu");
              }

              if (lastPoint) {
                addCandidate(lastPoint, "endpoint", "Elips ucu");
              }
            }

            break;
          }

          case "spline": {
            const firstPoint = entity.points[0];
            const lastPoint = entity.points[entity.points.length - 1];

            if (firstPoint) {
              addCandidate(firstPoint, "endpoint", "Spline ucu");
            }

            if (!entity.closed && lastPoint) {
              addCandidate(lastPoint, "endpoint", "Spline ucu");
            }

            break;
          }

          case "hatch":
            for (const loop of entity.loops) {
              const step = Math.max(1, Math.ceil(loop.points.length / 64));

              for (let index = 0; index < loop.points.length; index += step) {
                addCandidate(loop.points[index], "vertex", "Tarama sınırı");
              }
            }

            break;

          case "text":
            addCandidate(entity.position, "insertion", "Ekleme noktası");
            break;
        }
      }
    }

    const areaPoints = this.areaPoints();

    if (
      this.activeTool() === "area" &&
      !this.isAreaComplete() &&
      areaPoints.length >= 3
    ) {
      candidates.push({
        ...areaPoints[0],
        type: "vertex",
        label: "Alanı kapat",
        closesArea: true,
      });
    }

    return candidates;
  });

  readonly snapSpatialIndex = computed<SnapSpatialIndex>(() => {
    const cells = new Map<string, SnapTarget[]>();

    for (const candidate of this.snapCandidates()) {
      const column = Math.floor(candidate.x / SNAP_GRID_CELL_SIZE);
      const row = Math.floor(candidate.y / SNAP_GRID_CELL_SIZE);
      const key = this.snapCellKey(column, row);
      const cell = cells.get(key);

      if (cell) {
        cell.push(candidate);
      } else {
        cells.set(key, [candidate]);
      }
    }

    return {
      cellSize: SNAP_GRID_CELL_SIZE,
      cells,
    };
  });

  readonly snapMarkerPosition = computed(() => {
    const target = this.activeSnapTarget();

    if (!target) {
      return null;
    }

    return {
      x: 500 + (target.x - 500) * this.zoom() + this.panX(),
      y: 300 + (target.y - 300) * this.zoom() + this.panY(),
      type: target.type,
      label: target.label,
    };
  });

  readonly measurementEndPoint = computed(
    () => this.measureEnd() ?? this.measurePreview(),
  );

  readonly measurementDistance = computed(() => {
    const start = this.measureStart();
    const end = this.measurementEndPoint();

    if (!start || !end) {
      return null;
    }

    const distanceInViewport = Math.hypot(end.x - start.x, end.y - start.y);

    if (!this.cadFile.drawing()) {
      return distanceInViewport;
    }

    return distanceInViewport / this.importedDrawingView().scale;
  });

  readonly measurementMidX = computed(() => {
    const start = this.measureStart();
    const end = this.measurementEndPoint();

    if (!start || !end) {
      return 0;
    }

    return (start.x + end.x) / 2;
  });

  readonly measurementMidY = computed(() => {
    const start = this.measureStart();
    const end = this.measurementEndPoint();

    if (!start || !end) {
      return 0;
    }

    return (start.y + end.y) / 2;
  });

  readonly measurementLabel = computed(() => {
    const distance = this.measurementDistance();

    if (distance === null) {
      return "";
    }

    return this.formatLengthForDisplay(distance);
  });

  readonly areaDisplayPoints = computed<CadPoint[]>(() => {
    const points = this.areaPoints();
    const preview = this.areaPreview();

    if (this.isAreaComplete() || !preview || points.length === 0) {
      return points;
    }

    return [...points, preview];
  });

  readonly areaPointsAttribute = computed(() =>
    this.areaDisplayPoints()
      .map((point) => `${point.x},${point.y}`)
      .join(" "),
  );

  readonly measuredArea = computed<number | null>(() => {
    const points = this.areaPoints();

    if (!this.isAreaComplete() || points.length < 3) {
      return null;
    }

    let twiceArea = 0;

    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const next = points[(index + 1) % points.length];

      twiceArea += current.x * next.y - next.x * current.y;
    }

    const drawingScale = this.cadFile.drawing()
      ? this.importedDrawingView().scale
      : 1;

    return Math.abs(twiceArea) / 2 / (drawingScale * drawingScale);
  });

  readonly measuredPerimeter = computed<number | null>(() => {
    const points = this.areaPoints();

    if (!this.isAreaComplete() || points.length < 3) {
      return null;
    }

    let perimeterInViewport = 0;

    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const next = points[(index + 1) % points.length];

      perimeterInViewport += Math.hypot(next.x - current.x, next.y - current.y);
    }

    const drawingScale = this.cadFile.drawing()
      ? this.importedDrawingView().scale
      : 1;

    return perimeterInViewport / drawingScale;
  });

  readonly areaLabelPosition = computed<CadPoint>(() => {
    const points = this.areaPoints();

    if (points.length < 3) {
      return {
        x: 0,
        y: 0,
      };
    }

    let crossSum = 0;
    let centroidX = 0;
    let centroidY = 0;

    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const next = points[(index + 1) % points.length];
      const cross = current.x * next.y - next.x * current.y;

      crossSum += cross;
      centroidX += (current.x + next.x) * cross;
      centroidY += (current.y + next.y) * cross;
    }

    if (Math.abs(crossSum) < 0.000001) {
      return {
        x: points.reduce((total, point) => total + point.x, 0) / points.length,
        y: points.reduce((total, point) => total + point.y, 0) / points.length,
      };
    }

    return {
      x: centroidX / (3 * crossSum),
      y: centroidY / (3 * crossSum),
    };
  });

  readonly areaResultScreenPosition = computed<CadPoint>(() => {
    const position = this.areaLabelPosition();

    const screenX = 500 + (position.x - 500) * this.zoom() + this.panX();
    const screenY = 300 + (position.y - 300) * this.zoom() + this.panY();

    return {
      x: Math.min(Math.max(screenX, 95), 905),
      y: Math.min(Math.max(screenY, 30), 570),
    };
  });

  readonly areaLabel = computed(() => {
    const area = this.measuredArea();

    return area === null ? "" : this.formatAreaForDisplay(area);
  });

  readonly perimeterLabel = computed(() => {
    const perimeter = this.measuredPerimeter();

    return perimeter === null ? "" : this.formatLengthForDisplay(perimeter);
  });

  readonly angleDisplayPoints = computed<CadPoint[]>(() => {
    const points = this.anglePoints();
    const preview = this.anglePreview();

    if (this.isAngleComplete() || !preview || points.length === 0) {
      return points;
    }

    return [...points, preview];
  });

  readonly anglePointsAttribute = computed(() =>
    this.angleDisplayPoints()
      .map((point) => `${point.x},${point.y}`)
      .join(" "),
  );

  readonly angleGeometry = computed<AngleGeometry | null>(() => {
    const points = this.angleDisplayPoints();

    if (points.length < 3) {
      return null;
    }

    const firstPoint = points[0];
    const vertex = points[1];
    const thirdPoint = points[2];

    const firstVectorLength = Math.hypot(
      firstPoint.x - vertex.x,
      firstPoint.y - vertex.y,
    );

    const thirdVectorLength = Math.hypot(
      thirdPoint.x - vertex.x,
      thirdPoint.y - vertex.y,
    );

    if (firstVectorLength < 0.000001 || thirdVectorLength < 0.000001) {
      return null;
    }

    const startAngle = Math.atan2(
      firstPoint.y - vertex.y,
      firstPoint.x - vertex.x,
    );
    const endAngle = Math.atan2(
      thirdPoint.y - vertex.y,
      thirdPoint.x - vertex.x,
    );

    let sweepAngle = endAngle - startAngle;

    while (sweepAngle <= -Math.PI) {
      sweepAngle += Math.PI * 2;
    }

    while (sweepAngle > Math.PI) {
      sweepAngle -= Math.PI * 2;
    }

    return {
      vertex,
      startAngle,
      sweepAngle,
    };
  });

  readonly angleArcPath = computed(() => {
    const geometry = this.angleGeometry();

    if (!geometry) {
      return "";
    }

    const radius = 42 / this.zoom();
    const endAngle = geometry.startAngle + geometry.sweepAngle;

    const startX = geometry.vertex.x + Math.cos(geometry.startAngle) * radius;
    const startY = geometry.vertex.y + Math.sin(geometry.startAngle) * radius;

    const endX = geometry.vertex.x + Math.cos(endAngle) * radius;
    const endY = geometry.vertex.y + Math.sin(endAngle) * radius;

    const sweepFlag = geometry.sweepAngle >= 0 ? 1 : 0;

    return [
      `M ${startX} ${startY}`,
      `A ${radius} ${radius} 0 0 ${sweepFlag} ${endX} ${endY}`,
    ].join(" ");
  });

  readonly measuredAngle = computed<number | null>(() => {
    const geometry = this.angleGeometry();

    if (!geometry) {
      return null;
    }

    return Math.abs(geometry.sweepAngle) * (180 / Math.PI);
  });

  readonly angleLabel = computed(() => {
    const angle = this.measuredAngle();

    return angle === null ? "" : `${angle.toFixed(2)}°`;
  });

  readonly angleLabelPosition = computed<CadPoint | null>(() => {
    const geometry = this.angleGeometry();

    if (!geometry) {
      return null;
    }

    const labelAngle = geometry.startAngle + geometry.sweepAngle / 2;
    const labelRadius = 68 / this.zoom();

    return {
      x: geometry.vertex.x + Math.cos(labelAngle) * labelRadius,
      y: geometry.vertex.y + Math.sin(labelAngle) * labelRadius,
    };
  });

  readonly angleResultScreenPosition = computed<CadPoint | null>(() => {
    const position = this.angleLabelPosition();

    if (!position) {
      return null;
    }

    const screenX = 500 + (position.x - 500) * this.zoom() + this.panX();
    const screenY = 300 + (position.y - 300) * this.zoom() + this.panY();

    return {
      x: Math.min(Math.max(screenX, 60), 940),
      y: Math.min(Math.max(screenY, 24), 576),
    };
  });

  @HostListener("window:keydown", ["$event"])
  onWindowKeyDown(event: KeyboardEvent): void {
    if (event.repeat || this.shouldIgnoreKeyboardShortcut(event)) {
      return;
    }

    switch (event.key.toLowerCase()) {
      case "1":
        event.preventDefault();
        this.setTool("pan");
        break;

      case "2":
        event.preventDefault();
        this.setTool("select");
        break;

      case "3":
        event.preventDefault();
        this.setTool("measure");
        break;

      case "4":
        event.preventDefault();
        this.setTool("area");
        break;

      case "5":
        event.preventDefault();
        this.setTool("angle");
        break;

      case "enter":
        if (
          this.activeTool() === "area" &&
          this.areaPoints().length >= 3 &&
          !this.isAreaComplete()
        ) {
          event.preventDefault();
          this.finishAreaMeasurement();
        }
        break;

      case "f":
        event.preventDefault();
        if (event.shiftKey) {
          void this.toggleFullscreen();
        } else {
          this.fitDrawing();
        }
        break;

      case "escape":
        event.preventDefault();
        this.skipPendingMeasurementName();
        this.closeMobileSidePanel();
        if (this.isFullscreen()) {
          void document.exitFullscreen();
        }
        this.clearSelection();
        this.clearMeasurement();
        this.clearAreaMeasurement();
        this.clearAngleMeasurement();
        this.stopPanning();
        break;
    }
  }

  @HostListener("contextmenu", ["$event"])
  onContextMenu(event: MouseEvent): void {
    event.preventDefault();
  }

  @HostListener("document:fullscreenchange")
  onFullscreenChange(): void {
    const isFullscreen =
      document.fullscreenElement === this.viewportRoot?.nativeElement;

    this.isFullscreen.set(isFullscreen);

    if (isFullscreen) {
      this.closeMobileSidePanel();
    }
  }

  setTool(tool: ViewerTool): void {
    if (tool !== this.activeTool() && this.pendingMeasurementRenameId()) {
      this.skipPendingMeasurementName();
    }

    const isMeasurementTool =
      tool === "measure" || tool === "area" || tool === "angle";

    if (
      this.readOnly() &&
      tool !== "select" &&
      tool !== "pan" &&
      !(this.allowMeasurements() && isMeasurementTool)
    ) {
      return;
    }

    this.cadState.setActiveTool(tool);
    this.activeSnapTarget.set(null);

    if (tool !== "pan") {
      this.stopPanning();
    }

    if (tool !== "measure" && this.measureStart() && !this.measureEnd()) {
      this.clearMeasurement();
    }

    if (
      tool !== "area" &&
      this.areaPoints().length > 0 &&
      !this.isAreaComplete()
    ) {
      this.clearAreaMeasurement();
    }

    if (
      tool !== "angle" &&
      this.anglePoints().length > 0 &&
      !this.isAngleComplete()
    ) {
      this.clearAngleMeasurement();
    }
  }

  private openPropertiesPanelOnCompactViewport(): void {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 900px)").matches &&
      !this.materialEstimate.isPanelOpen()
    ) {
      this.cadState.setMobileSidePanel("properties");
    }
  }

  toggleMobileSidePanel(panel: "layers" | "properties"): void {
    this.cadState.setMobileSidePanel(
      this.mobileSidePanel() === panel ? null : panel,
    );
  }

  toggleMaterialPanel(): void {
    const willOpen = !this.materialEstimate.isPanelOpen();

    if (willOpen) {
      this.closeMobileSidePanel();
      this.clearSelection();
    }

    this.materialEstimate.togglePanel();
  }

  toggleLayersPanel(): void {
    const compact = window.matchMedia("(max-width: 900px)").matches;
    const shouldOpen = this.layersCollapsed();

    this.cadState.setLayersCollapsed(!shouldOpen);
    this.cadState.setMobileSidePanel(
      compact && shouldOpen ? "layers" : null,
    );
  }

  closeMobileSidePanel(): void {
    if (this.mobileSidePanel() === "layers") {
      this.cadState.setLayersCollapsed(true);
    }

    this.cadState.setMobileSidePanel(null);
  }


  updateMeasurementDraftName(event: Event): void {
    this.measurementHistory.setDraftName(
      (event.target as HTMLInputElement).value,
    );
  }

  updatePendingMeasurementName(event: Event): void {
    this.pendingMeasurementName.set(
      (event.target as HTMLInputElement).value,
    );
  }

  savePendingMeasurementName(): void {
    const measurement = this.pendingMeasurementRename();

    if (!measurement) {
      this.closePendingMeasurementName();
      return;
    }

    const name = this.pendingMeasurementName().trim();

    if (name) {
      this.measurementHistory.renameMeasurement(measurement.id, name);
    }

    this.closePendingMeasurementName();
  }

  skipPendingMeasurementName(): void {
    this.closePendingMeasurementName();
  }

  measurementKindLabel(kind: MeasurementKind): string {
    return kind === "distance" ? "Mesafe" : kind === "area" ? "Alan" : "Açı";
  }

  measurementToolTitle(kind: MeasurementKind): string {
    return kind === "distance"
      ? "Mesafe ölçümü"
      : kind === "area"
        ? "Alan ölçümü"
        : "Açı ölçümü";
  }

  measurementToolHint(kind: MeasurementKind): string {
    if (kind === "distance") return "Başlangıç ve bitiş noktasını seç";
    if (kind === "area") return "Köşeleri seç · Enter ile tamamla";
    return "Başlangıç, merkez ve bitiş noktasını seç";
  }

  private captureMeasurementIds(): Set<string> {
    return new Set(
      this.measurementHistory.measurements().map((measurement) => measurement.id),
    );
  }

  private openNamePromptForNewMeasurement(previousIds: ReadonlySet<string>): void {
    const measurements = this.measurementHistory.measurements();
    const createdMeasurement =
      measurements.find((measurement) => !previousIds.has(measurement.id)) ??
      measurements[measurements.length - 1] ??
      null;

    if (!createdMeasurement) {
      return;
    }

    this.pendingMeasurementRenameId.set(createdMeasurement.id);
    this.pendingMeasurementName.set("");
  }

  private closePendingMeasurementName(): void {
    this.pendingMeasurementRenameId.set(null);
    this.pendingMeasurementName.set("");
    this.measurementHistory.setDraftName("");
  }

  zoomIn(): void {
    this.cadState.setZoom(this.zoom() + 0.15);
  }

  zoomOut(): void {
    this.cadState.setZoom(this.zoom() - 0.15);
  }

  fitDrawing(): void {
    this.cadState.setZoom(1);
    this.panX.set(0);
    this.panY.set(0);
    this.livePanX = 0;
    this.livePanY = 0;

    this.drawingCanvas?.nativeElement
      .querySelector<SVGGElement>(".drawing")
      ?.setAttribute("transform", this.createDrawingTransform(0, 0, 1));
  }

  async toggleFullscreen(): Promise<void> {
    const root = this.viewportRoot?.nativeElement;

    if (!root) {
      return;
    }

    try {
      this.closeMobileSidePanel();

      if (document.fullscreenElement === root) {
        await document.exitFullscreen();
      } else {
        await root.requestFullscreen({ navigationUI: "hide" });
      }
    } catch (error: unknown) {
      // Fullscreen izin verilmezse viewer çalışmaya devam eder; hata yalnızca konsola yazılır.
      console.warn("Tam ekran görünümü açılamadı.", error);
    }
  }

  async exportPng(element: Element): Promise<void> {
    if (!(element instanceof SVGSVGElement)) {
      this.cadExport.errorMessage.set("SVG çizim alanı bulunamadı.");

      return;
    }

    const sourceFileName =
      this.cadFile.selectedFile()?.name ?? "demo-cizim.dxf";

    // window.open kullanıcı tıklamasının içinde, herhangi bir await işleminden önce
    // çağrılmalı. Aksi halde Chrome bunu popup olarak engelleyebilir.
    const previewWindow = window.open("", "_blank");

    if (!previewWindow) {
      this.cadExport.errorMessage.set(
        "PNG önizlemesi açılamadı. Chrome popup engelini kontrol edin.",
      );

      return;
    }

    try {
      this.renderPngPreview(previewWindow, element, sourceFileName);
    } catch (error: unknown) {
      previewWindow.close();
      console.error("PNG önizlemesi oluşturulamadı.", error);
      this.cadExport.errorMessage.set("PNG önizlemesi oluşturulamadı.");
    }
  }

  private renderPngPreview(
    previewWindow: Window,
    sourceSvg: SVGSVGElement,
    sourceFileName: string,
  ): void {
    const previewDocument = previewWindow.document;
    const pngFileName = this.pngFileName(sourceFileName);

    previewDocument.open();
    previewDocument.write(`<!doctype html>
<html lang="tr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>PNG Önizleme</title>
  </head>
  <body>
    <header id="preview-toolbar">
      <div id="preview-heading">
        <strong>PNG Önizleme</strong>
        <span id="preview-file-name"></span>
      </div>
      <div id="preview-actions">
        <button id="preview-close" type="button">Kapat</button>
        <button id="preview-download" type="button">PNG İndir</button>
      </div>
    </header>
    <main id="preview-stage">
      <div id="preview-sheet"></div>
    </main>
  </body>
</html>`);
    previewDocument.close();

    this.copyViewerStylesToPreview(previewDocument);

    const previewStyle = previewDocument.createElement("style");
    previewStyle.textContent = `
      * { box-sizing: border-box; }
      html, body { margin: 0; min-height: 100%; }
      body {
        min-height: 100vh;
        overflow: hidden;
        color: #f5f5f5;
        background: #0f0f0f;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
          "Segoe UI", sans-serif;
      }
      #preview-toolbar {
        position: relative;
        z-index: 1000;
        height: 64px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 20px;
        padding: 0 20px;
        background: #181818;
        border-bottom: 1px solid #343434;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
      }
      #preview-heading {
        min-width: 0;
        display: grid;
        gap: 3px;
      }
      #preview-heading strong {
        color: #f4f4f4;
        font-size: 13px;
        font-weight: 800;
      }
      #preview-heading span {
        max-width: min(55vw, 680px);
        overflow: hidden;
        color: #8d8d8d;
        font-size: 10px;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #preview-actions {
        flex: 0 0 auto;
        display: flex;
        gap: 8px;
      }
      #preview-actions button {
        min-height: 36px;
        padding: 0 14px;
        color: #dedede;
        background: #282828;
        border: 1px solid #464646;
        border-radius: 7px;
        font: inherit;
        font-size: 11px;
        font-weight: 750;
        cursor: pointer;
      }
      #preview-actions button:hover {
        color: #ffffff;
        background: #343434;
      }
      #preview-download {
        color: #111111 !important;
        background: #f2f2f2 !important;
        border-color: #f2f2f2 !important;
      }
      #preview-download:hover {
        background: #ffffff !important;
      }
      #preview-download:disabled {
        cursor: wait;
        opacity: 0.65;
      }
      #preview-stage {
        height: calc(100vh - 64px);
        display: grid;
        place-items: center;
        overflow: auto;
        padding: 24px;
        background:
          radial-gradient(circle at 50% 0%, rgba(255, 255, 255, 0.04), transparent 40%),
          #101010;
      }
      #preview-sheet {
        width: min(100%, 1600px);
        min-width: 320px;
        aspect-ratio: 5 / 3;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        background: #0f0f0f;
        border: 1px solid #343434;
        border-radius: 8px;
        box-shadow: 0 22px 60px rgba(0, 0, 0, 0.42);
      }
      #preview-sheet > svg {
        display: block !important;
        width: 100% !important;
        height: 100% !important;
        max-width: none !important;
        max-height: none !important;
      }
      @media (max-width: 640px) {
        #preview-toolbar { padding: 0 10px; }
        #preview-heading span { max-width: 38vw; }
        #preview-stage { padding: 10px; }
        #preview-actions button { padding: 0 10px; }
      }
    `;
    previewDocument.head.appendChild(previewStyle);

    const fileNameLabel = previewDocument.getElementById("preview-file-name");
    const sheet = previewDocument.getElementById("preview-sheet");
    const closeButton = previewDocument.getElementById(
      "preview-close",
    ) as HTMLButtonElement | null;
    const downloadButton = previewDocument.getElementById(
      "preview-download",
    ) as HTMLButtonElement | null;

    if (!fileNameLabel || !sheet || !closeButton || !downloadButton) {
      throw new Error("PNG önizleme bileşenleri oluşturulamadı.");
    }

    fileNameLabel.textContent = pngFileName;

    const previewSvg = previewDocument.importNode(sourceSvg, true);
    previewSvg.removeAttribute("width");
    previewSvg.removeAttribute("height");
    previewSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    sheet.appendChild(previewSvg);

    closeButton.addEventListener("click", () => previewWindow.close());

    downloadButton.addEventListener("click", async () => {
      if (downloadButton.disabled) {
        return;
      }

      downloadButton.disabled = true;
      downloadButton.textContent = "PNG hazırlanıyor...";

      try {
        await this.cadExport.exportSvgAsPng(sourceSvg, sourceFileName);
        downloadButton.textContent = "PNG İndirildi";

        previewWindow.setTimeout(() => {
          if (!previewWindow.closed) {
            downloadButton.textContent = "PNG İndir";
            downloadButton.disabled = false;
          }
        }, 1200);
      } catch (error: unknown) {
        console.error("PNG dışa aktarılamadı.", error);
        this.cadExport.errorMessage.set("PNG dışa aktarılamadı.");
        downloadButton.textContent = "Tekrar Dene";
        downloadButton.disabled = false;
      }
    });

    previewWindow.focus();
  }

  private copyViewerStylesToPreview(previewDocument: Document): void {
    for (const styleElement of Array.from(document.querySelectorAll("style"))) {
      const clonedStyle = previewDocument.createElement("style");
      clonedStyle.textContent = styleElement.textContent ?? "";
      previewDocument.head.appendChild(clonedStyle);
    }

    for (const stylesheet of Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    )) {
      if (!stylesheet.href) {
        continue;
      }

      const clonedLink = previewDocument.createElement("link");
      clonedLink.rel = "stylesheet";
      clonedLink.href = stylesheet.href;
      previewDocument.head.appendChild(clonedLink);
    }
  }

  private pngFileName(sourceFileName: string): string {
    const withoutExtension = sourceFileName.replace(/\.[^/.]+$/, "");
    return `${withoutExtension || "cad-cizim"}.png`;
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();

    const zoomFactor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    const svg = event.currentTarget as SVGSVGElement;

    if (this.pendingWheelZoom) {
      this.pendingWheelZoom = {
        svg,
        clientX: event.clientX,
        clientY: event.clientY,
        factor: Math.min(
          Math.max(this.pendingWheelZoom.factor * zoomFactor, 0.4),
          2.5,
        ),
      };
    } else {
      this.pendingWheelZoom = {
        svg,
        clientX: event.clientX,
        clientY: event.clientY,
        factor: zoomFactor,
      };
    }

    if (this.wheelFrameId !== null) {
      return;
    }

    this.wheelFrameId = requestAnimationFrame(() => {
      const pendingZoom = this.pendingWheelZoom;

      this.pendingWheelZoom = null;
      this.wheelFrameId = null;

      if (!pendingZoom) {
        return;
      }

      this.ngZone.run(() => {
        const viewportPoint = this.getViewportPointFromClient(
          pendingZoom.svg,
          pendingZoom.clientX,
          pendingZoom.clientY,
        );
        const drawingPoint = this.viewportToDrawingPoint(viewportPoint);

        this.zoomAtPoint(
          this.zoom() * pendingZoom.factor,
          viewportPoint,
          drawingPoint,
        );
      });
    });
  }

  onCanvasClick(event: MouseEvent): void {
    if (performance.now() < this.suppressCanvasClickUntil) {
      event.preventDefault();
      return;
    }

    if (event.button !== 0 || this.isPanning()) {
      return;
    }

    if (this.activeTool() === "select") {
      if (!this.selectOptimizedEntityAt(event)) {
        this.clearSelection();
      }
      return;
    }

    const activeTool = this.activeTool();

    if (
      activeTool !== "measure" &&
      activeTool !== "area" &&
      activeTool !== "angle"
    ) {
      return;
    }

    if (this.pendingMeasurementRenameId()) {
      return;
    }

    if (activeTool === "area" && event.detail > 1) {
      return;
    }

    const cursorPoint = this.getDrawingPoint(event);
    const snapTarget = this.findNearestSnapTarget(
      cursorPoint,
      event.currentTarget as SVGSVGElement,
    );

    const point = snapTarget ?? cursorPoint;

    this.activeSnapTarget.set(snapTarget);

    if (activeTool === "measure") {
      if (!this.measureStart() || this.measureEnd()) {
        this.measureStart.set(point);
        this.measureEnd.set(null);
        this.measurePreview.set(point);

        return;
      }

      this.measureEnd.set(point);
      this.measurePreview.set(point);

      const distanceLabel = this.measurementLabel();
      const start = this.measureStart();

      if (distanceLabel && start) {
        const previousIds = this.captureMeasurementIds();
        this.measurementHistory.setDraftName("");
        this.measurementHistory.addDistance(distanceLabel, [start, point]);
        this.openNamePromptForNewMeasurement(previousIds);
        this.clearMeasurement();
      }

      return;
    }

    if (activeTool === "angle") {
      const currentPoints = this.anglePoints();

      if (currentPoints.length >= 3) {
        this.anglePoints.set([point]);
        this.anglePreview.set(point);

        return;
      }

      const nextPoints = [...currentPoints, point];

      this.anglePoints.set(nextPoints);

      if (nextPoints.length === 3) {
        this.anglePreview.set(null);
        this.activeSnapTarget.set(null);

        const angleLabel = this.angleLabel();

        if (angleLabel) {
          const previousIds = this.captureMeasurementIds();
          this.measurementHistory.setDraftName("");
          this.measurementHistory.addAngle(angleLabel, nextPoints);
          this.openNamePromptForNewMeasurement(previousIds);
          this.clearAngleMeasurement();
        }
      } else {
        this.anglePreview.set(point);
      }

      return;
    }

    if (snapTarget?.closesArea && this.areaPoints().length >= 3) {
      this.finishAreaMeasurement();
      return;
    }

    if (this.isAreaComplete()) {
      this.areaPoints.set([point]);
      this.areaPreview.set(point);
      this.isAreaComplete.set(false);

      return;
    }

    this.areaPoints.update((points) => [...points, point]);
    this.areaPreview.set(point);
  }

  onCanvasDoubleClick(event: MouseEvent): void {
    if (this.activeTool() !== "area" || this.areaPoints().length < 3) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    this.finishAreaMeasurement();
  }

  selectEntity(event: MouseEvent, entityKey: string): void {
    if (event.button !== 0 || this.activeTool() !== "select") {
      return;
    }

    event.stopPropagation();

    const entity = this.selectableEntities[entityKey];

    if (entity) {
      this.cadState.selectEntity(entity);
      this.openPropertiesPanelOnCompactViewport();
    }
  }

  selectImportedEntity(event: MouseEvent, entity: CadDrawingEntity): void {
    if (event.button !== 0 || this.activeTool() !== "select") {
      return;
    }

    event.stopPropagation();

    this.cadState.selectEntity(this.createImportedCadEntity(entity));
    this.openPropertiesPanelOnCompactViewport();
  }

  private selectOptimizedEntityAt(event: MouseEvent): boolean {
    const scene = this.optimizedScene();

    if (!scene) {
      return false;
    }

    const svg = event.currentTarget as SVGSVGElement;
    const drawingPoint = this.getDrawingPoint(event);
    const cadPoint = this.toCadCoordinate(drawingPoint);
    const rectangle = svg.getBoundingClientRect();
    const rootScale = Math.max(
      Math.min(rectangle.width / 1000, rectangle.height / 600),
      0.000001,
    );
    const cadUnitsPerScreenPixel =
      1 /
      Math.max(
        this.importedDrawingView().scale * this.zoom() * rootScale,
        0.000001,
      );
    const entity = this.renderOptimizer.findNearestEntity(
      scene,
      cadPoint,
      cadUnitsPerScreenPixel * 9,
      (layerName) => this.cadState.isLayerVisible(layerName),
    );

    if (!entity) {
      return false;
    }

    this.cadState.selectEntity(this.createImportedCadEntity(entity));
    this.openPropertiesPanelOnCompactViewport();

    return true;
  }

  clearSelection(): void {
    this.cadState.clearSelectedEntity();
  }

  isSelected(entityKey: string): boolean {
    const entity = this.selectableEntities[entityKey];

    return entity?.id === this.cadState.selectedEntity()?.id;
  }

  isImportedEntitySelected(entity: CadDrawingEntity): boolean {
    return this.cadState.selectedEntity()?.id === entity.id;
  }

  clearMeasurement(): void {
    this.measureStart.set(null);
    this.measureEnd.set(null);
    this.measurePreview.set(null);
    this.activeSnapTarget.set(null);
  }

  clearAreaMeasurement(): void {
    this.areaPoints.set([]);
    this.areaPreview.set(null);
    this.isAreaComplete.set(false);
    this.activeSnapTarget.set(null);
  }

  clearAngleMeasurement(): void {
    this.anglePoints.set([]);
    this.anglePreview.set(null);
    this.activeSnapTarget.set(null);
  }

  clearAllMeasurements(): void {
    this.clearMeasurement();
    this.clearAreaMeasurement();
    this.clearAngleMeasurement();
    this.closePendingMeasurementName();
    this.measurementHistory.clearMeasurements();
  }

  finishAreaMeasurement(): void {
    if (this.areaPoints().length < 3 || this.isAreaComplete()) {
      return;
    }

    this.isAreaComplete.set(true);
    this.areaPreview.set(null);
    this.activeSnapTarget.set(null);

    const areaLabel = this.areaLabel();
    const perimeterLabel = this.perimeterLabel();
    const points = [...this.areaPoints()];

    if (areaLabel && perimeterLabel) {
      const previousIds = this.captureMeasurementIds();
      this.measurementHistory.setDraftName("");
      this.measurementHistory.addArea(areaLabel, perimeterLabel, points);
      this.openNamePromptForNewMeasurement(previousIds);
      this.clearAreaMeasurement();
    }
  }

  savedMeasurementPoints(measurement: SavedMeasurement): string {
    return measurement.points.map((point) => `${point.x},${point.y}`).join(" ");
  }

  savedMeasurementLabelPoint(measurement: SavedMeasurement): CadPoint {
    if (measurement.kind === "angle" && measurement.points[1]) {
      return measurement.points[1];
    }

    if (measurement.points.length === 0) return { x: 0, y: 0 };

    const total = measurement.points.reduce(
      (sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }),
      { x: 0, y: 0 },
    );

    return {
      x: total.x / measurement.points.length,
      y: total.y / measurement.points.length,
    };
  }

  savedMeasurementLabel(measurement: SavedMeasurement): string {
    return `${measurement.name} · ${measurement.value}`;
  }

  savedMeasurementLabelWidth(measurement: SavedMeasurement): number {
    const value = `${measurement.value}${measurement.secondaryValue ? ` · ${measurement.secondaryValue}` : ""}`;
    return Math.min(
      Math.max(Math.max(measurement.name.length, value.length) * 6.2 + 26, 116),
      280,
    );
  }

  savedMeasurementLabelTransform(measurement: SavedMeasurement): string {
    const point = this.savedMeasurementLabelPoint(measurement);
    return `translate(${point.x} ${point.y}) scale(${1 / Math.max(this.zoom(), 0.05)})`;
  }

  polylinePoints(entity: CadPolylineEntity): string {
    const cachedPoints = this.polylinePointsCache.get(entity);

    if (cachedPoints !== undefined) {
      return cachedPoints;
    }

    const points = entity.points
      .map((point) => `${point.x},${point.y}`)
      .join(" ");

    this.polylinePointsCache.set(entity, points);

    return points;
  }

  hasPolylineWidth(entity: CadPolylineEntity): boolean {
    return (entity.widthPolygons?.length ?? 0) > 0;
  }

  polylineWidthPath(entity: CadPolylineEntity): string {
    const cachedPath = this.polylineWidthPathCache.get(entity);

    if (cachedPath !== undefined) {
      return cachedPath;
    }

    const path = (entity.widthPolygons ?? [])
      .filter((polygon) => polygon.length >= 3)
      .map((polygon) => {
        // DXF genişlik gövdeleri trapezlerden, birleşimler ise dairelerden oluşur.
        // SVG'nin nonzero dolgu kuralında ters sarım yönündeki alt yollar
        // örtüştükleri bölgeleri silebilir. Bütün yüzleri aynı yöne çevirerek
        // kavis ve köşelerde oluşan siyah dikiş/delikleri engelliyoruz.
        const normalizedPolygon =
          this.polygonSignedArea(polygon) < 0
            ? [...polygon].reverse()
            : polygon;

        const [first, ...remaining] = normalizedPolygon;
        const lineCommands = remaining
          .map((point) => `L ${point.x} ${point.y}`)
          .join(" ");

        return `M ${first.x} ${first.y} ${lineCommands} Z`;
      })
      .join(" ");

    this.polylineWidthPathCache.set(entity, path);

    return path;
  }

  private polygonSignedArea(points: readonly CadPoint[]): number {
    let doubledArea = 0;

    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const next = points[(index + 1) % points.length];

      doubledArea += current.x * next.y - next.x * current.y;
    }

    return doubledArea / 2;
  }

  curvePoints(entity: CadEllipseEntity | CadSplineEntity): string {
    const cachedPoints = this.curvePointsCache.get(entity);

    if (cachedPoints !== undefined) {
      return cachedPoints;
    }

    const points = entity.points
      .map((point) => `${point.x},${point.y}`)
      .join(" ");

    this.curvePointsCache.set(entity, points);

    return points;
  }

  splinePath(entity: CadSplineEntity): string {
    const cachedPath = this.splinePathCache.get(entity);

    if (cachedPath !== undefined) {
      return cachedPath;
    }

    const path = this.renderOptimizer.entityPath(entity) ?? "";
    this.splinePathCache.set(entity, path);
    return path;
  }

  hatchPath(entity: CadHatchEntity): string {
    const cachedPath = this.hatchPathCache.get(entity);

    if (cachedPath !== undefined) {
      return cachedPath;
    }

    const path = entity.loops
      .filter((loop) => loop.points.length >= 3)
      .map((loop) => {
        const [firstPoint, ...remainingPoints] = loop.points;
        const lineCommands = remainingPoints
          .map((point) => `L ${point.x} ${point.y}`)
          .join(" ");

        return `M ${firstPoint.x} ${firstPoint.y} ${lineCommands} Z`;
      })
      .join(" ");

    this.hatchPathCache.set(entity, path);

    return path;
  }

  hatchPatternId(entity: CadHatchEntity): string {
    const cachedId = this.hatchPatternIdCache.get(entity);

    if (cachedId !== undefined) {
      return cachedId;
    }

    const id = `cad-hatch-${entity.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

    this.hatchPatternIdCache.set(entity, id);

    return id;
  }

  hatchPatternUrl(entity: CadHatchEntity): string {
    return `url(#${this.hatchPatternId(entity)})`;
  }

  hatchFillPaint(entity: CadHatchEntity): string {
    if (entity.isWipeout) return "#07101e";
    return entity.solidFill ? entity.color : this.hatchPatternUrl(entity);
  }

  hatchStrokePaint(entity: CadHatchEntity): string {
    return entity.isWipeout ? "none" : entity.color;
  }

  hatchPatternSize(entity: CadHatchEntity): number {
    return Math.min(Math.max(Math.abs(entity.patternScale) * 8, 4), 80);
  }

  hatchPatternTransform(entity: CadHatchEntity): string {
    return `rotate(${entity.patternAngle})`;
  }

  fillBatchPatternId(batch: CadPreparedFillBatch): string {
    return `${batch.id}-pattern`;
  }

  fillBatchPatternSize(batch: CadPreparedFillBatch): number {
    return Math.min(Math.max(Math.abs(batch.pattern?.scale ?? 1) * 8, 4), 80);
  }

  fillBatchPatternTransform(batch: CadPreparedFillBatch): string {
    return `rotate(${batch.pattern?.angle ?? 0})`;
  }

  fillBatchPaint(batch: CadPreparedFillBatch): string {
    return batch.pattern
      ? `url(#${this.fillBatchPatternId(batch)})`
      : batch.color;
  }

  arcPath(entity: CadArcEntity): string {
    const cachedPath = this.arcPathCache.get(entity);

    if (cachedPath !== undefined) {
      return cachedPath;
    }

    const startX =
      entity.center.x + entity.radius * Math.cos(entity.startAngle);

    const startY =
      entity.center.y + entity.radius * Math.sin(entity.startAngle);

    const endX = entity.center.x + entity.radius * Math.cos(entity.endAngle);

    const endY = entity.center.y + entity.radius * Math.sin(entity.endAngle);

    let angleLength = entity.endAngle - entity.startAngle;

    while (angleLength <= 0) {
      angleLength += Math.PI * 2;
    }

    const largeArcFlag = angleLength > Math.PI ? 1 : 0;

    const path = [
      `M ${startX} ${startY}`,
      `A ${entity.radius} ${entity.radius}`,
      `0 ${largeArcFlag} 1`,
      `${endX} ${endY}`,
    ].join(" ");

    this.arcPathCache.set(entity, path);

    return path;
  }

  textTransform(entity: CadTextEntity): string {
    const cachedTransform = this.textTransformCache.get(entity);

    if (cachedTransform !== undefined) {
      return cachedTransform;
    }

    const transform = [
      `translate(${entity.position.x} ${entity.position.y})`,
      "scale(1 -1)",
      `rotate(${-entity.rotation})`,
    ].join(" ");

    this.textTransformCache.set(entity, transform);

    return transform;
  }

  textGlyphTransform(entity: CadTextEntity): string | null {
    if (this.textGlyphTransformCache.has(entity)) {
      return this.textGlyphTransformCache.get(entity) ?? null;
    }

    const widthFactor = Number.isFinite(entity.widthFactor)
      ? Math.max(Number(entity.widthFactor), 0.000001)
      : 1;
    const scaleX = widthFactor * (entity.mirroredX ? -1 : 1);
    const scaleY = entity.mirroredY ? -1 : 1;
    const obliqueAngle = Number.isFinite(entity.obliqueAngle)
      ? Number(entity.obliqueAngle)
      : 0;

    if (
      Math.abs(scaleX - 1) < 0.000001 &&
      Math.abs(scaleY - 1) < 0.000001 &&
      Math.abs(obliqueAngle) < 0.000001
    ) {
      this.textGlyphTransformCache.set(entity, null);

      return null;
    }

    const transform = `skewX(${-obliqueAngle}) scale(${scaleX} ${scaleY})`;

    this.textGlyphTransformCache.set(entity, transform);

    return transform;
  }

  textLines(entity: CadTextEntity): readonly string[] {
    return this.getTextBlockMetrics(entity).lines;
  }

  textLineY(entity: CadTextEntity, lineIndex: number): number {
    const metrics = this.getTextBlockMetrics(entity);

    return metrics.firstBaselineY + lineIndex * metrics.lineHeight;
  }

  textLineContent(line: string): string {
    return line || "\u00a0";
  }

  /**
   * LibreDWG'nin bildirdiği CAD extents genişliğini tek satırlı metne uygular.
   * Böylece tarayıcıdaki Arial/Times/SHX yedek fontunun farklı karakter
   * metrikleri, yan yana duran antet yazılarını birbirinden ayırmaz veya üst
   * üste bindirmez. Çok satırlı MTEXT'te satır bazlı extents bulunmadığından
   * zorlayıcı ölçek uygulanmaz.
   */
  textLineLength(entity: CadTextEntity, lineIndex: number): number | null {
    const lines = entity.lines?.length ? entity.lines : entity.text.split("\n");
    const width = entity.actualWidth;

    if (
      lineIndex !== 0 ||
      lines.length !== 1 ||
      width === null ||
      width === undefined ||
      !Number.isFinite(width) ||
      width <= 0
    ) {
      return null;
    }

    const widthFactor = Math.max(Math.abs(entity.widthFactor ?? 1), 0.000001);

    return width / widthFactor;
  }

  textAnchor(entity: CadTextEntity): "start" | "middle" | "end" {
    return entity.horizontalAlignment === "center"
      ? "middle"
      : entity.horizontalAlignment === "right"
        ? "end"
        : "start";
  }

  textFontFamily(entity: CadTextEntity): string {
    return entity.fontFamily ?? "Arial, Helvetica, sans-serif";
  }

  textFontWeight(entity: CadTextEntity): number {
    return entity.fontWeight ?? 400;
  }

  textFontStyle(entity: CadTextEntity): "normal" | "italic" {
    return entity.fontStyle ?? "normal";
  }

  isVerticalText(entity: CadTextEntity): boolean {
    return entity.drawingDirection === "top-to-bottom";
  }

  hasTextBackground(entity: CadTextEntity): boolean {
    return Boolean(entity.backgroundFill?.enabled);
  }

  textBackgroundX(entity: CadTextEntity): number {
    const metrics = this.getTextBlockMetrics(entity);

    return metrics.x - metrics.padding;
  }

  textBackgroundY(entity: CadTextEntity): number {
    const metrics = this.getTextBlockMetrics(entity);

    return metrics.y - metrics.padding;
  }

  textBackgroundWidth(entity: CadTextEntity): number {
    const metrics = this.getTextBlockMetrics(entity);

    return metrics.width + metrics.padding * 2;
  }

  textBackgroundHeight(entity: CadTextEntity): number {
    const metrics = this.getTextBlockMetrics(entity);

    return metrics.height + metrics.padding * 2;
  }

  textBackgroundFill(entity: CadTextEntity): string {
    return entity.backgroundFill?.useDrawingBackground
      ? "#07101e"
      : (entity.backgroundFill?.color ?? "#0f172a");
  }

  private getTextBlockMetrics(entity: CadTextEntity): TextBlockMetrics {
    const cachedMetrics = this.textBlockMetricsCache.get(entity);

    if (cachedMetrics) {
      return cachedMetrics;
    }

    const lines = entity.lines?.length ? entity.lines : entity.text.split("\n");
    const height = Number.isFinite(entity.height)
      ? Math.max(entity.height, 0.000001)
      : 10;
    const widthFactor = Number.isFinite(entity.widthFactor)
      ? Math.max(Number(entity.widthFactor), 0.000001)
      : 1;
    const lineSpacingFactor = Number.isFinite(entity.lineSpacingFactor)
      ? Math.min(Math.max(Number(entity.lineSpacingFactor), 0.25), 4)
      : 1;
    const estimatedLineHeight = height * 1.66 * lineSpacingFactor;
    const blockHeight =
      entity.actualHeight ??
      height + Math.max(lines.length - 1, 0) * estimatedLineHeight;
    const lineHeight =
      lines.length > 1 && entity.actualHeight
        ? Math.max(
            (entity.actualHeight - height) / (lines.length - 1),
            height * 0.8,
          )
        : estimatedLineHeight;
    const estimatedWidth = Math.max(
      ...lines.map(
        (line) => Math.max(line.length, 1) * height * 0.6 * widthFactor,
      ),
      height * 0.2,
    );
    const width = entity.actualWidth ?? estimatedWidth;

    const horizontalAlignment = entity.horizontalAlignment ?? "left";
    const verticalAlignment = entity.verticalAlignment ?? "baseline";

    const x =
      horizontalAlignment === "center"
        ? -width / 2
        : horizontalAlignment === "right"
          ? -width
          : 0;

    const y =
      verticalAlignment === "top"
        ? 0
        : verticalAlignment === "middle"
          ? -blockHeight / 2
          : verticalAlignment === "bottom"
            ? -blockHeight
            : -height * 0.8;

    const firstBaselineY =
      verticalAlignment === "top"
        ? height * 0.8
        : verticalAlignment === "middle"
          ? height * 0.3 - (Math.max(lines.length - 1, 0) * lineHeight) / 2
          : verticalAlignment === "bottom"
            ? -height * 0.2 - Math.max(lines.length - 1, 0) * lineHeight
            : 0;

    const backgroundScale = entity.backgroundFill?.enabled
      ? Math.min(Math.max(entity.backgroundFill.scale, 1), 5)
      : 1;

    const metrics: TextBlockMetrics = {
      lines,
      lineHeight,
      width,
      height: blockHeight,
      x,
      y,
      firstBaselineY,
      padding: ((backgroundScale - 1) * height) / 2,
    };

    this.textBlockMetricsCache.set(entity, metrics);

    return metrics;
  }

  onPointerDown(event: PointerEvent): void {
    const svg = event.currentTarget as SVGSVGElement;

    if (event.pointerType === "touch") {
      this.touchPointers.set(event.pointerId, {
        clientX: event.clientX,
        clientY: event.clientY,
      });

      if (this.touchPointers.size >= 2) {
        event.preventDefault();
        this.beginPinchGesture(svg);
        this.captureActiveTouchPointers(svg);
        return;
      }

      if (this.activeTool() !== "pan") {
        return;
      }

      event.preventDefault();
      this.beginPanGesture(event.clientX, event.clientY);
      svg.setPointerCapture(event.pointerId);
      return;
    }

    const isLeftButtonPan = this.activeTool() === "pan" && event.button === 0;
    const isRightButtonPan = event.button === 2;

    if (!isLeftButtonPan && !isRightButtonPan) {
      return;
    }

    event.preventDefault();
    this.beginPanGesture(event.clientX, event.clientY);
    svg.setPointerCapture(event.pointerId);
  }

  onPointerMove(event: PointerEvent): void {
    if (event.pointerType === "touch" && this.touchPointers.has(event.pointerId)) {
      this.touchPointers.set(event.pointerId, {
        clientX: event.clientX,
        clientY: event.clientY,
      });
    }

    this.pendingPointerMove = {
      svg: event.currentTarget as SVGSVGElement,
      clientX: event.clientX,
      clientY: event.clientY,
    };

    if (this.pointerMoveFrameId !== null) {
      return;
    }

    this.pointerMoveFrameId = requestAnimationFrame(() => {
      const pendingMove = this.pendingPointerMove;

      this.pendingPointerMove = null;
      this.pointerMoveFrameId = null;

      if (pendingMove) {
        this.processPointerMove(pendingMove);
      }
    });
  }

  onPointerLeave(): void {
    if (!this.isPanning() && !this.pinchGesture) {
      this.activeSnapTarget.set(null);
    }
  }

  onPointerUp(event: PointerEvent): void {
    const svg = event.currentTarget as SVGSVGElement;

    if (event.pointerType === "touch") {
      const wasPinching = this.pinchGesture !== null;

      if (this.touchPointers.has(event.pointerId)) {
        this.touchPointers.set(event.pointerId, {
          clientX: event.clientX,
          clientY: event.clientY,
        });
      }

      if (wasPinching) {
        this.updatePinchGesture(svg);
        this.suppressCanvasClickUntil = performance.now() + 450;
      } else if (this.isPanning() && this.dragStart) {
        this.updateLivePan(svg, event.clientX, event.clientY);
      }

      this.touchPointers.delete(event.pointerId);

      if (svg.hasPointerCapture(event.pointerId)) {
        svg.releasePointerCapture(event.pointerId);
      }

      if (wasPinching) {
        this.pinchGesture = null;

        const remainingTouch = this.firstTouchPointer();

        if (remainingTouch && this.activeTool() === "pan") {
          this.beginPanGesture(remainingTouch.clientX, remainingTouch.clientY);
        } else {
          this.isPanning.set(false);
          this.dragStart = null;
        }

        return;
      }

      if (this.isPanning()) {
        this.stopPanning();
      }

      return;
    }

    if (!this.isPanning()) {
      return;
    }

    this.updateLivePan(svg, event.clientX, event.clientY);

    if (svg.hasPointerCapture(event.pointerId)) {
      svg.releasePointerCapture(event.pointerId);
    }

    this.stopPanning();
  }

  private beginPanGesture(clientX: number, clientY: number): void {
    this.isPanning.set(true);
    this.activeSnapTarget.set(null);

    this.dragStart = {
      clientX,
      clientY,
      panX: this.panX(),
      panY: this.panY(),
    };

    this.livePanX = this.panX();
    this.livePanY = this.panY();
  }

  private beginPinchGesture(svg: SVGSVGElement): void {
    const touches = this.firstTwoTouchPointers();

    if (!touches) {
      return;
    }

    const [first, second] = touches;
    const startDistance = Math.hypot(
      second.clientX - first.clientX,
      second.clientY - first.clientY,
    );

    if (startDistance < 2) {
      return;
    }

    const midpoint = {
      clientX: (first.clientX + second.clientX) / 2,
      clientY: (first.clientY + second.clientY) / 2,
    };

    const viewportPoint = this.getViewportPointFromClient(
      svg,
      midpoint.clientX,
      midpoint.clientY,
    );

    this.pinchGesture = {
      startDistance,
      startZoom: this.zoom(),
      anchorDrawingPoint: this.viewportToDrawingPoint(viewportPoint),
    };

    this.isPanning.set(true);
    this.activeSnapTarget.set(null);
    this.dragStart = null;
    this.cancelPendingWheelZoom();
  }

  private updatePinchGesture(svg: SVGSVGElement): void {
    const pinch = this.pinchGesture;
    const touches = this.firstTwoTouchPointers();

    if (!pinch || !touches) {
      return;
    }

    const [first, second] = touches;
    const currentDistance = Math.hypot(
      second.clientX - first.clientX,
      second.clientY - first.clientY,
    );

    if (currentDistance < 2) {
      return;
    }

    const midpointClientX = (first.clientX + second.clientX) / 2;
    const midpointClientY = (first.clientY + second.clientY) / 2;
    const midpointViewport = this.getViewportPointFromClient(
      svg,
      midpointClientX,
      midpointClientY,
    );

    this.ngZone.run(() => {
      this.zoomAtPoint(
        pinch.startZoom * (currentDistance / pinch.startDistance),
        midpointViewport,
        pinch.anchorDrawingPoint,
      );

      this.livePanX = this.panX();
      this.livePanY = this.panY();
    });
  }

  private firstTouchPointer(): TouchPointerPosition | null {
    return this.touchPointers.values().next().value ?? null;
  }

  private firstTwoTouchPointers():
    | [TouchPointerPosition, TouchPointerPosition]
    | null {
    const touches = [...this.touchPointers.values()];

    return touches.length >= 2 ? [touches[0], touches[1]] : null;
  }

  private captureActiveTouchPointers(svg: SVGSVGElement): void {
    for (const pointerId of this.touchPointers.keys()) {
      if (!svg.hasPointerCapture(pointerId)) {
        try {
          svg.setPointerCapture(pointerId);
        } catch {
          // Pointer artık aktif değilse tarayıcı capture isteğini reddedebilir.
        }
      }
    }
  }

  private processPointerMove(move: PendingPointerMove): void {
    if (this.pinchGesture && this.touchPointers.size >= 2) {
      this.updatePinchGesture(move.svg);
      return;
    }

    if (this.isPanning() && this.dragStart) {
      this.updateLivePan(move.svg, move.clientX, move.clientY);

      return;
    }

    this.ngZone.run(() => {
      const cursorPoint = this.getDrawingPointFromClient(
        move.svg,
        move.clientX,
        move.clientY,
      );
      let interactionPoint = cursorPoint;
      const activeTool = this.activeTool();
      const usesSnap =
        activeTool === "measure" ||
        activeTool === "area" ||
        activeTool === "angle";

      if (usesSnap) {
        const snapTarget = this.findNearestSnapTarget(cursorPoint, move.svg);

        this.activeSnapTarget.set(snapTarget);

        if (snapTarget) {
          interactionPoint = snapTarget;
        }

        if (
          activeTool === "measure" &&
          this.measureStart() &&
          !this.measureEnd()
        ) {
          this.measurePreview.set(interactionPoint);
        }

        if (
          activeTool === "area" &&
          this.areaPoints().length > 0 &&
          !this.isAreaComplete()
        ) {
          this.areaPreview.set(interactionPoint);
        }

        if (
          activeTool === "angle" &&
          this.anglePoints().length > 0 &&
          !this.isAngleComplete()
        ) {
          this.anglePreview.set(interactionPoint);
        }
      } else if (this.activeSnapTarget()) {
        this.activeSnapTarget.set(null);
      }

      const coordinatePoint = this.toCadCoordinate(interactionPoint);
      const coordinateOffset = this.cadFile.drawing()?.coordinateOffset ?? {
        x: 0,
        y: 0,
      };

      this.cadState.setCursorPosition(
        coordinatePoint.x + coordinateOffset.x,
        coordinatePoint.y + coordinateOffset.y,
      );
    });
  }

  private updateLivePan(
    svg: SVGSVGElement,
    clientX: number,
    clientY: number,
  ): void {
    if (!this.dragStart) {
      return;
    }

    const rectangle = svg.getBoundingClientRect();

    if (rectangle.width <= 0 || rectangle.height <= 0) {
      return;
    }

    const movementX =
      (clientX - this.dragStart.clientX) * (1000 / rectangle.width);
    const movementY =
      (clientY - this.dragStart.clientY) * (600 / rectangle.height);

    this.livePanX = this.dragStart.panX + movementX;
    this.livePanY = this.dragStart.panY + movementY;

    const drawingGroup = svg.querySelector<SVGGElement>(".drawing");

    drawingGroup?.setAttribute(
      "transform",
      this.createDrawingTransform(this.livePanX, this.livePanY, this.zoom()),
    );
  }

  private createImportedCadEntity(entity: CadDrawingEntity): CadEntity {
    const typeName = this.getImportedEntityTypeName(entity);

    return {
      id: entity.id,
      name: `${typeName} ${entity.id}`,
      type: typeName,
      layerId: entity.layerName,
      layerName: entity.layerName,
      color: entity.color,
      properties: [
        ...this.getImportedLineStyleProperties(entity),
        ...this.getImportedEntityProperties(entity),
      ],
    };
  }

  entityStrokeWidth(entity: CadDrawingEntity): number {
    const cachedWidth = this.entityStrokeWidthCache.get(entity);

    if (cachedWidth !== undefined) {
      return cachedWidth;
    }

    const lineWeight = Number.isFinite(entity.lineStyle.lineWeight)
      ? Math.max(entity.lineStyle.lineWeight, 0)
      : 0.25;

    const width = Math.min(Math.max(1 + lineWeight * 2.5, 1), 7);

    this.entityStrokeWidthCache.set(entity, width);

    return width;
  }

  entityStrokeDashArray(entity: CadDrawingEntity): string | null {
    if (this.entityStrokeDashArrayCache.has(entity)) {
      return this.entityStrokeDashArrayCache.get(entity) ?? null;
    }

    if (entity.lineStyle.pattern.length === 0) {
      this.entityStrokeDashArrayCache.set(entity, null);

      return null;
    }

    const displayScale = Math.min(
      Math.max(Math.abs(entity.lineStyle.scale) * 8, 0.5),
      64,
    );

    const dashArray = entity.lineStyle.pattern
      .map((element) => {
        if (Math.abs(element) < 0.000001) {
          return 0.01;
        }

        const minimumLength = element < 0 ? 1 : 0.25;

        return Math.min(
          Math.max(Math.abs(element) * displayScale, minimumLength),
          96,
        );
      })
      .join(" ");

    this.entityStrokeDashArrayCache.set(entity, dashArray);

    return dashArray;
  }

  private getImportedLineStyleProperties(
    entity: CadDrawingEntity,
  ): CadEntity["properties"] {
    return [
      {
        label: "Çizgi Tipi",
        value: entity.lineStyle.name,
      },
      {
        label: "Çizgi Ölçeği",
        value: entity.lineStyle.scale.toFixed(3),
      },
      {
        label: "Çizgi Kalınlığı",
        value: `${entity.lineStyle.lineWeight.toFixed(2)} mm`,
      },
    ];
  }

  private getImportedEntityTypeName(entity: CadDrawingEntity): string {
    switch (entity.type) {
      case "line":
        return "Çizgi";

      case "polyline":
        return "Çoklu Çizgi";

      case "circle":
        return "Daire";

      case "arc":
        return "Yay";

      case "text":
        return "Metin";

      case "point":
        return "Nokta";

      case "ellipse":
        return "Elips";

      case "spline":
        return "Spline";

      case "hatch":
        return entity.isWipeout ? "Maskeleme (WIPEOUT)" : "Tarama";
    }
  }

  private getImportedEntityProperties(
    entity: CadDrawingEntity,
  ): CadEntity["properties"] {
    switch (entity.type) {
      case "line":
        return [
          {
            label: "Başlangıç X",
            value: this.formatCoordinate(entity.start.x, "x"),
          },
          {
            label: "Başlangıç Y",
            value: this.formatCoordinate(entity.start.y, "y"),
          },
          {
            label: "Bitiş X",
            value: this.formatCoordinate(entity.end.x, "x"),
          },
          {
            label: "Bitiş Y",
            value: this.formatCoordinate(entity.end.y, "y"),
          },
          {
            label: "Uzunluk",
            value: this.formatMeasurement(
              Math.hypot(
                entity.end.x - entity.start.x,
                entity.end.y - entity.start.y,
              ),
            ),
          },
        ];

      case "polyline":
        return [
          {
            label: "Nokta Sayısı",
            value: String(entity.points.length),
          },
          {
            label: "Kapalı",
            value: entity.closed ? "Evet" : "Hayır",
          },
          {
            label: "Toplam Uzunluk",
            value: this.formatMeasurement(this.getPolylineLength(entity)),
          },
          ...this.getPolylineWidthProperties(entity),
        ];

      case "circle":
        return [
          {
            label: "Merkez X",
            value: this.formatCoordinate(entity.center.x, "x"),
          },
          {
            label: "Merkez Y",
            value: this.formatCoordinate(entity.center.y, "y"),
          },
          {
            label: "Yarıçap",
            value: this.formatMeasurement(entity.radius),
          },
          {
            label: "Çap",
            value: this.formatMeasurement(entity.radius * 2),
          },
        ];

      case "arc":
        return [
          {
            label: "Merkez X",
            value: this.formatCoordinate(entity.center.x, "x"),
          },
          {
            label: "Merkez Y",
            value: this.formatCoordinate(entity.center.y, "y"),
          },
          {
            label: "Yarıçap",
            value: this.formatMeasurement(entity.radius),
          },
          {
            label: "Başlangıç Açısı",
            value: this.formatAngle(entity.startAngle),
          },
          {
            label: "Bitiş Açısı",
            value: this.formatAngle(entity.endAngle),
          },
          {
            label: "Yay Uzunluğu",
            value: this.formatMeasurement(this.getArcLength(entity)),
          },
        ];

      case "text":
        return [
          {
            label: "Kaynak Tür",
            value: entity.sourceType ?? "TEXT",
          },
          {
            label: "Konum X",
            value: this.formatCoordinate(entity.position.x, "x"),
          },
          {
            label: "Konum Y",
            value: this.formatCoordinate(entity.position.y, "y"),
          },
          {
            label: "Yükseklik",
            value: this.formatMeasurement(entity.height),
          },
          {
            label: "Döndürme",
            value: `${entity.rotation.toFixed(2)}°`,
          },
          {
            label: "Yatay Hizalama",
            value: this.getTextHorizontalAlignmentLabel(entity),
          },
          {
            label: "Dikey Hizalama",
            value: this.getTextVerticalAlignmentLabel(entity),
          },
          {
            label: "Satır Sayısı",
            value: String(this.textLines(entity).length),
          },
          {
            label: "Genişlik Faktörü",
            value: (entity.widthFactor ?? 1).toFixed(3),
          },
          {
            label: "Eğiklik",
            value: `${(entity.obliqueAngle ?? 0).toFixed(2)}°`,
          },
          {
            label: "Metin Stili",
            value: entity.styleName || "STANDARD",
          },
          ...(entity.referenceWidth
            ? [
                {
                  label: "Referans Genişliği",
                  value: this.formatMeasurement(entity.referenceWidth),
                },
              ]
            : []),
          ...(entity.sourceType === "MTEXT"
            ? [
                {
                  label: "Yazım Yönü",
                  value: this.getTextDrawingDirectionLabel(entity),
                },
                {
                  label: "Satır Aralığı",
                  value: `${(entity.lineSpacingFactor ?? 1).toFixed(2)}x`,
                },
                {
                  label: "Arka Plan",
                  value: entity.backgroundFill?.enabled ? "Açık" : "Kapalı",
                },
              ]
            : []),
          {
            label: "Metin",
            value: entity.text.replace(/\n/g, " ↵ ") || "Boş",
          },
        ];

      case "point":
        return [
          {
            label: "Konum X",
            value: this.formatCoordinate(entity.position.x, "x"),
          },
          {
            label: "Konum Y",
            value: this.formatCoordinate(entity.position.y, "y"),
          },
        ];

      case "ellipse": {
        const majorRadius = Math.hypot(
          entity.majorAxisVector.x,
          entity.majorAxisVector.y,
        );

        return [
          {
            label: "Merkez X",
            value: this.formatCoordinate(entity.center.x, "x"),
          },
          {
            label: "Merkez Y",
            value: this.formatCoordinate(entity.center.y, "y"),
          },
          {
            label: "Büyük Yarı Eksen",
            value: this.formatMeasurement(majorRadius),
          },
          {
            label: "Küçük Yarı Eksen",
            value: this.formatMeasurement(majorRadius * entity.axisRatio),
          },
          {
            label: "Eksen Oranı",
            value: entity.axisRatio.toFixed(4),
          },
          {
            label: "Başlangıç Parametresi",
            value: this.formatAngle(entity.startParameter),
          },
          {
            label: "Bitiş Parametresi",
            value: this.formatAngle(entity.endParameter),
          },
          {
            label: "Kapalı",
            value: entity.closed ? "Evet" : "Hayır",
          },
          {
            label: "Yaklaşık Uzunluk",
            value: this.formatMeasurement(
              this.getPointSequenceLength(entity.points, entity.closed),
            ),
          },
        ];
      }

      case "spline":
        return [
          {
            label: "Derece",
            value: String(entity.degree),
          },
          {
            label: "Kontrol Noktası",
            value: String(entity.controlPoints.length),
          },
          {
            label: "Knot Sayısı",
            value: String(entity.knots.length),
          },
          {
            label: "Çizim Noktası",
            value: String(entity.points.length),
          },
          {
            label: "Kapalı",
            value: entity.closed ? "Evet" : "Hayır",
          },
          {
            label: "Yaklaşık Uzunluk",
            value: this.formatMeasurement(
              this.getPointSequenceLength(entity.points, entity.closed),
            ),
          },
        ];

      case "hatch": {
        const boundaryPointCount = entity.loops.reduce(
          (total, loop) => total + loop.points.length,
          0,
        );

        const styleNames: Record<CadHatchEntity["style"], string> = {
          0: "Normal",
          1: "Dış",
          2: "Yoksay",
        };

        return [
          ...(entity.isWipeout
            ? [
                {
                  label: "Kaynak Tür",
                  value: "WIPEOUT",
                },
              ]
            : []),
          {
            label: "Desen",
            value: entity.patternName,
          },
          {
            label: "Dolgu Türü",
            value: entity.solidFill ? "Katı" : "Desenli",
          },
          {
            label: "Sınır Döngüsü",
            value: String(entity.loops.length),
          },
          {
            label: "Sınır Noktası",
            value: String(boundaryPointCount),
          },
          {
            label: "İlişkili",
            value: entity.associative ? "Evet" : "Hayır",
          },
          {
            label: "Tarama Stili",
            value: styleNames[entity.style],
          },
          {
            label: "Desen Açısı",
            value: `${entity.patternAngle.toFixed(2)}°`,
          },
          {
            label: "Desen Ölçeği",
            value: entity.patternScale.toFixed(3),
          },
        ];
      }
    }
  }

  private getPolylineWidthProperties(
    entity: CadPolylineEntity,
  ): CadEntity["properties"] {
    const segments = entity.widthSegments ?? [];

    if (segments.length === 0) {
      return [];
    }

    const widths = segments.flatMap((segment) => [
      segment.startWidth,
      segment.endWidth,
    ]);

    const minimumWidth = Math.min(...widths);
    const maximumWidth = Math.max(...widths);
    const isVariable = Math.abs(maximumWidth - minimumWidth) > 0.000001;

    return [
      {
        label: "Genişlik Türü",
        value: isVariable ? "Değişken" : "Sabit",
      },
      {
        label: "Başlangıç Genişliği",
        value: this.formatMeasurement(segments[0].startWidth),
      },
      {
        label: "Bitiş Genişliği",
        value: this.formatMeasurement(segments[segments.length - 1].endWidth),
      },
      {
        label: "Genişlik Aralığı",
        value: `${this.formatMeasurement(minimumWidth)} – ${this.formatMeasurement(maximumWidth)}`,
      },
    ];
  }

  private getTextHorizontalAlignmentLabel(entity: CadTextEntity): string {
    switch (entity.horizontalAlignment) {
      case "center":
        return "Orta";

      case "right":
        return "Sağ";

      default:
        return "Sol";
    }
  }

  private getTextVerticalAlignmentLabel(entity: CadTextEntity): string {
    switch (entity.verticalAlignment) {
      case "top":
        return "Üst";

      case "middle":
        return "Orta";

      case "bottom":
        return "Alt";

      default:
        return "Taban Çizgisi";
    }
  }

  private getTextDrawingDirectionLabel(entity: CadTextEntity): string {
    switch (entity.drawingDirection) {
      case "top-to-bottom":
        return "Yukarıdan Aşağı";

      case "by-style":
        return "Metin Stilinden";

      default:
        return "Soldan Sağa";
    }
  }

  private getPolylineLength(entity: CadPolylineEntity): number {
    return this.getPointSequenceLength(entity.points, entity.closed);
  }

  private getPointSequenceLength(
    points: readonly CadPoint[],
    closed: boolean,
  ): number {
    let length = 0;

    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1];
      const current = points[index];

      length += Math.hypot(current.x - previous.x, current.y - previous.y);
    }

    if (closed && points.length > 2) {
      const first = points[0];
      const last = points[points.length - 1];

      length += Math.hypot(first.x - last.x, first.y - last.y);
    }

    return length;
  }

  private getArcLength(entity: CadArcEntity): number {
    let angleLength = entity.endAngle - entity.startAngle;

    while (angleLength <= 0) {
      angleLength += Math.PI * 2;
    }

    return entity.radius * angleLength;
  }

  private formatAngle(angleInRadians: number): string {
    const angleInDegrees = angleInRadians * (180 / Math.PI);

    return `${angleInDegrees.toFixed(2)}°`;
  }

  private formatMeasurement(value: number): string {
    const unitSymbol = this.cadFile.drawing()?.unit?.symbol ?? "birim";

    return `${value.toFixed(2)} ${unitSymbol}`;
  }

  private formatCoordinate(value: number, axis: "x" | "y"): string {
    const offset = this.cadFile.drawing()?.coordinateOffset;
    const worldValue =
      value + (axis === "x" ? (offset?.x ?? 0) : (offset?.y ?? 0));

    return this.formatMeasurement(worldValue);
  }

  private formatLengthForDisplay(value: number): string {
    const unitSymbol = this.cadFile.drawing()?.unit?.symbol ?? "mm";

    if (unitSymbol === "mm" && value >= 1000) {
      return `${(value / 1000).toFixed(2)} m`;
    }

    if (unitSymbol === "cm" && value >= 100) {
      return `${(value / 100).toFixed(2)} m`;
    }

    if (unitSymbol === "m" && value >= 1000) {
      return `${(value / 1000).toFixed(2)} km`;
    }

    return `${value.toFixed(2)} ${unitSymbol}`;
  }

  private formatAreaForDisplay(value: number): string {
    const unitSymbol = this.cadFile.drawing()?.unit?.symbol ?? "mm";

    if (unitSymbol === "mm") {
      if (value >= 1_000_000) {
        return `${(value / 1_000_000).toFixed(2)} m²`;
      }

      if (value >= 100) {
        return `${(value / 100).toFixed(2)} cm²`;
      }
    }

    if (unitSymbol === "cm" && value >= 10_000) {
      return `${(value / 10_000).toFixed(2)} m²`;
    }

    if (unitSymbol === "m" && value >= 1_000_000) {
      return `${(value / 1_000_000).toFixed(2)} km²`;
    }

    return `${value.toFixed(2)} ${unitSymbol}²`;
  }

  private findNearestSnapTarget(
    cursorPoint: CadPoint,
    svg: SVGSVGElement,
  ): SnapTarget | null {
    const screenMatrix = svg.getScreenCTM();

    if (!screenMatrix) {
      return null;
    }

    const rootScaleX = Math.hypot(screenMatrix.a, screenMatrix.b);
    const rootScaleY = Math.hypot(screenMatrix.c, screenMatrix.d);
    const zoom = this.zoom();
    const snapToleranceInPixels = 14;
    const toleranceX =
      snapToleranceInPixels / Math.max(zoom * rootScaleX, 0.000001);
    const toleranceY =
      snapToleranceInPixels / Math.max(zoom * rootScaleY, 0.000001);
    const spatialIndex = this.snapSpatialIndex();
    const minimumColumn = Math.floor(
      (cursorPoint.x - toleranceX) / spatialIndex.cellSize,
    );
    const maximumColumn = Math.floor(
      (cursorPoint.x + toleranceX) / spatialIndex.cellSize,
    );
    const minimumRow = Math.floor(
      (cursorPoint.y - toleranceY) / spatialIndex.cellSize,
    );
    const maximumRow = Math.floor(
      (cursorPoint.y + toleranceY) / spatialIndex.cellSize,
    );

    let nearestTarget: SnapTarget | null = null;
    let nearestDistance = snapToleranceInPixels;

    for (let column = minimumColumn; column <= maximumColumn; column += 1) {
      for (let row = minimumRow; row <= maximumRow; row += 1) {
        const candidates = spatialIndex.cells.get(
          this.snapCellKey(column, row),
        );

        if (!candidates) {
          continue;
        }

        for (const candidate of candidates) {
          const distanceX = (candidate.x - cursorPoint.x) * zoom * rootScaleX;
          const distanceY = (candidate.y - cursorPoint.y) * zoom * rootScaleY;
          const screenDistance = Math.hypot(distanceX, distanceY);

          if (screenDistance <= nearestDistance) {
            nearestDistance = screenDistance;
            nearestTarget = candidate;
          }
        }
      }
    }

    return nearestTarget;
  }

  private snapCellKey(column: number, row: number): string {
    return `${column}:${row}`;
  }

  private zoomAtPoint(
    requestedZoom: number,
    viewportPoint: CadPoint,
    drawingPoint: CadPoint,
  ): void {
    const previousZoom = this.zoom();

    this.cadState.setZoom(requestedZoom);

    const nextZoom = this.zoom();

    if (nextZoom === previousZoom) {
      return;
    }

    this.panX.set(viewportPoint.x - 500 - (drawingPoint.x - 500) * nextZoom);

    this.panY.set(viewportPoint.y - 300 - (drawingPoint.y - 300) * nextZoom);
  }

  private getViewportPoint(
    event: MouseEvent | PointerEvent | WheelEvent,
  ): CadPoint {
    return this.getViewportPointFromClient(
      event.currentTarget as SVGSVGElement,
      event.clientX,
      event.clientY,
    );
  }

  private getViewportPointFromClient(
    svg: SVGSVGElement,
    clientX: number,
    clientY: number,
  ): CadPoint {
    const screenMatrix = svg.getScreenCTM();

    if (!screenMatrix) {
      return {
        x: 500,
        y: 300,
      };
    }

    const svgPoint = svg.createSVGPoint();

    svgPoint.x = clientX;
    svgPoint.y = clientY;

    const viewportPoint = svgPoint.matrixTransform(screenMatrix.inverse());

    return {
      x: viewportPoint.x,
      y: viewportPoint.y,
    };
  }

  private getDrawingPoint(event: MouseEvent | PointerEvent): CadPoint {
    const viewportPoint = this.getViewportPoint(event);

    return this.viewportToDrawingPoint(viewportPoint);
  }

  private getDrawingPointFromClient(
    svg: SVGSVGElement,
    clientX: number,
    clientY: number,
  ): CadPoint {
    return this.viewportToDrawingPoint(
      this.getViewportPointFromClient(svg, clientX, clientY),
    );
  }

  private viewportToDrawingPoint(viewportPoint: CadPoint): CadPoint {
    return {
      x: 500 + (viewportPoint.x - this.panX() - 500) / this.zoom(),

      y: 300 + (viewportPoint.y - this.panY() - 300) / this.zoom(),
    };
  }

  private createDrawingTransform(
    panX: number,
    panY: number,
    zoom: number,
  ): string {
    return (
      `translate(${panX} ${panY}) ` +
      "translate(500 300) " +
      `scale(${zoom}) ` +
      "translate(-500 -300)"
    );
  }

  private toCadCoordinate(viewportPoint: CadPoint): CadPoint {
    if (!this.cadFile.drawing()) {
      return viewportPoint;
    }

    const view = this.importedDrawingView();

    return {
      x: (viewportPoint.x - view.translateX) / view.scale,

      y: (view.translateY - viewportPoint.y) / view.scale,
    };
  }

  private detailRenderPriority(entity: CadDrawingEntity): number {
    switch (entity.type) {
      case "text":
        return entity.height * Math.max(entity.text.length, 1);

      case "point":
        return 1;

      default:
        return 10;
    }
  }

  private detailEntityBounds(
    entity: CadDrawingEntity,
  ): { minX: number; minY: number; maxX: number; maxY: number } | null {
    const cached = this.detailBoundsCache.get(entity);

    if (cached) {
      return cached;
    }

    if (entity.type === "circle" || entity.type === "arc") {
      const bounds = {
        minX: entity.center.x - entity.radius,
        minY: entity.center.y - entity.radius,
        maxX: entity.center.x + entity.radius,
        maxY: entity.center.y + entity.radius,
      };

      this.detailBoundsCache.set(entity, bounds);
      return bounds;
    }

    if (entity.type === "text") {
      const lines = entity.lines?.length ?? 1;
      const width = Math.max(
        entity.actualWidth ?? 0,
        entity.referenceWidth ?? 0,
        entity.text.length * entity.height * (entity.widthFactor ?? 1) * 0.7,
      );
      const height = Math.max(
        entity.actualHeight ?? 0,
        entity.height * lines * (entity.lineSpacingFactor ?? 1.2),
      );
      const radius = Math.max(Math.hypot(width, height), entity.height);
      const bounds = {
        minX: entity.position.x - radius,
        minY: entity.position.y - radius,
        maxX: entity.position.x + radius,
        maxY: entity.position.y + radius,
      };

      this.detailBoundsCache.set(entity, bounds);
      return bounds;
    }

    const points: readonly CadPoint[] =
      entity.type === "line"
        ? [entity.start, entity.end]
        : entity.type === "polyline" ||
            entity.type === "ellipse" ||
            entity.type === "spline"
          ? entity.points
          : entity.type === "point"
            ? [entity.position]
            : entity.type === "hatch"
              ? entity.loops.flatMap((loop) => loop.points)
              : [];

    if (points.length === 0) {
      return null;
    }

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const point of points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }

    if (!Number.isFinite(minX)) {
      return null;
    }

    const bounds = { minX, minY, maxX, maxY };

    this.detailBoundsCache.set(entity, bounds);
    return bounds;
  }

  private boundsIntersect(
    first: { minX: number; minY: number; maxX: number; maxY: number },
    second: { minX: number; minY: number; maxX: number; maxY: number },
  ): boolean {
    return !(
      first.maxX < second.minX ||
      first.minX > second.maxX ||
      first.maxY < second.minY ||
      first.minY > second.maxY
    );
  }

  private shouldIgnoreKeyboardShortcut(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return true;
    }

    const target = event.target;

    if (!(target instanceof HTMLElement)) {
      return false;
    }

    return (
      target.isContentEditable ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT"
    );
  }

  private cancelPendingPointerMove(): void {
    if (this.pointerMoveFrameId !== null) {
      cancelAnimationFrame(this.pointerMoveFrameId);
      this.pointerMoveFrameId = null;
    }

    this.pendingPointerMove = null;
  }

  private cancelPendingWheelZoom(): void {
    if (this.wheelFrameId !== null) {
      cancelAnimationFrame(this.wheelFrameId);
      this.wheelFrameId = null;
    }

    this.pendingWheelZoom = null;
  }

  private stopPanning(): void {
    if (this.isPanning()) {
      this.panX.set(this.livePanX);
      this.panY.set(this.livePanY);
    }

    this.cancelPendingPointerMove();
    this.isPanning.set(false);
    this.dragStart = null;
  }
}
