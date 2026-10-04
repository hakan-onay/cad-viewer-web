import type {
  CadArcEntity,
  CadBounds,
  CadDrawing,
  CadDrawingEntity,
  CadDrawingLayer,
  CadDrawingUnit,
  CadEllipseEntity,
  CadEntityLineStyle,
  CadHatchEntity,
  CadHatchLoop,
  CadPoint,
  CadPreparedRenderScene,
  CadPolylineEntity,
  CadPolylineWidthSegment,
  CadSplineEntity,
  CadTextEntity,
} from "../models/cad-drawing";
import type { CadImportSummary, DwgImportResult } from "../models/cad-import";
import {
  CadRenderSceneBuilder,
  resolveSpatialCellSize,
} from "./cad-render-scene";

type UnknownRecord = Record<string, unknown>;

interface CadPoint3D extends CadPoint {
  z: number;
}

interface CadTransform {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

interface LayerDefinition {
  name: string;
  color: string;
  visible: boolean;
  lineTypeName: string;
  lineWeight: number;
}

interface TextStyleDefinition {
  name: string;
  fontFamily: string;
  fontFileName: string | null;
  fontWeight: 400 | 700;
  fontStyle: "normal" | "italic";
  fixedHeight: number | null;
  widthFactor: number;
  obliqueAngle: number;
  mirroredX: boolean;
  mirroredY: boolean;
  vertical: boolean;
}

interface SingleLineTextLayout {
  position: CadPoint;
  height: number;
  rotation: number;
  horizontalAlignment: "left" | "center" | "right";
  verticalAlignment: "baseline" | "bottom" | "middle" | "top";
  widthFactor: number;
}

interface ExpansionContext {
  transform: CadTransform;
  inheritedLayerName: string | null;
  inheritedColor: string | null;
  inheritedLineStyle: CadEntityLineStyle | null;
  idPrefix: string;
  depth: number;
  blockStack: ReadonlySet<string>;
  skippedAttdefTags: ReadonlySet<string>;
}

interface NormalizerOptions {
  libredwgUnknownEntityCount?: number;
  /** Yalnızca test/özel bellek profilleri için; üretimde güvenli varsayılan kullanılır. */
  streamingEntityLimit?: number;
}

interface PolylineVertex extends CadPoint {
  bulge: number;
  startWidth: number | null;
  endWidth: number | null;
}

interface PolylineGeometry {
  points: CadPoint[];
  widthSegments: CadPolylineWidthSegment[];
  widthPolygons: CadPoint[][];
}

interface OcsBasis {
  xAxis: CadPoint3D;
  yAxis: CadPoint3D;
  normal: CadPoint3D;
}

interface StreamedDrawingData {
  detailEntities: CadDrawingEntity[];
  preparedRenderScene: CadPreparedRenderScene;
  layers: CadDrawingLayer[];
  bounds: CadBounds;
  totalEntityCount: number;
  coordinateOffset: CadPoint | null;
}

const IDENTITY_TRANSFORM: CadTransform = {
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  e: 0,
  f: 0,
};

const DEFAULT_LINE_STYLE: CadEntityLineStyle = {
  name: "CONTINUOUS",
  pattern: [],
  scale: 1,
  lineWeight: 0.25,
};

const MAX_BLOCK_DEPTH = 24;
const MAX_SPLINE_DEGREE = 32;
const EPSILON = 1e-9;
const SVG_SAFE_COORDINATE_LIMIT = 10_000_000;
const SVG_REBASE_RATIO = 1_000;
// Büyük DWG'lerde kaynak nesneleri ana iş parçacığına taşımak hem structured
// clone süresini hem de Angular/SVG belleğini gereksiz büyütür. Geometri Worker
// içinde kayıpsız path gruplarına çevrilir; metin, hatch ve geniş polyline gibi
// bağımsız çizilmesi gereken ayrıntılar korunur.
const STREAMING_RENDER_ENTITY_LIMIT = 4_000;
// VIEWPORT model geometrisi değildir; kâğıt alanında modelin hangi pencere ve
// ölçekte gösterileceğini tanımlayan düzen kaydıdır. Uygulama model alanını
// çizdiği için bunu "uyumsuz/çizilemedi" olarak raporlamak yanlış olur.
const NON_DRAWING_ENTITY_TYPES = new Set(["VIEWPORT"]);

const UNIT_DEFINITIONS: Record<number, Omit<CadDrawingUnit, "code">> = {
  0: { name: "Birimsiz", symbol: "birim", millimetersPerUnit: null },
  1: { name: "İnç", symbol: "in", millimetersPerUnit: 25.4 },
  2: { name: "Fit", symbol: "ft", millimetersPerUnit: 304.8 },
  3: { name: "Mil", symbol: "mi", millimetersPerUnit: 1_609_344 },
  4: { name: "Milimetre", symbol: "mm", millimetersPerUnit: 1 },
  5: { name: "Santimetre", symbol: "cm", millimetersPerUnit: 10 },
  6: { name: "Metre", symbol: "m", millimetersPerUnit: 1000 },
  7: { name: "Kilometre", symbol: "km", millimetersPerUnit: 1_000_000 },
  8: { name: "Mikroinç", symbol: "µin", millimetersPerUnit: 0.0000254 },
  9: { name: "Mil", symbol: "mil", millimetersPerUnit: 0.0254 },
  10: { name: "Yarda", symbol: "yd", millimetersPerUnit: 914.4 },
  11: { name: "Angström", symbol: "Å", millimetersPerUnit: 1e-7 },
  12: { name: "Nanometre", symbol: "nm", millimetersPerUnit: 1e-6 },
  13: { name: "Mikrometre", symbol: "µm", millimetersPerUnit: 0.001 },
  14: { name: "Desimetre", symbol: "dm", millimetersPerUnit: 100 },
  15: { name: "Dekametre", symbol: "dam", millimetersPerUnit: 10_000 },
  16: { name: "Hektometre", symbol: "hm", millimetersPerUnit: 100_000 },
  17: { name: "Gigametre", symbol: "Gm", millimetersPerUnit: 1e12 },
  18: {
    name: "Astronomik birim",
    symbol: "au",
    millimetersPerUnit: 1.495978707e14,
  },
  19: {
    name: "Işık yılı",
    symbol: "ly",
    millimetersPerUnit: 9.4607304725808e18,
  },
  20: {
    name: "Parsek",
    symbol: "pc",
    millimetersPerUnit: 3.0856775814913673e19,
  },
};

class CadBoundsBuilder {
  private minX = Number.POSITIVE_INFINITY;
  private minY = Number.POSITIVE_INFINITY;
  private maxX = Number.NEGATIVE_INFINITY;
  private maxY = Number.NEGATIVE_INFINITY;

  add(entity: CadDrawingEntity): void {
    switch (entity.type) {
      case "line":
        if (!entity.id.includes("-RAY-") && !entity.id.includes("-XLINE-")) {
          this.include(entity.start);
          this.include(entity.end);
        }
        break;

      case "polyline":
        this.includeAll(entity.points);
        for (const polygon of entity.widthPolygons ?? [])
          this.includeAll(polygon);
        break;

      case "circle":
        this.include({
          x: entity.center.x - entity.radius,
          y: entity.center.y - entity.radius,
        });
        this.include({
          x: entity.center.x + entity.radius,
          y: entity.center.y + entity.radius,
        });
        break;

      case "arc":
        this.includeAll(
          sampleCircularArc(
            entity.center,
            entity.radius,
            entity.startAngle,
            entity.endAngle,
            true,
          ),
        );
        break;

      case "point":
        this.include(entity.position);
        break;

      case "ellipse":
        this.includeAll(entity.points);
        break;

      case "spline":
        this.includeAll(entity.points);
        this.includeAll(entity.controlPoints);
        break;

      case "hatch":
        for (const loop of entity.loops) this.includeAll(loop.points);
        break;

      case "text":
        this.includeAll(calculateTextBounds(entity));
        break;
    }
  }

  finish(): CadBounds {
    if (
      !Number.isFinite(this.minX) ||
      !Number.isFinite(this.minY) ||
      !Number.isFinite(this.maxX) ||
      !Number.isFinite(this.maxY)
    ) {
      return {
        minX: 0,
        minY: 0,
        maxX: 1000,
        maxY: 600,
        width: 1000,
        height: 600,
      };
    }

    return {
      minX: this.minX,
      minY: this.minY,
      maxX: this.maxX,
      maxY: this.maxY,
      width: Math.max(this.maxX - this.minX, 1),
      height: Math.max(this.maxY - this.minY, 1),
    };
  }

  private includeAll(points: readonly CadPoint[]): void {
    for (const point of points) this.include(point);
  }

  private include(point: CadPoint): void {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    this.minX = Math.min(this.minX, point.x);
    this.minY = Math.min(this.minY, point.y);
    this.maxX = Math.max(this.maxX, point.x);
    this.maxY = Math.max(this.maxY, point.y);
  }
}

/**
 * LibreDWG'nin DwgDatabase çıktısını uygulamanın mevcut, render edilebilir
 * CadDrawing modeline dönüştürür. Bu dosya Angular'dan ve WASM'den bağımsızdır;
 * dolayısıyla sentetik verilerle hızlı birim testi yapılabilir.
 */
export function normalizeDwgDatabase(
  database: unknown,
  fileName: string,
  options: NormalizerOptions = {},
): DwgImportResult {
  return new DwgDatabaseNormalizer(database, fileName, options).normalize();
}

class DwgDatabaseNormalizer {
  private readonly database: UnknownRecord;
  private readonly unsupportedEntityTypes = new Map<string, number>();
  private readonly warnings = new Set<string>();
  private readonly layerDefinitions = new Map<string, LayerDefinition>();
  private readonly lineTypePatterns = new Map<string, number[]>();
  private readonly textStyleDefinitions = new Map<
    string,
    TextStyleDefinition
  >();
  private readonly blocks = new Map<string, UnknownRecord>();
  private readonly sourceEntityTypes = new Map<string, number>();
  private readonly globalLineTypeScale: number;
  private readonly referenceExtent: number;

  constructor(
    database: unknown,
    private readonly fileName: string,
    private readonly options: NormalizerOptions,
  ) {
    this.database = asRecord(database);
    this.globalLineTypeScale = this.readHeaderNumber("LTSCALE", 1);
    this.referenceExtent = this.resolveReferenceExtent();
  }

  normalize(): DwgImportResult {
    this.readLineTypes();
    this.readLayers();
    this.readTextStyles();
    this.readBlocks();

    const sourceEntities = asRecordArray(this.database["entities"]);
    const attachedAttributeHandles = new Set(
      sourceEntities
        .filter((entity) => entityType(entity) === "INSERT")
        .flatMap((insert) =>
          asRecordArray(insert["attribs"] ?? insert["attributes"]),
        )
        .map((attribute) => stringValue(attribute, ["handle"], ""))
        .filter(Boolean),
    );
    const modelEntities = sourceEntities.filter(
      (entity) =>
        entityType(entity) !== "ATTRIB" ||
        !attachedAttributeHandles.has(stringValue(entity, ["handle"], "")),
    );

    for (const sourceEntity of sourceEntities) {
      const type = entityType(sourceEntity);
      this.sourceEntityTypes.set(
        type,
        (this.sourceEntityTypes.get(type) ?? 0) + 1,
      );
    }

    const context: ExpansionContext = {
      transform: IDENTITY_TRANSFORM,
      inheritedLayerName: null,
      inheritedColor: null,
      inheritedLineStyle: null,
      idPrefix: "MODEL",
      depth: 0,
      blockStack: new Set<string>(),
      skippedAttdefTags: new Set<string>(),
    };

    const headerBounds = this.resolveHeaderBounds();
    const shouldStream =
      headerBounds !== null &&
      this.estimateExpandedEntityCount(modelEntities) >=
        (this.options.streamingEntityLimit ?? STREAMING_RENDER_ENTITY_LIMIT);
    let entities: CadDrawingEntity[];
    let layers: CadDrawingLayer[];
    let bounds: CadBounds;
    let coordinateOffset: CadPoint | null;
    let totalEntityCount: number;
    let preparedRenderScene: CadPreparedRenderScene | undefined;

    if (shouldStream) {
      const streamed = this.streamExpandedDrawing(
        modelEntities,
        context,
        headerBounds,
      );
      entities = streamed.detailEntities;
      layers = streamed.layers;
      bounds = streamed.bounds;
      coordinateOffset = streamed.coordinateOffset;
      totalEntityCount = streamed.totalEntityCount;
      preparedRenderScene = streamed.preparedRenderScene;
      this.warnings.add(
        "Büyük çizim, tarayıcı belleğini korumak için Worker içinde akış halinde kompaktlaştırıldı.",
      );
    } else {
      entities = [];

      modelEntities.forEach((entity, index) => {
        appendItems(entities, this.expandEntity(entity, context, index));
      });

      const rawBounds = this.calculateBounds(entities);
      coordinateOffset = this.resolveCoordinateOffset(rawBounds);

      if (coordinateOffset) {
        this.translateEntitiesInPlace(entities, coordinateOffset);
        this.warnings.add(
          "Çok büyük dünya koordinatları tarayıcı hassasiyetini korumak için yerel çizim başlangıcına taşındı.",
        );
      }

      layers = this.createDrawingLayers(entities);
      bounds = coordinateOffset
        ? {
            minX: rawBounds.minX - coordinateOffset.x,
            minY: rawBounds.minY - coordinateOffset.y,
            maxX: rawBounds.maxX - coordinateOffset.x,
            maxY: rawBounds.maxY - coordinateOffset.y,
            width: rawBounds.width,
            height: rawBounds.height,
          }
        : rawBounds;
      totalEntityCount = entities.length;
    }

    if (totalEntityCount === 0) {
      throw new Error(
        sourceEntities.length === 0
          ? "DWG model alanında çizim nesnesi bulunamadı."
          : "DWG dosyasında uygulamanın gösterebildiği bir çizim nesnesi bulunamadı.",
      );
    }

    const unknownFromLibreDwg = Math.max(
      0,
      Math.trunc(this.options.libredwgUnknownEntityCount ?? 0),
    );

    if (unknownFromLibreDwg > 0) {
      this.warnings.add(
        `Kaynak DWG içindeki ${unknownFromLibreDwg} özel kayıt çizim geometrisi olmadığı için bilgi notu olarak atlandı.`,
      );
    }

    const unsupportedByApplication = [
      ...this.unsupportedEntityTypes.values(),
    ].reduce((total, count) => total + count, 0);

    if (unsupportedByApplication > 0) {
      const names = [...this.unsupportedEntityTypes.keys()]
        .slice(0, 8)
        .join(", ");
      this.warnings.add(
        `${unsupportedByApplication} nesne uygulama tarafından çizilemedi${names ? ` (${names})` : ""}.`,
      );
    }
    // LibreDWG'nin num_unknown değeri çoğu gerçek projede sözlük/özel uygulama
    // kaydı gibi çizim geometrisi olmayan kayıtları da içerir. Bunları kullanıcıya
    // eksik çizilmiş nesne (“5 uyumsuz”) gibi göstermeyiz; yalnız gerçekten
    // dönüştürülemeyen görünür uygulama nesneleri uyumluluk sayacına girer.
    const unsupportedEntityCount = unsupportedByApplication;

    const drawing: CadDrawing = {
      fileName: this.fileName,
      entities,
      layers,
      bounds,
      unsupportedEntityCount,
      unit: this.resolveUnit(),
      ...(coordinateOffset ? { coordinateOffset } : {}),
      totalEntityCount,
      ...(preparedRenderScene ? { preparedRenderScene } : {}),
    };

    const summary: CadImportSummary = {
      format: "dwg",
      entityCount: totalEntityCount,
      sourceEntityCount: sourceEntities.length,
      layerNames: layers.map((layer) => layer.name),
      entityTypes: Object.fromEntries(
        [...this.sourceEntityTypes.entries()].sort(([first], [second]) =>
          first.localeCompare(second),
        ),
      ),
      unsupportedEntityCount,
      unsupportedEntityTypes: Object.fromEntries(
        [...this.unsupportedEntityTypes.entries()].sort(([first], [second]) =>
          first.localeCompare(second),
        ),
      ),
      warnings: [...this.warnings],
      sourceVersion: this.resolveSourceVersion(),
    };

    return { drawing, summary };
  }

  private estimateExpandedEntityCount(
    modelEntities: readonly UnknownRecord[],
  ): number {
    let estimate = modelEntities.length;

    for (const entity of modelEntities) {
      const type = entityType(entity);

      if (type !== "INSERT" && type !== "MINSERT" && type !== "DIMENSION") {
        continue;
      }

      const blockName = normalizeName(
        stringValue(entity, ["name", "blockName"], ""),
      );
      const blockEntityCount = asRecordArray(
        this.blocks.get(blockName)?.["entities"],
      ).length;
      const rows = Math.max(
        1,
        Math.trunc(finiteNumber(entity["rowCount"] ?? entity["rows"], 1)),
      );
      const columns = Math.max(
        1,
        Math.trunc(finiteNumber(entity["columnCount"] ?? entity["columns"], 1)),
      );
      estimate += blockEntityCount * rows * columns;

      if (estimate >= STREAMING_RENDER_ENTITY_LIMIT) {
        return estimate;
      }
    }

    return estimate;
  }

  private resolveHeaderBounds(): CadBounds | null {
    const minimum = point2d(this.readHeaderValue("EXTMIN"));
    const maximum = point2d(this.readHeaderValue("EXTMAX"));

    if (
      !minimum ||
      !maximum ||
      maximum.x <= minimum.x ||
      maximum.y <= minimum.y ||
      !Number.isFinite(maximum.x - minimum.x) ||
      !Number.isFinite(maximum.y - minimum.y)
    ) {
      return null;
    }

    return {
      minX: minimum.x,
      minY: minimum.y,
      maxX: maximum.x,
      maxY: maximum.y,
      width: maximum.x - minimum.x,
      height: maximum.y - minimum.y,
    };
  }

  private streamExpandedDrawing(
    modelEntities: readonly UnknownRecord[],
    context: ExpansionContext,
    headerBounds: CadBounds,
  ): StreamedDrawingData {
    const sceneBuilder = new CadRenderSceneBuilder(
      resolveSpatialCellSize(headerBounds),
    );
    const boundsBuilder = new CadBoundsBuilder();
    const countByName = new Map<string, number>();
    const displayNameByKey = new Map<string, string>();
    const colorByKey = new Map<string, string>();
    const coordinateOffset = this.resolveCoordinateOffset(headerBounds);
    let totalEntityCount = 0;

    const emit = (entity: CadDrawingEntity): void => {
      if (coordinateOffset) {
        this.translateEntityInPlace(entity, coordinateOffset);
      }

      totalEntityCount += 1;
      sceneBuilder.add(entity);
      boundsBuilder.add(entity);

      const key = normalizeName(entity.layerName);
      countByName.set(key, (countByName.get(key) ?? 0) + 1);
      displayNameByKey.set(key, entity.layerName);
      colorByKey.set(key, entity.color);
    };

    modelEntities.forEach((entity, index) => {
      this.emitExpandedEntity(entity, context, index, emit);
    });

    if (coordinateOffset) {
      this.warnings.add(
        "Çok büyük dünya koordinatları tarayıcı hassasiyetini korumak için yerel çizim başlangıcına taşındı.",
      );
    }

    const preparedRenderScene = sceneBuilder.finish(totalEntityCount);

    return {
      detailEntities: preparedRenderScene.detailEntities,
      preparedRenderScene,
      layers: this.createDrawingLayersFromStatistics(
        countByName,
        displayNameByKey,
        colorByKey,
      ),
      bounds: boundsBuilder.finish(),
      totalEntityCount,
      coordinateOffset,
    };
  }

  private emitExpandedEntity(
    sourceEntity: UnknownRecord,
    context: ExpansionContext,
    index: number,
    emit: (entity: CadDrawingEntity) => void,
  ): void {
    const type = entityType(sourceEntity);
    const attributeFlags = Math.trunc(finiteNumber(sourceEntity["flags"], 0));

    if (
      sourceEntity["isVisible"] === false ||
      sourceEntity["invisible"] === true ||
      ((type === "ATTRIB" || type === "ATTDEF") && (attributeFlags & 1) === 1)
    ) {
      return;
    }

    if (NON_DRAWING_ENTITY_TYPES.has(type)) {
      return;
    }

    if (type === "INSERT" || type === "MINSERT") {
      this.emitExpandedInsert(sourceEntity, context, index, emit);
      return;
    }

    if (type === "DIMENSION") {
      this.emitExpandedDimension(sourceEntity, context, index, emit);
      return;
    }

    if (type === "ATTDEF") {
      const tag = normalizeName(
        stringValue(sourceEntity, ["tag", "attrTag"], ""),
      );

      if (tag && context.skippedAttdefTags.has(tag)) {
        return;
      }
    }

    if (
      (type === "ATTRIB" || type === "ATTDEF") &&
      this.isBlankAttribute(sourceEntity)
    ) {
      return;
    }

    const converted = this.convertSimpleEntity(sourceEntity, context, index);

    if (!converted) {
      const fallback = this.createCompatibilityFallback(
        sourceEntity,
        context,
        index,
      );
      if (fallback) {
        emit(this.transformEntity(fallback, context.transform));
        return;
      }
      this.markUnsupported(type);
      return;
    }

    emit(this.transformEntity(converted, context.transform));
  }

  private emitExpandedInsert(
    insert: UnknownRecord,
    parentContext: ExpansionContext,
    index: number,
    emit: (entity: CadDrawingEntity) => void,
  ): void {
    const blockName = stringValue(insert, ["name", "blockName"], "");
    const normalizedBlockName = normalizeName(blockName);
    const block = this.blocks.get(normalizedBlockName);

    if (!block) {
      const fallback = this.createCompatibilityFallback(
        insert,
        parentContext,
        index,
      );
      if (fallback)
        emit(this.transformEntity(fallback, parentContext.transform));
      else this.markUnsupported(`INSERT:${blockName || "ADSIZ"}`);
      this.warnings.add(
        `Bulunamayan INSERT bloğu uyumluluk konumuyla korundu: ${blockName || "(adsız)"}`,
      );
      return;
    }

    if (parentContext.depth >= MAX_BLOCK_DEPTH) {
      const fallback = this.createCompatibilityFallback(
        insert,
        parentContext,
        index,
      );
      if (fallback)
        emit(this.transformEntity(fallback, parentContext.transform));
      else this.markUnsupported("INSERT:MAX_DEPTH");
      this.warnings.add(`Blok açılım sınırı aşıldı: ${blockName}`);
      return;
    }

    if (parentContext.blockStack.has(normalizedBlockName)) {
      const fallback = this.createCompatibilityFallback(
        insert,
        parentContext,
        index,
      );
      if (fallback)
        emit(this.transformEntity(fallback, parentContext.transform));
      else this.markUnsupported("INSERT:CYCLIC_REFERENCE");
      this.warnings.add(
        `Döngüsel blok referansı uyumluluk konumuyla korundu: ${blockName}`,
      );
      return;
    }

    const insertLayerName = this.resolveLayerName(insert, parentContext);
    const insertColor = this.resolveColor(
      insert,
      insertLayerName,
      parentContext.inheritedColor,
    );
    const insertLineStyle = this.resolveLineStyle(
      insert,
      insertLayerName,
      parentContext.inheritedLineStyle,
    );
    const insertHandle = stringValue(insert, ["handle"], `${index + 1}`);
    const attributes = asRecordArray(insert["attribs"] ?? insert["attributes"]);
    const overriddenTags = new Set(
      attributes
        .map((attribute) =>
          normalizeName(stringValue(attribute, ["tag", "attrTag"], "")),
        )
        .filter(Boolean),
    );
    const rowCount = Math.max(
      1,
      Math.trunc(finiteNumber(insert["rowCount"] ?? insert["rows"], 1)),
    );
    const columnCount = Math.max(
      1,
      Math.trunc(finiteNumber(insert["columnCount"] ?? insert["columns"], 1)),
    );
    const rowSpacing = finiteNumber(insert["rowSpacing"], 0);
    const columnSpacing = finiteNumber(insert["columnSpacing"], 0);
    const blockEntities = asRecordArray(block["entities"]);
    const blockStack = new Set(parentContext.blockStack);
    blockStack.add(normalizedBlockName);

    for (let row = 0; row < rowCount; row += 1) {
      for (let column = 0; column < columnCount; column += 1) {
        const localTransform = this.createInsertTransform(
          insert,
          point2d(block["basePoint"]) ?? { x: 0, y: 0 },
          column * columnSpacing,
          row * rowSpacing,
        );
        const context: ExpansionContext = {
          transform: multiplyTransforms(
            parentContext.transform,
            localTransform,
          ),
          inheritedLayerName: insertLayerName,
          inheritedColor: insertColor,
          inheritedLineStyle: insertLineStyle,
          idPrefix: `${parentContext.idPrefix}-INSERT-${insertHandle}-${row}-${column}`,
          depth: parentContext.depth + 1,
          blockStack,
          skippedAttdefTags: overriddenTags,
        };

        blockEntities.forEach((entity, entityIndex) => {
          this.emitExpandedEntity(entity, context, entityIndex, emit);
        });

        const attributeContext: ExpansionContext = {
          ...context,
          transform: parentContext.transform,
          idPrefix: `${context.idPrefix}-ATTRIB`,
        };

        attributes.forEach((attribute, attributeIndex) => {
          this.emitExpandedEntity(
            attribute,
            attributeContext,
            attributeIndex,
            emit,
          );
        });
      }
    }
  }

  private emitExpandedDimension(
    dimension: UnknownRecord,
    parentContext: ExpansionContext,
    index: number,
    emit: (entity: CadDrawingEntity) => void,
  ): void {
    const blockName = stringValue(dimension, ["name", "blockName"], "");
    const normalizedBlockName = normalizeName(blockName);
    const block = this.blocks.get(normalizedBlockName);

    if (!block) {
      this.createFallbackDimension(dimension, parentContext, index).forEach(
        emit,
      );
      return;
    }

    if (parentContext.depth >= MAX_BLOCK_DEPTH) {
      this.createFallbackDimension(
        dimension,
        parentContext,
        index,
        false,
      ).forEach(emit);
      this.warnings.add(`Ölçülendirme blok açılım sınırı aşıldı: ${blockName}`);
      return;
    }

    if (parentContext.blockStack.has(normalizedBlockName)) {
      this.createFallbackDimension(
        dimension,
        parentContext,
        index,
        false,
      ).forEach(emit);
      this.warnings.add(
        `Döngüsel ölçülendirme bloğu temel geometrisiyle korundu: ${blockName}`,
      );
      return;
    }

    const handle = stringValue(dimension, ["handle"], `${index + 1}`);
    const insertion = point2d(dimension["insertionPoint"]) ?? { x: 0, y: 0 };
    const layerName = this.resolveLayerName(dimension, parentContext);
    const context: ExpansionContext = {
      ...parentContext,
      transform: multiplyTransforms(
        parentContext.transform,
        translationTransform(insertion.x, insertion.y),
      ),
      inheritedLayerName: layerName,
      inheritedColor: this.resolveColor(
        dimension,
        layerName,
        parentContext.inheritedColor,
      ),
      inheritedLineStyle: this.resolveLineStyle(
        dimension,
        layerName,
        parentContext.inheritedLineStyle,
      ),
      idPrefix: `${parentContext.idPrefix}-DIMENSION-${handle}`,
      depth: parentContext.depth + 1,
      blockStack: new Set([...parentContext.blockStack, normalizedBlockName]),
      skippedAttdefTags: new Set<string>(),
    };

    asRecordArray(block["entities"]).forEach((entity, entityIndex) => {
      this.emitExpandedEntity(entity, context, entityIndex, emit);
    });
  }

  private expandEntity(
    sourceEntity: UnknownRecord,
    context: ExpansionContext,
    index: number,
  ): CadDrawingEntity[] {
    const type = entityType(sourceEntity);
    const attributeFlags = Math.trunc(finiteNumber(sourceEntity["flags"], 0));

    if (
      sourceEntity["isVisible"] === false ||
      sourceEntity["invisible"] === true ||
      ((type === "ATTRIB" || type === "ATTDEF") && (attributeFlags & 1) === 1)
    ) {
      return [];
    }

    if (NON_DRAWING_ENTITY_TYPES.has(type)) {
      return [];
    }

    if (type === "INSERT" || type === "MINSERT") {
      return this.expandInsert(sourceEntity, context, index);
    }

    if (type === "DIMENSION") {
      return this.expandDimension(sourceEntity, context, index);
    }

    if (type === "ATTDEF") {
      const tag = normalizeName(
        stringValue(sourceEntity, ["tag", "attrTag"], ""),
      );

      if (tag && context.skippedAttdefTags.has(tag)) {
        return [];
      }
    }

    if (
      (type === "ATTRIB" || type === "ATTDEF") &&
      this.isBlankAttribute(sourceEntity)
    ) {
      return [];
    }

    const converted = this.convertSimpleEntity(sourceEntity, context, index);

    if (!converted) {
      const fallback = this.createCompatibilityFallback(
        sourceEntity,
        context,
        index,
      );
      if (fallback) return [this.transformEntity(fallback, context.transform)];
      this.markUnsupported(type);
      return [];
    }

    return [this.transformEntity(converted, context.transform)];
  }

  private convertSimpleEntity(
    entity: UnknownRecord,
    context: ExpansionContext,
    index: number,
  ): CadDrawingEntity | null {
    const type = entityType(entity);
    const base = this.createBaseEntity(entity, context, index);

    switch (type) {
      case "LINE": {
        const start = point2d(entity["startPoint"] ?? entity["start"]);
        const end = point2d(entity["endPoint"] ?? entity["end"]);

        return start && end
          ? {
              ...base,
              type: "line",
              start,
              end,
            }
          : null;
      }

      case "RAY":
      case "XLINE": {
        const start = point2d(
          entity["firstPoint"] ??
            entity["startPoint"] ??
            entity["basePoint"] ??
            entity["point"] ??
            entity["position"],
        );
        const direction = point2d(
          entity["unitDirection"] ??
            entity["directionVector"] ??
            entity["unitDirectionVector"],
        );

        if (!start || !direction) {
          return null;
        }

        const extent =
          type === "RAY" ? this.referenceExtent * 2 : this.referenceExtent * 4;
        const directionLength = Math.hypot(direction.x, direction.y) || 1;
        const dx = (direction.x / directionLength) * extent;
        const dy = (direction.y / directionLength) * extent;

        return {
          ...base,
          type: "line",
          start: type === "RAY" ? start : { x: start.x - dx, y: start.y - dy },
          end: { x: start.x + dx, y: start.y + dy },
        };
      }

      case "CIRCLE":
        return this.convertCircle(entity, base);

      case "ARC":
        return this.convertArc(entity, base);

      case "POINT": {
        const position = this.ocsPoint(
          entity["position"],
          entity["extrusionDirection"],
        );

        return position
          ? {
              ...base,
              type: "point",
              position,
            }
          : null;
      }

      case "LWPOLYLINE":
      case "POLYLINE":
      case "POLYLINE_2D":
      case "POLYLINE2D":
      case "POLYLINE_3D":
      case "POLYLINE3D":
        return this.convertPolyline(entity, base, type);

      case "LEADER":
      case "HELIX": {
        const points = asRecordArray(
          entity["vertices"] ??
            entity["points"] ??
            entity["fitPoints"] ??
            entity["controlPoints"],
        )
          .map((point) => this.ocsPoint(point, entity["extrusionDirection"]))
          .filter((point): point is CadPoint => point !== null);

        return points.length >= 2
          ? ({
              ...base,
              type: "polyline",
              points,
              closed: false,
            } as CadPolylineEntity)
          : null;
      }

      case "ELLIPSE":
        return this.convertEllipse(entity, base);

      case "SPLINE":
        return this.convertSpline(entity, base);

      case "TEXT":
      case "MTEXT":
      case "ATTRIB":
      case "ATTDEF":
        return this.convertText(entity, base, type);

      case "SOLID":
      case "TRACE":
      case "3DFACE":
        return this.convertFace(entity, base, type);

      case "HATCH":
      case "GRADIENT_HATCH":
        return this.convertHatch(entity, base);

      case "WIPEOUT":
        return this.convertWipeout(entity, base);

      default:
        return null;
    }
  }

  private createBaseEntity(
    entity: UnknownRecord,
    context: ExpansionContext,
    index: number,
  ): Omit<CadDrawingEntity, "type"> {
    const layerName = this.resolveLayerName(entity, context);
    const color = this.resolveColor(entity, layerName, context.inheritedColor);
    const lineStyle = this.resolveLineStyle(
      entity,
      layerName,
      context.inheritedLineStyle,
    );
    const handle = stringValue(entity, ["handle"], `${index + 1}`);

    return {
      id: `${context.idPrefix}-${entityType(entity)}-${handle}`,
      layerName,
      color,
      lineStyle,
    } as Omit<CadDrawingEntity, "type">;
  }

  private convertCircle(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
  ): CadDrawingEntity | null {
    const center = this.ocsPoint(
      entity["center"],
      entity["extrusionDirection"],
    );
    const radius = positiveNumber(entity["radius"], 0);

    if (!center || radius <= 0) {
      return null;
    }

    return {
      ...base,
      type: "circle",
      center,
      radius,
    } as CadDrawingEntity;
  }

  private convertArc(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
  ): CadDrawingEntity | null {
    const center = this.ocsPoint(
      entity["center"],
      entity["extrusionDirection"],
    );
    const radius = positiveNumber(entity["radius"], 0);

    if (!center || radius <= 0) {
      return null;
    }

    return {
      ...base,
      type: "arc",
      center,
      radius,
      startAngle: finiteNumber(entity["startAngle"], 0),
      endAngle: finiteNumber(entity["endAngle"], Math.PI * 2),
    } as CadDrawingEntity;
  }

  private convertPolyline(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
    type: string,
  ): CadPolylineEntity | null {
    const rawVertices = asRecordArray(entity["vertices"] ?? entity["points"]);

    if (rawVertices.length < 2) {
      return null;
    }

    const elevation = finiteNumber(entity["elevation"], 0);
    const normal = point3d(entity["extrusionDirection"]);
    const is3d = type.includes("3D");
    const defaultStartWidth = nullablePositiveNumber(entity["startWidth"]);
    const defaultEndWidth = nullablePositiveNumber(entity["endWidth"]);
    const vertices = rawVertices
      .map((vertex): PolylineVertex | null => {
        const rawPoint = point3d(vertex) ?? point3d(vertex["position"]);

        if (!rawPoint) {
          return null;
        }

        const position = is3d
          ? { x: rawPoint.x, y: rawPoint.y }
          : this.ocsPoint(
              { x: rawPoint.x, y: rawPoint.y, z: rawPoint.z || elevation },
              normal,
            );

        return position
          ? {
              ...position,
              bulge: finiteNumber(vertex["bulge"], 0),
              startWidth:
                nullablePositiveNumber(vertex["startWidth"]) ??
                defaultStartWidth,
              endWidth:
                nullablePositiveNumber(vertex["endWidth"]) ?? defaultEndWidth,
            }
          : null;
      })
      .filter((vertex): vertex is PolylineVertex => vertex !== null);

    if (vertices.length < 2) {
      return null;
    }

    const flag = Math.trunc(finiteNumber(entity["flag"] ?? entity["flags"], 0));
    const closed =
      booleanValue(entity["closed"] ?? entity["isClosed"] ?? entity["shape"]) ||
      (flag & 1) === 1;
    const constantWidth = nullablePositiveNumber(entity["constantWidth"]);
    const geometry = this.createPolylineGeometry(
      vertices,
      closed,
      constantWidth,
    );

    return {
      ...base,
      type: "polyline",
      points: geometry.points,
      closed,
      ...(geometry.widthSegments.length > 0
        ? {
            widthSegments: geometry.widthSegments,
            widthPolygons: geometry.widthPolygons,
          }
        : {}),
    } as CadPolylineEntity;
  }

  private convertEllipse(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
  ): CadEllipseEntity | null {
    const center = this.ocsPoint(
      entity["center"],
      entity["extrusionDirection"],
    );
    const majorAxisRaw = point3d(
      entity["majorAxisEndPoint"] ??
        entity["majorAxisVector"] ??
        entity["majorAxis"],
    );
    const majorAxisVector = majorAxisRaw
      ? this.ocsVector(majorAxisRaw, entity["extrusionDirection"])
      : null;
    const axisRatio = Math.abs(
      finiteNumber(entity["axisRatio"] ?? entity["minorMajorRatio"], 0),
    );

    if (!center || !majorAxisVector || axisRatio <= 0) {
      return null;
    }

    const startParameter = finiteNumber(
      entity["startAngle"] ?? entity["startParameter"],
      0,
    );
    const endParameter = finiteNumber(
      entity["endAngle"] ?? entity["endParameter"],
      Math.PI * 2,
    );
    const points = this.sampleEllipse(
      center,
      majorAxisVector,
      axisRatio,
      startParameter,
      endParameter,
    );
    const closed =
      Math.abs(normalizedSweep(startParameter, endParameter) - Math.PI * 2) <
      1e-5;

    return {
      ...base,
      type: "ellipse",
      center,
      majorAxisVector,
      axisRatio,
      startParameter,
      endParameter,
      points,
      closed,
    } as CadEllipseEntity;
  }

  private convertSpline(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
  ): CadSplineEntity | null {
    const controlPoints = asArray(entity["controlPoints"])
      .map(point2d)
      .filter((point): point is CadPoint => point !== null);
    const fitPoints = asArray(entity["fitPoints"])
      .map(point2d)
      .filter((point): point is CadPoint => point !== null);
    const degree = Math.max(1, Math.trunc(finiteNumber(entity["degree"], 3)));
    const knots = asArray(entity["knots"])
      .map((value) => finiteNumber(value, Number.NaN))
      .filter(Number.isFinite);
    const weights = asArray(entity["weights"])
      .map((value) => finiteNumber(value, 1))
      .slice(0, controlPoints.length);
    const flag = Math.trunc(finiteNumber(entity["flag"] ?? entity["flags"], 0));
    const closed =
      booleanValue(entity["closed"] ?? entity["isClosed"]) || (flag & 1) === 1;
    const points =
      controlPoints.length >= 2
        ? this.sampleSpline(controlPoints, degree, knots, weights)
        : fitPoints;

    if (points.length < 2) {
      return null;
    }

    return {
      ...base,
      type: "spline",
      degree,
      controlPoints: controlPoints.length > 0 ? controlPoints : fitPoints,
      knots,
      weights,
      points,
      closed,
    } as CadSplineEntity;
  }

  private convertText(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
    sourceType: "TEXT" | "MTEXT" | "ATTRIB" | "ATTDEF",
  ): CadTextEntity | null {
    const nestedText = asRecord(entity["text"]);
    const embeddedMText = asRecord(entity["mtext"]);
    const textSource =
      sourceType === "ATTRIB" || sourceType === "ATTDEF"
        ? { ...entity, ...nestedText }
        : entity;
    const horizontal = Math.trunc(
      finiteNumber(
        textSource["halign"] ??
          textSource["horizontalAlignment"] ??
          textSource["horizontalJustification"],
        0,
      ),
    );
    const vertical = Math.trunc(
      finiteNumber(
        textSource["valign"] ??
          textSource["verticalAlignment"] ??
          textSource["verticalJustification"],
        0,
      ),
    );
    const styleName = stringValue(
      textSource,
      ["styleName", "textStyleName", "style"],
      "STANDARD",
    );
    const style =
      this.textStyleDefinitions.get(normalizeName(styleName)) ??
      this.textStyleDefinitions.get("STANDARD");
    const rawText = stringValue(
      textSource,
      ["text", "value", "defaultValue", "textValue"],
      stringValue(embeddedMText, ["text", "value"], ""),
    );
    const text = cleanCadText(rawText);
    const inlineFormatting = parsePrimaryMTextFormatting(rawText);

    if (!text) {
      return null;
    }

    const sourceHeight = positiveNumber(
      textSource["textHeight"] ??
        textSource["height"] ??
        embeddedMText["textHeight"],
      style?.fixedHeight ?? 10,
    );
    const height = style?.fixedHeight ?? sourceHeight;
    const sourceWidthFactor = positiveNumber(
      textSource["xScale"] ?? textSource["widthFactor"],
      (style?.widthFactor ?? 1) * (inlineFormatting.widthFactor ?? 1),
    );
    const rotationRadians = finiteNumber(
      textSource["rotation"] ??
        textSource["rotationAngle"] ??
        textSource["textRotation"],
      0,
    );
    const extrusion =
      textSource["extrusionDirection"] ?? embeddedMText["extrusionDirection"];
    const startPoint = this.ocsPoint(
      textSource["startPoint"] ??
        textSource["insertionPoint"] ??
        textSource["position"],
      extrusion,
    );
    const alignmentPoint = this.ocsPoint(
      entity["alignmentPoint"] ??
        textSource["alignmentPoint"] ??
        textSource["endPoint"] ??
        embeddedMText["insertionPoint"],
      extrusion,
    );
    const referenceWidth = nullablePositiveNumber(
      textSource["rectWidth"] ??
        embeddedMText["rectWidth"] ??
        textSource["referenceWidth"] ??
        textSource["width"],
    );
    const extents = asRecord(textSource["extents"] ?? embeddedMText["extents"]);
    const libreExtents = resolveLibreTextExtents(
      textSource,
      embeddedMText,
      referenceWidth,
      height,
      text,
    );
    const actualWidth = nullablePositiveNumber(
      textSource["actualWidth"] ??
        embeddedMText["actualWidth"] ??
        extents["width"] ??
        libreExtents.width,
    );
    const actualHeight = nullablePositiveNumber(
      textSource["actualHeight"] ??
        embeddedMText["actualHeight"] ??
        extents["height"] ??
        libreExtents.height,
    );
    const generationFlags = Math.trunc(
      finiteNumber(
        textSource["generationFlag"] ?? textSource["generationFlags"],
        0,
      ),
    );
    const rawOblique = textSource["obliqueAngle"];
    const obliqueAngle =
      rawOblique === undefined
        ? (style?.obliqueAngle ?? 0)
        : radiansToDegrees(finiteNumber(rawOblique, 0));
    let position: CadPoint;
    let resolvedHeight = height;
    let rotation = normalizeDegrees(radiansToDegrees(rotationRadians));
    let horizontalAlignment: "left" | "center" | "right";
    let verticalAlignment: "baseline" | "bottom" | "middle" | "top";
    let widthFactor = sourceWidthFactor;
    let lines: string[];

    if (sourceType === "MTEXT") {
      const insertionPoint = this.ocsPoint(
        textSource["insertionPoint"] ??
          textSource["position"] ??
          embeddedMText["insertionPoint"],
        extrusion,
      );

      if (!insertionPoint) {
        return null;
      }

      position = insertionPoint;
      const attachment = Math.trunc(
        finiteNumber(
          textSource["attachmentPoint"] ?? embeddedMText["attachmentPoint"],
          1,
        ),
      );
      const mtextAlignment = this.resolveMTextAttachment(attachment);
      horizontalAlignment = mtextAlignment.horizontal;
      verticalAlignment = mtextAlignment.vertical;

      const direction = this.ocsVector(
        textSource["direction"] ??
          textSource["directionVector"] ??
          textSource["xAxisDirection"] ??
          embeddedMText["direction"] ??
          embeddedMText["directionVector"] ??
          embeddedMText["xAxisDirection"],
        extrusion,
      );

      // LibreDWG, MTEXT nesnelerinde gerçek taban yönünü `direction` alanında
      // verirken `rotation` alanını çoğu dosyada sıfır bırakır. Yalnızca
      // rotation değerine bakmak 90° ve eğik yazıların yatay görünmesine neden
      // oluyordu. Yön vektörü varsa açı için her zaman onu esas alırız.
      if (direction && Math.hypot(direction.x, direction.y) > EPSILON) {
        rotation = normalizeDegrees(
          radiansToDegrees(Math.atan2(direction.y, direction.x)),
        );
      }

      lines = this.wrapTextLines(
        text,
        referenceWidth,
        resolvedHeight,
        widthFactor,
        actualWidth,
        actualHeight,
      );
    } else {
      const layout = this.createSingleLineTextLayout(
        startPoint,
        alignmentPoint,
        horizontal,
        vertical,
        height,
        rotation,
        sourceWidthFactor,
        text,
      );

      if (!layout) {
        return null;
      }

      position = layout.position;
      resolvedHeight = layout.height;
      rotation = layout.rotation;
      horizontalAlignment = layout.horizontalAlignment;
      verticalAlignment = layout.verticalAlignment;
      widthFactor = layout.widthFactor;
      lines = cleanCadTextLines(text);
    }

    return {
      ...base,
      type: "text",
      position,
      text: lines.join("\n"),
      height: resolvedHeight,
      rotation,
      sourceType,
      lines,
      horizontalAlignment,
      verticalAlignment,
      drawingDirection: this.resolveTextDirection(textSource, style),
      widthFactor,
      obliqueAngle,
      styleName: style?.name ?? styleName,
      fontFamily:
        inlineFormatting.fontFamily ??
        style?.fontFamily ??
        resolveCadFontFamily(styleName, null),
      fontFileName: style?.fontFileName ?? null,
      fontWeight: inlineFormatting.fontWeight ?? style?.fontWeight ?? 400,
      fontStyle: inlineFormatting.fontStyle ?? style?.fontStyle ?? "normal",
      referenceWidth,
      actualWidth,
      actualHeight,
      lineSpacingFactor: positiveNumber(
        textSource["lineSpacing"] ?? textSource["lineSpacingFactor"],
        1,
      ),
      mirroredX: (generationFlags & 2) === 2 || Boolean(style?.mirroredX),
      mirroredY: (generationFlags & 4) === 4 || Boolean(style?.mirroredY),
      backgroundFill: {
        enabled: booleanValue(
          textSource["backgroundFill"] ?? textSource["hasBackgroundFill"],
        ),
        useDrawingBackground:
          booleanValue(textSource["useDrawingBackgroundColor"]) ||
          (Math.trunc(finiteNumber(textSource["backgroundFill"], 0)) & 2) === 2,
        color: numericColor(
          textSource["backgroundFillColor"] ?? textSource["backgroundColor"],
        ),
        scale: positiveNumber(
          textSource["fillBoxScale"] ??
            textSource["backgroundScale"] ??
            textSource["backgroundFillScale"],
          1.5,
        ),
      },
    } as CadTextEntity;
  }

  private convertFace(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
    type: string,
  ): CadPolylineEntity | null {
    const propertyNames =
      type === "3DFACE"
        ? ["corner1", "corner2", "corner3", "corner4"]
        : ["corner1", "corner2", "corner4", "corner3"];
    const points = propertyNames
      .map((name) => point2d(entity[name]))
      .filter((point): point is CadPoint => point !== null);

    if (points.length < 3) {
      return null;
    }

    const uniquePoints = points.filter(
      (point, index) => index === 0 || !pointsEqual(point, points[index - 1]),
    );

    if (
      uniquePoints.length > 2 &&
      pointsEqual(uniquePoints[0], uniquePoints[uniquePoints.length - 1])
    ) {
      uniquePoints.pop();
    }

    return {
      ...base,
      type: "polyline",
      points: uniquePoints,
      closed: true,
    } as CadPolylineEntity;
  }

  private convertHatch(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
  ): CadDrawingEntity | null {
    const boundaryPaths = asRecordArray(
      entity["boundaryPaths"] ?? entity["paths"] ?? entity["loops"],
    );
    const loops = boundaryPaths
      .map((path) => this.convertHatchBoundary(path))
      .filter((loop): loop is CadHatchLoop => loop !== null);

    if (loops.length === 0) {
      // Bazı DWG'lerde sıfır alanlı HATCH iki sınır noktasıyla saklanır.
      // Doldurulacak bir yüzey yoktur; ancak kaynak nesneyi kaybetmemek için
      // sınırı çizgi olarak koruruz.
      const fallbackPoints = boundaryPaths
        .map((path) =>
          asRecordArray(path["vertices"])
            .map(point2d)
            .filter((point): point is CadPoint => point !== null),
        )
        .find((points) => points.length >= 2);

      if (fallbackPoints) {
        return {
          ...base,
          type: "polyline",
          points: fallbackPoints,
          closed: false,
        } as CadPolylineEntity;
      }

      const seed = asArray(entity["seedPoints"]).map(point2d).find(Boolean) as
        CadPoint | undefined;

      return seed
        ? ({ ...base, type: "point", position: seed } as CadDrawingEntity)
        : null;
    }

    const styleValue = Math.trunc(
      finiteNumber(entity["style"] ?? entity["hatchStyle"], 0),
    );

    return {
      ...base,
      type: "hatch",
      patternName: stringValue(entity, ["patternName", "name"], "SOLID"),
      solidFill: booleanValue(entity["solidFill"] ?? entity["isSolidFill"]),
      associative: booleanValue(
        entity["associative"] ?? entity["associativity"],
      ),
      style: styleValue === 1 || styleValue === 2 ? styleValue : 0,
      patternAngle: finiteNumber(entity["patternAngle"] ?? entity["angle"], 0),
      patternScale: positiveNumber(
        entity["patternScale"] ?? entity["scale"],
        1,
      ),
      loops,
    } as CadDrawingEntity;
  }

  private convertWipeout(
    entity: UnknownRecord,
    base: Omit<CadDrawingEntity, "type">,
  ): CadHatchEntity | null {
    const position = point2d(entity["position"] ?? entity["insertionPoint"]);
    const uPixel = point2d(entity["uPixel"] ?? entity["uVector"]);
    const vPixel = point2d(entity["vPixel"] ?? entity["vVector"]);

    if (!position || !uPixel || !vPixel) {
      return null;
    }

    const imageSize = point2d(entity["imageSize"]) ?? { x: 1, y: 1 };
    let clippingBoundary = asArray(
      entity["clippingBoundaryPath"] ??
        entity["clipBoundary"] ??
        entity["boundaryPoints"],
    )
      .map(point2d)
      .filter((point): point is CadPoint => point !== null);

    if (clippingBoundary.length < 3) {
      clippingBoundary = [
        { x: -0.5, y: -0.5 },
        { x: Math.max(imageSize.x - 0.5, 0.5), y: -0.5 },
        {
          x: Math.max(imageSize.x - 0.5, 0.5),
          y: Math.max(imageSize.y - 0.5, 0.5),
        },
        { x: -0.5, y: Math.max(imageSize.y - 0.5, 0.5) },
      ];
    }

    const points = clippingBoundary.map((point) => ({
      x: position.x + uPixel.x * (point.x + 0.5) + vPixel.x * (point.y + 0.5),
      y: position.y + uPixel.y * (point.x + 0.5) + vPixel.y * (point.y + 0.5),
    }));

    if (points.length < 3) return null;

    return {
      ...base,
      type: "hatch",
      patternName: "SOLID",
      solidFill: true,
      associative: false,
      style: 0,
      patternAngle: 0,
      patternScale: 1,
      loops: [{ points, external: true, outermost: true }],
      isWipeout: true,
    } as CadHatchEntity;
  }

  private convertHatchBoundary(path: UnknownRecord): CadHatchLoop | null {
    const flag = Math.trunc(
      finiteNumber(path["boundaryPathTypeFlag"] ?? path["typeFlag"], 0),
    );
    const rawVertices = asRecordArray(path["vertices"]);
    let points: CadPoint[] = [];

    if (rawVertices.length >= 2) {
      const vertices = rawVertices
        .map((vertex): PolylineVertex | null => {
          const position = point2d(vertex);
          return position
            ? {
                ...position,
                bulge: finiteNumber(vertex["bulge"], 0),
                startWidth: null,
                endWidth: null,
              }
            : null;
        })
        .filter((vertex): vertex is PolylineVertex => vertex !== null);

      points = this.createPolylineGeometry(
        vertices,
        booleanValue(path["isClosed"] ?? path["closed"]),
        null,
      ).points;
    } else {
      const edges = asRecordArray(path["edges"]);
      points = this.sampleHatchEdges(edges);
    }

    if (points.length < 3) {
      return null;
    }

    return {
      points,
      external: (flag & 1) === 1,
      outermost: (flag & 16) === 16,
    };
  }

  private sampleHatchEdges(edges: UnknownRecord[]): CadPoint[] {
    const result: CadPoint[] = [];

    for (const edge of edges) {
      const rawType = edge["type"] ?? edge["edgeType"];
      const type =
        typeof rawType === "string"
          ? rawType.toUpperCase()
          : finiteNumber(rawType, 0);
      let sampled: CadPoint[] = [];

      if (type === "LINE" || type === 1) {
        const start = point2d(edge["startPoint"] ?? edge["start"]);
        const end = point2d(edge["endPoint"] ?? edge["end"]);
        sampled = start && end ? [start, end] : [];
      } else if (type === "ARC" || type === 2) {
        const center = point2d(edge["center"]);
        const radius = positiveNumber(edge["radius"], 0);
        sampled =
          center && radius > 0
            ? sampleCircularArc(
                center,
                radius,
                finiteNumber(edge["startAngle"], 0),
                finiteNumber(edge["endAngle"], Math.PI * 2),
                booleanValue(
                  edge["isCCW"] ??
                    edge["isCounterClockwise"] ??
                    edge["counterClockwise"],
                  true,
                ),
              )
            : [];
      } else if (type === "ELLIPSE" || type === 3) {
        const center = point2d(edge["center"]);
        const major = point2d(
          edge["end"] ??
            edge["majorAxisEndPoint"] ??
            edge["majorAxisVector"] ??
            edge["majorAxis"],
        );
        const majorLength = major ? Math.hypot(major.x, major.y) : 0;
        const axisRatio =
          nullablePositiveNumber(edge["lengthOfMinorAxis"]) != null &&
          majorLength > EPSILON
            ? (nullablePositiveNumber(edge["lengthOfMinorAxis"]) ??
                majorLength) / majorLength
            : Math.abs(
                finiteNumber(edge["axisRatio"] ?? edge["minorMajorRatio"], 1),
              );
        sampled =
          center && major
            ? this.sampleEllipse(
                center,
                major,
                axisRatio,
                finiteNumber(edge["startAngle"] ?? edge["startParameter"], 0),
                finiteNumber(
                  edge["endAngle"] ?? edge["endParameter"],
                  Math.PI * 2,
                ),
              )
            : [];
      } else if (type === "SPLINE" || type === 4) {
        const controls = asArray(edge["controlPoints"])
          .map(point2d)
          .filter((point): point is CadPoint => point !== null);
        const edgeControls = asRecordArray(edge["controlPoints"]);
        sampled = this.sampleSpline(
          controls,
          Math.max(1, Math.trunc(finiteNumber(edge["degree"], 3))),
          asArray(edge["knots"]).map((value) => finiteNumber(value, 0)),
          asArray(edge["weights"]).length > 0
            ? asArray(edge["weights"]).map((value) => finiteNumber(value, 1))
            : edgeControls.map((point) => finiteNumber(point["weight"], 1)),
        );
      }

      for (const point of sampled) {
        if (
          result.length === 0 ||
          !pointsEqual(result[result.length - 1], point)
        ) {
          result.push(point);
        }
      }
    }

    return result;
  }

  private expandInsert(
    insert: UnknownRecord,
    parentContext: ExpansionContext,
    index: number,
  ): CadDrawingEntity[] {
    const blockName = stringValue(insert, ["name", "blockName"], "");
    const normalizedBlockName = normalizeName(blockName);
    const block = this.blocks.get(normalizedBlockName);

    if (!block) {
      const fallback = this.createCompatibilityFallback(
        insert,
        parentContext,
        index,
      );
      if (!fallback) this.markUnsupported(`INSERT:${blockName || "ADSIZ"}`);
      this.warnings.add(
        `Bulunamayan INSERT bloğu uyumluluk konumuyla korundu: ${blockName || "(adsız)"}`,
      );
      return fallback
        ? [this.transformEntity(fallback, parentContext.transform)]
        : [];
    }

    if (parentContext.depth >= MAX_BLOCK_DEPTH) {
      const fallback = this.createCompatibilityFallback(
        insert,
        parentContext,
        index,
      );
      if (!fallback) this.markUnsupported("INSERT:MAX_DEPTH");
      this.warnings.add(`Blok açılım sınırı aşıldı: ${blockName}`);
      return fallback
        ? [this.transformEntity(fallback, parentContext.transform)]
        : [];
    }

    if (parentContext.blockStack.has(normalizedBlockName)) {
      const fallback = this.createCompatibilityFallback(
        insert,
        parentContext,
        index,
      );
      if (!fallback) this.markUnsupported("INSERT:CYCLIC_REFERENCE");
      this.warnings.add(
        `Döngüsel blok referansı uyumluluk konumuyla korundu: ${blockName}`,
      );
      return fallback
        ? [this.transformEntity(fallback, parentContext.transform)]
        : [];
    }

    const insertLayerName = this.resolveLayerName(insert, parentContext);
    const insertColor = this.resolveColor(
      insert,
      insertLayerName,
      parentContext.inheritedColor,
    );
    const insertLineStyle = this.resolveLineStyle(
      insert,
      insertLayerName,
      parentContext.inheritedLineStyle,
    );
    const insertHandle = stringValue(insert, ["handle"], `${index + 1}`);
    const attributes = asRecordArray(insert["attribs"] ?? insert["attributes"]);
    const overriddenTags = new Set(
      attributes
        .map((attribute) =>
          normalizeName(stringValue(attribute, ["tag", "attrTag"], "")),
        )
        .filter(Boolean),
    );
    const rowCount = Math.max(
      1,
      Math.trunc(finiteNumber(insert["rowCount"] ?? insert["rows"], 1)),
    );
    const columnCount = Math.max(
      1,
      Math.trunc(finiteNumber(insert["columnCount"] ?? insert["columns"], 1)),
    );
    const rowSpacing = finiteNumber(insert["rowSpacing"], 0);
    const columnSpacing = finiteNumber(insert["columnSpacing"], 0);
    const blockEntities = asRecordArray(block["entities"]);
    const blockStack = new Set(parentContext.blockStack);
    blockStack.add(normalizedBlockName);
    const result: CadDrawingEntity[] = [];

    for (let row = 0; row < rowCount; row += 1) {
      for (let column = 0; column < columnCount; column += 1) {
        const localTransform = this.createInsertTransform(
          insert,
          point2d(block["basePoint"]) ?? { x: 0, y: 0 },
          column * columnSpacing,
          row * rowSpacing,
        );
        const context: ExpansionContext = {
          transform: multiplyTransforms(
            parentContext.transform,
            localTransform,
          ),
          inheritedLayerName: insertLayerName,
          inheritedColor: insertColor,
          inheritedLineStyle: insertLineStyle,
          idPrefix: `${parentContext.idPrefix}-INSERT-${insertHandle}-${row}-${column}`,
          depth: parentContext.depth + 1,
          blockStack,
          skippedAttdefTags: overriddenTags,
        };

        blockEntities.forEach((entity, entityIndex) => {
          appendItems(result, this.expandEntity(entity, context, entityIndex));
        });

        // LibreDWG, INSERT'e bağlı ATTRIB konumlarını çizim koordinatlarında verir.
        // Bu yüzden aynı INSERT dönüşümünü ikinci kez uygulamıyoruz; yalnızca dıştaki
        // (iç içe blok) dönüşümünü uygularız.
        const attributeContext: ExpansionContext = {
          ...context,
          transform: parentContext.transform,
          idPrefix: `${context.idPrefix}-ATTRIB`,
          inheritedLayerName: insertLayerName,
          inheritedColor: insertColor,
          inheritedLineStyle: insertLineStyle,
        };

        attributes.forEach((attribute, attributeIndex) => {
          appendItems(
            result,
            this.expandEntity(attribute, attributeContext, attributeIndex),
          );
        });
      }
    }

    return result;
  }

  private expandDimension(
    dimension: UnknownRecord,
    parentContext: ExpansionContext,
    index: number,
  ): CadDrawingEntity[] {
    const blockName = stringValue(dimension, ["name", "blockName"], "");
    const normalizedBlockName = normalizeName(blockName);
    const block = this.blocks.get(normalizedBlockName);

    if (!block) {
      return this.createFallbackDimension(dimension, parentContext, index);
    }

    if (parentContext.depth >= MAX_BLOCK_DEPTH) {
      this.warnings.add(`Ölçülendirme blok açılım sınırı aşıldı: ${blockName}`);
      return this.createFallbackDimension(
        dimension,
        parentContext,
        index,
        false,
      );
    }

    if (parentContext.blockStack.has(normalizedBlockName)) {
      this.warnings.add(
        `Döngüsel ölçülendirme bloğu temel geometrisiyle korundu: ${blockName}`,
      );
      return this.createFallbackDimension(
        dimension,
        parentContext,
        index,
        false,
      );
    }

    const handle = stringValue(dimension, ["handle"], `${index + 1}`);
    const insertion = point2d(dimension["insertionPoint"]) ?? { x: 0, y: 0 };
    const localTransform = translationTransform(insertion.x, insertion.y);
    const context: ExpansionContext = {
      ...parentContext,
      transform: multiplyTransforms(parentContext.transform, localTransform),
      inheritedLayerName: this.resolveLayerName(dimension, parentContext),
      inheritedColor: this.resolveColor(
        dimension,
        this.resolveLayerName(dimension, parentContext),
        parentContext.inheritedColor,
      ),
      inheritedLineStyle: this.resolveLineStyle(
        dimension,
        this.resolveLayerName(dimension, parentContext),
        parentContext.inheritedLineStyle,
      ),
      idPrefix: `${parentContext.idPrefix}-DIMENSION-${handle}`,
      depth: parentContext.depth + 1,
      blockStack: new Set([...parentContext.blockStack, normalizedBlockName]),
      skippedAttdefTags: new Set<string>(),
    };

    const result: CadDrawingEntity[] = [];

    asRecordArray(block["entities"]).forEach((entity, entityIndex) => {
      appendItems(result, this.expandEntity(entity, context, entityIndex));
    });

    return result;
  }

  private createFallbackDimension(
    dimension: UnknownRecord,
    context: ExpansionContext,
    index: number,
    countMissingAsUnsupported = true,
  ): CadDrawingEntity[] {
    const points = [
      dimension["subDefinitionPoint1"],
      dimension["subDefinitionPoint2"],
      dimension["definitionPoint"],
    ]
      .map(point2d)
      .filter((point): point is CadPoint => point !== null);

    if (points.length < 2) {
      if (countMissingAsUnsupported) {
        this.markUnsupported("DIMENSION");
      }
      return [];
    }

    const base = this.createBaseEntity(dimension, context, index);
    const line: CadDrawingEntity = {
      ...base,
      type: "polyline",
      points,
      closed: false,
    } as CadDrawingEntity;
    const textPosition = point2d(dimension["textPoint"]);
    const measurement = finiteNumber(dimension["measurement"], Number.NaN);
    const explicitText = stringValue(dimension, ["text"], "");
    const label =
      explicitText && explicitText !== "<>"
        ? explicitText
        : formatNumber(measurement);
    const converted = [this.transformEntity(line, context.transform)];

    if (textPosition && label) {
      converted.push(
        this.transformEntity(
          {
            ...base,
            id: `${base.id}-TEXT`,
            type: "text",
            position: textPosition,
            text: label,
            height: 10,
            rotation: radiansToDegrees(
              finiteNumber(dimension["textRotation"], 0),
            ),
            sourceType: "TEXT",
            lines: [label],
            horizontalAlignment: "center",
            verticalAlignment: "middle",
          } as CadTextEntity,
          context.transform,
        ),
      );
    }

    return converted;
  }

  private transformEntity(
    entity: CadDrawingEntity,
    transform: CadTransform,
  ): CadDrawingEntity {
    if (isIdentityTransform(transform)) {
      return entity;
    }

    const scaleX = Math.hypot(transform.a, transform.b);
    const scaleY = Math.hypot(transform.c, transform.d);
    const averageScale = (scaleX + scaleY) / 2 || 1;
    const uniform =
      Math.abs(scaleX - scaleY) < 1e-7 &&
      Math.abs(dotColumns(transform)) < 1e-7;
    const transformedStyle = {
      ...entity.lineStyle,
      lineWeight: entity.lineStyle.lineWeight * averageScale,
    };

    switch (entity.type) {
      case "line":
        return {
          ...entity,
          lineStyle: transformedStyle,
          start: transformPoint(entity.start, transform),
          end: transformPoint(entity.end, transform),
        };

      case "polyline":
        return {
          ...entity,
          lineStyle: transformedStyle,
          points: entity.points.map((point) =>
            transformPoint(point, transform),
          ),
          widthSegments: entity.widthSegments?.map((segment) => ({
            start: transformPoint(segment.start, transform),
            end: transformPoint(segment.end, transform),
            startWidth: segment.startWidth * averageScale,
            endWidth: segment.endWidth * averageScale,
          })),
          widthPolygons: entity.widthPolygons?.map((polygon) =>
            polygon.map((point) => transformPoint(point, transform)),
          ),
        };

      case "circle": {
        const center = transformPoint(entity.center, transform);

        if (uniform) {
          return {
            ...entity,
            lineStyle: transformedStyle,
            center,
            radius: entity.radius * scaleX,
          };
        }

        const majorAxisVector = transformVector(
          { x: entity.radius, y: 0 },
          transform,
        );
        const minorAxisVector = transformVector(
          { x: 0, y: entity.radius },
          transform,
        );
        const majorLength = Math.hypot(majorAxisVector.x, majorAxisVector.y);
        const minorLength = Math.hypot(minorAxisVector.x, minorAxisVector.y);

        return {
          ...entity,
          type: "ellipse",
          lineStyle: transformedStyle,
          center,
          majorAxisVector,
          axisRatio: majorLength > EPSILON ? minorLength / majorLength : 1,
          startParameter: 0,
          endParameter: Math.PI * 2,
          points: this.sampleCirclePoints(entity.center, entity.radius).map(
            (point) => transformPoint(point, transform),
          ),
          closed: true,
        } as CadEllipseEntity;
      }

      case "arc": {
        if (uniform) {
          return {
            ...entity,
            lineStyle: transformedStyle,
            center: transformPoint(entity.center, transform),
            radius: entity.radius * scaleX,
            startAngle:
              entity.startAngle + Math.atan2(transform.b, transform.a),
            endAngle: entity.endAngle + Math.atan2(transform.b, transform.a),
          };
        }

        return {
          ...entity,
          type: "polyline",
          lineStyle: transformedStyle,
          points: sampleCircularArc(
            entity.center,
            entity.radius,
            entity.startAngle,
            entity.endAngle,
            true,
          ).map((point) => transformPoint(point, transform)),
          closed: false,
        } as CadPolylineEntity;
      }

      case "point":
        return {
          ...entity,
          lineStyle: transformedStyle,
          position: transformPoint(entity.position, transform),
        };

      case "ellipse": {
        const transformedPoints = entity.points.map((point) =>
          transformPoint(point, transform),
        );
        const transformedMajor = transformVector(
          entity.majorAxisVector,
          transform,
        );
        const originalMinor = {
          x: -entity.majorAxisVector.y * entity.axisRatio,
          y: entity.majorAxisVector.x * entity.axisRatio,
        };
        const transformedMinor = transformVector(originalMinor, transform);

        return {
          ...entity,
          lineStyle: transformedStyle,
          center: transformPoint(entity.center, transform),
          majorAxisVector: transformedMajor,
          axisRatio:
            Math.hypot(transformedMajor.x, transformedMajor.y) > EPSILON
              ? Math.hypot(transformedMinor.x, transformedMinor.y) /
                Math.hypot(transformedMajor.x, transformedMajor.y)
              : entity.axisRatio,
          points: transformedPoints,
        };
      }

      case "spline":
        return {
          ...entity,
          lineStyle: transformedStyle,
          controlPoints: entity.controlPoints.map((point) =>
            transformPoint(point, transform),
          ),
          points: entity.points.map((point) =>
            transformPoint(point, transform),
          ),
        };

      case "text": {
        const angle = (entity.rotation * Math.PI) / 180;
        const transformedBaseline = transformVector(
          { x: Math.cos(angle), y: Math.sin(angle) },
          transform,
        );
        const transformedNormal = transformVector(
          { x: -Math.sin(angle), y: Math.cos(angle) },
          transform,
        );
        const baselineScale = Math.max(
          Math.hypot(transformedBaseline.x, transformedBaseline.y),
          EPSILON,
        );
        const normalScale = Math.max(
          Math.abs(
            transformedBaseline.x * transformedNormal.y -
              transformedBaseline.y * transformedNormal.x,
          ) / baselineScale,
          EPSILON,
        );
        const reflected =
          transform.a * transform.d - transform.b * transform.c < 0;

        return {
          ...entity,
          lineStyle: transformedStyle,
          position: transformPoint(entity.position, transform),
          height: entity.height * normalScale,
          rotation: normalizeDegrees(
            radiansToDegrees(
              Math.atan2(transformedBaseline.y, transformedBaseline.x),
            ),
          ),
          widthFactor:
            (entity.widthFactor ?? 1) * (baselineScale / normalScale),
          referenceWidth:
            entity.referenceWidth == null
              ? entity.referenceWidth
              : entity.referenceWidth * baselineScale,
          actualWidth:
            entity.actualWidth == null
              ? entity.actualWidth
              : entity.actualWidth * baselineScale,
          actualHeight:
            entity.actualHeight == null
              ? entity.actualHeight
              : entity.actualHeight * normalScale,
          mirroredY: reflected ? !entity.mirroredY : entity.mirroredY,
        };
      }

      case "hatch":
        return {
          ...entity,
          lineStyle: transformedStyle,
          patternScale: entity.patternScale * averageScale,
          loops: entity.loops.map((loop) => ({
            ...loop,
            points: loop.points.map((point) =>
              transformPoint(point, transform),
            ),
          })),
        };
    }
  }

  private createInsertTransform(
    insert: UnknownRecord,
    blockBasePoint: CadPoint,
    columnOffset: number,
    rowOffset: number,
  ): CadTransform {
    const insertion = this.ocsPoint(
      insert["insertionPoint"] ?? insert["position"],
      insert["extrusionDirection"],
    ) ?? { x: 0, y: 0 };
    const scaleX = finiteNumber(insert["xScale"] ?? insert["scaleX"], 1);
    const scaleY = finiteNumber(insert["yScale"] ?? insert["scaleY"], 1);
    const rotation = finiteNumber(
      insert["rotation"] ?? insert["rotationAngle"],
      0,
    );

    return multiplyTransforms(
      translationTransform(insertion.x, insertion.y),
      multiplyTransforms(
        rotationTransform(rotation),
        multiplyTransforms(
          translationTransform(columnOffset, rowOffset),
          multiplyTransforms(
            scaleTransform(scaleX || 1, scaleY || 1),
            translationTransform(-blockBasePoint.x, -blockBasePoint.y),
          ),
        ),
      ),
    );
  }

  private resolveLayerName(
    entity: UnknownRecord,
    context: ExpansionContext,
  ): string {
    const ownLayer = decodeCadUnicodeEscapes(
      stringValue(entity, ["layer", "layerName"], "0"),
    ).normalize("NFC");

    if (normalizeName(ownLayer) === "0" && context.inheritedLayerName) {
      return context.inheritedLayerName;
    }

    return ownLayer || context.inheritedLayerName || "0";
  }

  private resolveColor(
    entity: UnknownRecord,
    layerName: string,
    inheritedColor: string | null,
  ): string {
    const trueColor = numericColor(entity["color"]);

    if (trueColor) {
      return trueColor;
    }

    const colorIndex = finiteNumber(entity["colorIndex"], 256);

    if (colorIndex === 0 && inheritedColor) {
      return inheritedColor;
    }

    if (colorIndex !== 0 && Math.abs(colorIndex) !== 256) {
      return aciColor(Math.abs(Math.trunc(colorIndex)));
    }

    return (
      this.layerDefinitions.get(normalizeName(layerName))?.color ??
      inheritedColor ??
      "#e2e8f0"
    );
  }

  private resolveLineStyle(
    entity: UnknownRecord,
    layerName: string,
    inheritedLineStyle: CadEntityLineStyle | null,
  ): CadEntityLineStyle {
    const layer = this.layerDefinitions.get(normalizeName(layerName));
    const requestedName = normalizeName(
      stringValue(entity, ["lineType", "linetype"], "BYLAYER"),
    );
    const effectiveName =
      requestedName === "BYBLOCK" && inheritedLineStyle
        ? inheritedLineStyle.name
        : requestedName === "BYLAYER" || !requestedName
          ? (layer?.lineTypeName ?? "CONTINUOUS")
          : requestedName;
    const lineTypeScale =
      positiveNumber(entity["lineTypeScale"], 1) * this.globalLineTypeScale;
    const rawLineWeight = finiteNumber(
      entity["lineweight"] ?? entity["lineWeight"],
      -1,
    );
    const lineWeight =
      rawLineWeight === -2 && inheritedLineStyle
        ? inheritedLineStyle.lineWeight
        : rawLineWeight < 0
          ? (layer?.lineWeight ?? DEFAULT_LINE_STYLE.lineWeight)
          : normalizeLineWeight(rawLineWeight);

    return {
      name: effectiveName,
      pattern: [...(this.lineTypePatterns.get(effectiveName) ?? [])],
      scale: lineTypeScale,
      lineWeight,
    };
  }

  private readLineTypes(): void {
    for (const entry of this.tableEntries("LTYPE")) {
      const name = normalizeName(stringValue(entry, ["name"], "CONTINUOUS"));
      const patternContainer = asRecord(entry["pattern"]);
      const rawElements = asRecordArray(
        (Array.isArray(entry["pattern"])
          ? entry["pattern"]
          : patternContainer["elements"]) ??
          entry["elements"] ??
          entry["dashes"],
      );
      const pattern = rawElements
        .map((element) =>
          finiteNumber(element["elementLength"] ?? element["length"], 0),
        )
        .filter((value) => Number.isFinite(value));

      this.lineTypePatterns.set(
        name,
        pattern.some((value) => value !== 0) ? pattern : [],
      );
    }

    this.lineTypePatterns.set("CONTINUOUS", []);
  }

  private readLayers(): void {
    for (const entry of this.tableEntries("LAYER")) {
      const name = stringValue(entry, ["name"], "0");
      const layerColorIndex = Math.abs(
        Math.trunc(finiteNumber(entry["colorIndex"], 256)),
      );
      const color =
        layerColorIndex >= 1 && layerColorIndex <= 255
          ? aciColor(layerColorIndex)
          : (numericColor(entry["color"]) ?? "#e2e8f0");
      const off =
        booleanValue(entry["off"]) || finiteNumber(entry["colorIndex"], 7) < 0;
      const frozen = booleanValue(entry["frozen"]);
      const lineTypeName = normalizeName(
        stringValue(entry, ["lineType", "linetype"], "CONTINUOUS"),
      );
      const lineWeight = normalizeLineWeight(
        finiteNumber(entry["lineweight"] ?? entry["lineWeight"], 25),
      );

      this.layerDefinitions.set(normalizeName(name), {
        name,
        color,
        visible: !off && !frozen,
        lineTypeName,
        lineWeight,
      });
    }

    if (!this.layerDefinitions.has("0")) {
      this.layerDefinitions.set("0", {
        name: "0",
        color: "#e2e8f0",
        visible: true,
        lineTypeName: "CONTINUOUS",
        lineWeight: 0.25,
      });
    }
  }

  private readTextStyles(): void {
    for (const entry of this.tableEntries("STYLE")) {
      const name = stringValue(entry, ["name", "styleName"], "STANDARD");
      const fontFileName =
        stringValue(
          entry,
          [
            "fontFile",
            "fontFileName",
            "primaryFontFile",
            "fileName",
            "fontName",
            "font",
          ],
          "",
        ) || null;
      const standardFlags = Math.trunc(
        finiteNumber(
          entry["standardFlag"] ?? entry["flag"] ?? entry["flags"],
          0,
        ),
      );
      const generationFlags = Math.trunc(
        finiteNumber(
          entry["textGenerationFlag"] ?? entry["generationFlags"],
          0,
        ),
      );
      const fontTraits = resolveCadFontTraits(fontFileName);

      this.textStyleDefinitions.set(normalizeName(name), {
        name,
        fontFamily: resolveCadFontFamily(name, fontFileName),
        fontFileName,
        fontWeight: fontTraits.fontWeight,
        fontStyle: fontTraits.fontStyle,
        fixedHeight: nullablePositiveNumber(
          entry["fixedTextHeight"] ??
            entry["fixedHeight"] ??
            entry["textHeight"],
        ),
        widthFactor: positiveNumber(entry["widthFactor"] ?? entry["xScale"], 1),
        obliqueAngle: radiansToDegrees(finiteNumber(entry["obliqueAngle"], 0)),
        mirroredX:
          booleanValue(entry["backwards"]) || (generationFlags & 2) === 2,
        mirroredY:
          booleanValue(entry["upsideDown"]) || (generationFlags & 4) === 4,
        vertical: booleanValue(entry["vertical"]) || (standardFlags & 4) === 4,
      });
    }

    if (!this.textStyleDefinitions.has("STANDARD")) {
      this.textStyleDefinitions.set("STANDARD", {
        name: "STANDARD",
        fontFamily: resolveCadFontFamily("STANDARD", null),
        fontFileName: null,
        fontWeight: 400,
        fontStyle: "normal",
        fixedHeight: null,
        widthFactor: 1,
        obliqueAngle: 0,
        mirroredX: false,
        mirroredY: false,
        vertical: false,
      });
    }
  }

  private readBlocks(): void {
    for (const entry of this.tableEntries("BLOCK_RECORD")) {
      const name = stringValue(entry, ["name"], "");

      if (name) {
        this.blocks.set(normalizeName(name), entry);
      }
    }

    for (const entry of asRecordArray(this.database["blocks"])) {
      const name = stringValue(entry, ["name"], "");

      if (name && !this.blocks.has(normalizeName(name))) {
        this.blocks.set(normalizeName(name), entry);
      }
    }
  }

  private tableEntries(tableName: string): UnknownRecord[] {
    const tablesValue = this.database["tables"];
    const normalizedName = normalizeName(tableName);
    let table: unknown;

    if (Array.isArray(tablesValue)) {
      table = tablesValue.find((candidate) => {
        const record = asRecord(candidate);
        return (
          normalizeName(stringValue(record, ["name", "type"], "")) ===
          normalizedName
        );
      });
    } else if (tablesValue instanceof Map) {
      for (const [key, value] of tablesValue.entries()) {
        if (normalizeName(String(key)) === normalizedName) {
          table = value;
          break;
        }
      }
    } else {
      const tables = asRecord(tablesValue);
      const key = Object.keys(tables).find(
        (candidate) => normalizeName(candidate) === normalizedName,
      );
      table = key ? tables[key] : undefined;
    }

    if (!table) {
      const directKey = Object.keys(this.database).find(
        (candidate) => normalizeName(candidate) === normalizedName,
      );
      table = directKey ? this.database[directKey] : undefined;
    }

    const tableRecord = asRecord(table);
    return asRecordArray(
      tableRecord["entries"] ?? tableRecord["records"] ?? table,
    );
  }

  private createDrawingLayers(entities: CadDrawingEntity[]): CadDrawingLayer[] {
    const countByName = new Map<string, number>();
    const displayNameByKey = new Map<string, string>();
    const colorByKey = new Map<string, string>();

    for (const entity of entities) {
      const key = normalizeName(entity.layerName);
      countByName.set(key, (countByName.get(key) ?? 0) + 1);
      displayNameByKey.set(key, entity.layerName);
      colorByKey.set(key, entity.color);
    }

    return this.createDrawingLayersFromStatistics(
      countByName,
      displayNameByKey,
      colorByKey,
    );
  }

  private createDrawingLayersFromStatistics(
    countByName: ReadonlyMap<string, number>,
    displayNameByKey: ReadonlyMap<string, string>,
    colorByKey: ReadonlyMap<string, string>,
  ): CadDrawingLayer[] {
    return [...countByName.entries()]
      .map(([key, entityCount]): CadDrawingLayer => {
        const definition = this.layerDefinitions.get(key);

        return {
          name: definition?.name ?? displayNameByKey.get(key) ?? key,
          color: definition?.color ?? colorByKey.get(key) ?? "#e2e8f0",
          visible: definition?.visible ?? true,
          entityCount,
        };
      })
      .sort((first, second) => first.name.localeCompare(second.name, "tr"));
  }

  private resolveUnit(): CadDrawingUnit {
    const code = Math.trunc(this.readHeaderNumber("INSUNITS", 0));
    const definition = UNIT_DEFINITIONS[code] ?? UNIT_DEFINITIONS[0];
    return { code, ...definition };
  }

  private resolveSourceVersion(): string | undefined {
    const version = this.readHeaderValue("ACADVER") ?? this.database["version"];
    return typeof version === "string" || typeof version === "number"
      ? String(version)
      : undefined;
  }

  private resolveReferenceExtent(): number {
    const minimum = point2d(this.readHeaderValue("EXTMIN"));
    const maximum = point2d(this.readHeaderValue("EXTMAX"));

    if (minimum && maximum) {
      const extent = Math.max(
        Math.abs(maximum.x - minimum.x),
        Math.abs(maximum.y - minimum.y),
      );

      if (Number.isFinite(extent) && extent > EPSILON) {
        return Math.min(Math.max(extent, 1000), 10_000_000);
      }
    }

    return 10_000;
  }

  private readHeaderNumber(name: string, fallback: number): number {
    return finiteNumber(this.readHeaderValue(name), fallback);
  }

  private readHeaderValue(name: string): unknown {
    const normalizedName = normalizeName(name).replace(/^\$/, "");
    const header = asRecord(
      this.database["header"] ??
        this.database["headerVariables"] ??
        this.database["headerVars"],
    );
    const key = Object.keys(header).find(
      (candidate) =>
        normalizeName(candidate).replace(/^\$/, "") === normalizedName,
    );
    const rawValue = key ? header[key] : undefined;
    const valueRecord = asRecord(rawValue);
    return valueRecord["value"] ?? rawValue;
  }

  private markUnsupported(type: string): void {
    const normalized = normalizeName(type || "UNKNOWN");
    this.unsupportedEntityTypes.set(
      normalized,
      (this.unsupportedEntityTypes.get(normalized) ?? 0) + 1,
    );
  }

  /**
   * LibreDWG'nin taşıdığı fakat özel SVG dönüştürücüsü olmayan 2B nesneleri
   * kaybetmek yerine mevcut köşe/yerleştirme noktalarıyla görünür tutar.
   * IMAGE/OLE/PROXY/MLINE gibi nesneler en azından sınır çizgisi veya konum
   * işareti olarak korunur; böylece kaynak nesne sessizce yok olmaz.
   */
  private createCompatibilityFallback(
    entity: UnknownRecord,
    context: ExpansionContext,
    index: number,
  ): CadDrawingEntity | null {
    const base = this.createBaseEntity(entity, context, index);
    const points: CadPoint[] = [];
    const append = (value: unknown): void => {
      const point = point2d(value);
      if (!point) return;
      if (
        !points.some(
          (candidate) =>
            Math.abs(candidate.x - point.x) < EPSILON &&
            Math.abs(candidate.y - point.y) < EPSILON,
        )
      )
        points.push(point);
    };

    const collections = [
      entity["vertices"],
      entity["points"],
      entity["clipBoundary"],
      entity["boundary"],
      entity["controlPoints"],
      entity["fitPoints"],
    ];
    for (const collection of collections) {
      for (const point of asRecordArray(collection).slice(0, 4096))
        append(point);
    }
    for (const key of [
      "startPoint",
      "endPoint",
      "firstPoint",
      "secondPoint",
      "position",
      "insertionPoint",
      "basePoint",
      "center",
      "minPoint",
      "maxPoint",
      "lowerLeft",
      "upperRight",
    ])
      append(entity[key]);

    if (points.length >= 2) {
      return {
        ...base,
        type: "polyline",
        points,
        closed:
          Boolean(entity["closed"] ?? entity["isClosed"]) || points.length >= 3,
      } as CadPolylineEntity;
    }
    if (points.length === 1) {
      return { ...base, type: "point", position: points[0] };
    }
    return null;
  }

  private isBlankAttribute(entity: UnknownRecord): boolean {
    const nestedText = asRecord(entity["text"]);
    const embeddedMText = asRecord(entity["mtext"]);
    const rawText = stringValue(
      { ...entity, ...nestedText },
      ["text", "value", "defaultValue", "textValue"],
      stringValue(embeddedMText, ["text", "value"], ""),
    );

    // Boş ATTRIB bir çizim nesnesi değil, INSERT'e bağlı veri alanıdır.
    // Atlanan olarak saymak kullanıcıya gerçekte eksik geometri varmış gibi görünür.
    return cleanCadText(rawText).length === 0;
  }

  private ocsPoint(value: unknown, normalValue: unknown): CadPoint | null {
    const point = point3d(value);

    if (!point) {
      return null;
    }

    const normal = point3d(normalValue) ?? { x: 0, y: 0, z: 1 };

    if (
      Math.abs(normal.x) < EPSILON &&
      Math.abs(normal.y) < EPSILON &&
      normal.z >= 0
    ) {
      return { x: point.x, y: point.y };
    }

    const basis = createOcsBasis(normal);
    return {
      x:
        point.x * basis.xAxis.x +
        point.y * basis.yAxis.x +
        point.z * basis.normal.x,
      y:
        point.x * basis.xAxis.y +
        point.y * basis.yAxis.y +
        point.z * basis.normal.y,
    };
  }

  private ocsVector(value: unknown, normalValue: unknown): CadPoint | null {
    const vector = point3d(value);

    if (!vector) {
      return null;
    }

    const normal = point3d(normalValue) ?? { x: 0, y: 0, z: 1 };
    const basis = createOcsBasis(normal);
    return {
      x:
        vector.x * basis.xAxis.x +
        vector.y * basis.yAxis.x +
        vector.z * basis.normal.x,
      y:
        vector.x * basis.xAxis.y +
        vector.y * basis.yAxis.y +
        vector.z * basis.normal.y,
    };
  }

  private createPolylineGeometry(
    vertices: PolylineVertex[],
    closed: boolean,
    constantWidth: number | null,
  ): PolylineGeometry {
    const points: CadPoint[] = [];
    const widthSegments: CadPolylineWidthSegment[] = [];
    const segmentCount = closed ? vertices.length : vertices.length - 1;

    for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
      const startVertex = vertices[segmentIndex];
      const endVertex = vertices[(segmentIndex + 1) % vertices.length];
      const sampled = this.sampleBulgeSegment(
        startVertex,
        endVertex,
        startVertex.bulge,
      );
      const startWidth = startVertex.startWidth ?? constantWidth ?? 0;
      const endWidth = startVertex.endWidth ?? constantWidth ?? startWidth;

      sampled.forEach((point, pointIndex) => {
        if (
          points.length === 0 ||
          !pointsEqual(points[points.length - 1], point)
        ) {
          points.push(point);
        }

        if (
          pointIndex >= sampled.length - 1 ||
          (startWidth <= 0 && endWidth <= 0)
        ) {
          return;
        }

        const firstRatio = pointIndex / (sampled.length - 1);
        const secondRatio = (pointIndex + 1) / (sampled.length - 1);
        widthSegments.push({
          start: point,
          end: sampled[pointIndex + 1],
          startWidth: lerp(startWidth, endWidth, firstRatio),
          endWidth: lerp(startWidth, endWidth, secondRatio),
        });
      });
    }

    if (
      closed &&
      points.length > 1 &&
      pointsEqual(points[0], points[points.length - 1])
    ) {
      points.pop();
    }

    return {
      points,
      widthSegments,
      widthPolygons: this.createPolylineWidthPolygons(widthSegments),
    };
  }

  private sampleBulgeSegment(
    start: CadPoint,
    end: CadPoint,
    bulge: number,
  ): CadPoint[] {
    if (Math.abs(bulge) < EPSILON || pointsEqual(start, end)) {
      return [start, end];
    }

    const chordX = end.x - start.x;
    const chordY = end.y - start.y;
    const chordLength = Math.hypot(chordX, chordY);
    const sweep = 4 * Math.atan(bulge);
    const radius = (chordLength * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
    const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const distanceToCenter = (chordLength * (1 - bulge * bulge)) / (4 * bulge);
    const perpendicular = { x: -chordY / chordLength, y: chordX / chordLength };
    const center = {
      x: midpoint.x + perpendicular.x * distanceToCenter,
      y: midpoint.y + perpendicular.y * distanceToCenter,
    };
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const steps = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 24)));
    const points: CadPoint[] = [];

    for (let step = 0; step <= steps; step += 1) {
      const angle = startAngle + (sweep * step) / steps;
      points.push({
        x: center.x + radius * Math.cos(angle),
        y: center.y + radius * Math.sin(angle),
      });
    }

    points[0] = start;
    points[points.length - 1] = end;
    return points;
  }

  private createPolylineWidthPolygons(
    segments: CadPolylineWidthSegment[],
  ): CadPoint[][] {
    const polygons: CadPoint[][] = [];

    for (const segment of segments) {
      const dx = segment.end.x - segment.start.x;
      const dy = segment.end.y - segment.start.y;
      const length = Math.hypot(dx, dy);

      if (length < EPSILON) {
        continue;
      }

      const nx = -dy / length;
      const ny = dx / length;
      const startHalf = segment.startWidth / 2;
      const endHalf = segment.endWidth / 2;
      polygons.push([
        {
          x: segment.start.x + nx * startHalf,
          y: segment.start.y + ny * startHalf,
        },
        { x: segment.end.x + nx * endHalf, y: segment.end.y + ny * endHalf },
        { x: segment.end.x - nx * endHalf, y: segment.end.y - ny * endHalf },
        {
          x: segment.start.x - nx * startHalf,
          y: segment.start.y - ny * startHalf,
        },
      ]);
    }

    for (let index = 1; index < segments.length; index += 1) {
      const previous = segments[index - 1];
      const current = segments[index];

      if (pointsEqual(previous.end, current.start)) {
        const radius = Math.max(previous.endWidth, current.startWidth) / 2;

        if (radius > 0) {
          polygons.push(createCirclePolygon(current.start, radius, 16));
        }
      }
    }

    return polygons;
  }

  private sampleEllipse(
    center: CadPoint,
    majorAxisVector: CadPoint,
    axisRatio: number,
    startParameter: number,
    endParameter: number,
  ): CadPoint[] {
    const sweep = normalizedSweep(startParameter, endParameter);
    const steps = Math.max(24, Math.ceil((sweep / (Math.PI * 2)) * 96));
    const minorAxisVector = {
      x: -majorAxisVector.y * axisRatio,
      y: majorAxisVector.x * axisRatio,
    };
    const points: CadPoint[] = [];

    for (let step = 0; step <= steps; step += 1) {
      const parameter = startParameter + (sweep * step) / steps;
      points.push({
        x:
          center.x +
          majorAxisVector.x * Math.cos(parameter) +
          minorAxisVector.x * Math.sin(parameter),
        y:
          center.y +
          majorAxisVector.y * Math.cos(parameter) +
          minorAxisVector.y * Math.sin(parameter),
      });
    }

    return points;
  }

  private sampleSpline(
    controlPoints: CadPoint[],
    requestedDegree: number,
    requestedKnots: number[],
    requestedWeights: number[],
  ): CadPoint[] {
    if (controlPoints.length < 2) {
      return controlPoints;
    }

    // Dört kontrol noktalı, clamped ve eş ağırlıklı derece-3 spline doğrudan
    // kübik Bézier'dir. SVG bunu tek C komutuyla hatasız çizebilir; 33 ara
    // nokta üretmek büyük mimari dosyalarda yüz milyonlarca koordinata yol açar.
    if (
      isCubicBezierSpline(
        controlPoints,
        requestedDegree,
        requestedKnots,
        requestedWeights,
      )
    ) {
      return [...controlPoints];
    }

    const limitedRequestedDegree = Math.min(
      Math.max(1, requestedDegree),
      MAX_SPLINE_DEGREE,
    );

    if (requestedDegree > MAX_SPLINE_DEGREE) {
      this.warnings.add(
        `Aşırı yüksek spline derecesi ${MAX_SPLINE_DEGREE} ile sınırlandı (${requestedDegree}).`,
      );
    }

    const degree = Math.min(limitedRequestedDegree, controlPoints.length - 1);
    const expectedKnotCount = controlPoints.length + degree + 1;
    const knots =
      requestedKnots.length >= expectedKnotCount
        ? requestedKnots.slice(0, expectedKnotCount)
        : createClampedKnots(controlPoints.length, degree);
    const weights = controlPoints.map(
      (_, index) => requestedWeights[index] ?? 1,
    );
    const start = knots[degree];
    const end = knots[knots.length - degree - 1];

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      return controlPoints;
    }

    const steps = Math.max(32, Math.min(512, controlPoints.length * 16));
    const points: CadPoint[] = [];

    for (let step = 0; step <= steps; step += 1) {
      const parameter =
        step === steps ? end - EPSILON : start + ((end - start) * step) / steps;
      let totalWeight = 0;
      let x = 0;
      let y = 0;

      for (let index = 0; index < controlPoints.length; index += 1) {
        const basis = bsplineBasis(index, degree, parameter, knots);
        const weightedBasis = basis * weights[index];
        totalWeight += weightedBasis;
        x += controlPoints[index].x * weightedBasis;
        y += controlPoints[index].y * weightedBasis;
      }

      if (Math.abs(totalWeight) > EPSILON) {
        points.push({ x: x / totalWeight, y: y / totalWeight });
      }
    }

    return points.length >= 2 ? points : controlPoints;
  }

  private sampleCirclePoints(center: CadPoint, radius: number): CadPoint[] {
    return createCirclePolygon(center, radius, 72);
  }

  private resolveMTextAttachment(attachmentPoint: number): {
    horizontal: "left" | "center" | "right";
    vertical: "top" | "middle" | "bottom";
  } {
    const horizontal =
      attachmentPoint % 3 === 2
        ? "center"
        : attachmentPoint % 3 === 0
          ? "right"
          : "left";
    const vertical =
      attachmentPoint <= 3 ? "top" : attachmentPoint <= 6 ? "middle" : "bottom";
    return { horizontal, vertical };
  }

  private createSingleLineTextLayout(
    startPoint: CadPoint | null,
    alignmentPoint: CadPoint | null,
    horizontalJustification: number,
    verticalJustification: number,
    height: number,
    rotation: number,
    widthFactor: number,
    text: string,
  ): SingleLineTextLayout | null {
    const horizontalCode = Math.trunc(horizontalJustification);
    const verticalCode = Math.trunc(verticalJustification);
    const safeHeight = positiveNumber(height, 10);
    const safeWidthFactor = positiveNumber(widthFactor, 1);

    // AutoCAD ALIGNED (3) ve FIT (5) metinlerinde iki tanım noktası metnin
    // gerçek açısını ve hedef genişliğini belirler.
    if (
      (horizontalCode === 3 || horizontalCode === 5) &&
      startPoint &&
      alignmentPoint
    ) {
      const deltaX = alignmentPoint.x - startPoint.x;
      const deltaY = alignmentPoint.y - startPoint.y;
      const targetWidth = Math.hypot(deltaX, deltaY);
      const estimatedWidth = estimateTextLineWidth(
        text,
        safeHeight,
        safeWidthFactor,
      );

      if (targetWidth > EPSILON && estimatedWidth > EPSILON) {
        const fitScale = targetWidth / estimatedWidth;

        return {
          position: {
            x: (startPoint.x + alignmentPoint.x) / 2,
            y: (startPoint.y + alignmentPoint.y) / 2,
          },
          height: horizontalCode === 3 ? safeHeight * fitScale : safeHeight,
          rotation: normalizeDegrees(
            radiansToDegrees(Math.atan2(deltaY, deltaX)),
          ),
          horizontalAlignment: "center",
          verticalAlignment: "baseline",
          widthFactor:
            horizontalCode === 3 ? safeWidthFactor : safeWidthFactor * fitScale,
        };
      }
    }

    const usesAlignmentPoint = horizontalCode !== 0 || verticalCode !== 0;
    const position =
      usesAlignmentPoint && alignmentPoint
        ? alignmentPoint
        : (startPoint ?? alignmentPoint);

    if (!position) {
      return null;
    }

    return {
      position,
      height: safeHeight,
      rotation: normalizeDegrees(rotation),
      horizontalAlignment:
        horizontalCode === 1 || horizontalCode === 4
          ? "center"
          : horizontalCode === 2
            ? "right"
            : "left",
      verticalAlignment:
        horizontalCode === 4 && verticalCode === 0
          ? "middle"
          : verticalCode === 1
            ? "bottom"
            : verticalCode === 2
              ? "middle"
              : verticalCode === 3
                ? "top"
                : "baseline",
      widthFactor: safeWidthFactor,
    };
  }

  private wrapTextLines(
    text: string,
    referenceWidth: number | null,
    height: number,
    widthFactor: number,
    actualWidth: number | null,
    actualHeight: number | null,
  ): string[] {
    const paragraphs = text.split("\n");

    if (!referenceWidth || referenceWidth <= 0) {
      return paragraphs.length > 0 ? paragraphs : [""];
    }

    // LibreDWG gerçek extents yüksekliği metnin tek satır olduğunu söylüyorsa
    // tarayıcı tarafında yeniden akış yapmayız. Bu, dar antet hücrelerinde
    // ELEKTRİK gibi sözcüklerin "ELEKTR / İK" şeklinde parçalanmasını önler.
    if (
      paragraphs.length === 1 &&
      actualHeight !== null &&
      actualHeight <= height * 1.85 &&
      (actualWidth === null || actualWidth <= referenceWidth * 1.08)
    ) {
      return paragraphs;
    }

    const result: string[] = [];

    for (const paragraph of paragraphs) {
      if (!paragraph) {
        result.push("");
        continue;
      }

      const words = paragraph.split(/\s+/).filter(Boolean);
      let currentLine = "";

      for (const word of words) {
        const candidate = currentLine ? `${currentLine} ${word}` : word;

        if (
          !currentLine ||
          estimateTextLineWidth(candidate, height, widthFactor) <=
            referenceWidth * 1.015
        ) {
          currentLine = candidate;
        } else {
          result.push(currentLine);
          currentLine = word;
        }
      }

      if (currentLine || result.length === 0) {
        result.push(currentLine);
      }
    }

    return result.length > 0 ? result : [""];
  }

  private resolveTextDirection(
    entity: UnknownRecord,
    style?: TextStyleDefinition,
  ): "left-to-right" | "top-to-bottom" | "by-style" {
    const value = entity["drawingDirection"];

    if (value === "top-to-bottom" || finiteNumber(value, 1) === 3) {
      return "top-to-bottom";
    }

    if (value === "by-style" || finiteNumber(value, 1) === 5) {
      return style?.vertical ? "top-to-bottom" : "by-style";
    }

    return "left-to-right";
  }

  private calculateBounds(entities: CadDrawingEntity[]): CadBounds {
    const builder = new CadBoundsBuilder();
    for (const entity of entities) builder.add(entity);
    return builder.finish();
  }

  private resolveCoordinateOffset(bounds: CadBounds): CadPoint | null {
    const maximumCoordinate = Math.max(
      Math.abs(bounds.minX),
      Math.abs(bounds.minY),
      Math.abs(bounds.maxX),
      Math.abs(bounds.maxY),
    );
    const extent = Math.max(bounds.width, bounds.height, 1);

    if (
      maximumCoordinate < SVG_SAFE_COORDINATE_LIMIT ||
      maximumCoordinate / extent < SVG_REBASE_RATIO
    ) {
      return null;
    }

    return {
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
    };
  }

  private translateEntitiesInPlace(
    entities: readonly CadDrawingEntity[],
    offset: CadPoint,
  ): void {
    const visitedPoints = new WeakSet<object>();

    for (const entity of entities) {
      this.translateEntityInPlace(entity, offset, visitedPoints);
    }
  }

  private translateEntityInPlace(
    entity: CadDrawingEntity,
    offset: CadPoint,
    visitedPoints = new WeakSet<object>(),
  ): void {
    const translatePoint = (point: CadPoint): void => {
      if (visitedPoints.has(point)) {
        return;
      }

      visitedPoints.add(point);
      point.x -= offset.x;
      point.y -= offset.y;
    };

    const translatePoints = (points: readonly CadPoint[]): void => {
      for (const point of points) {
        translatePoint(point);
      }
    };

    switch (entity.type) {
      case "line":
        translatePoint(entity.start);
        translatePoint(entity.end);
        break;

      case "polyline":
        translatePoints(entity.points);

        for (const segment of entity.widthSegments ?? []) {
          translatePoint(segment.start);
          translatePoint(segment.end);
        }

        for (const polygon of entity.widthPolygons ?? []) {
          translatePoints(polygon);
        }
        break;

      case "circle":
      case "arc":
        translatePoint(entity.center);
        break;

      case "text":
      case "point":
        translatePoint(entity.position);
        break;

      case "ellipse":
        translatePoint(entity.center);
        translatePoints(entity.points);
        break;

      case "spline":
        translatePoints(entity.controlPoints);
        translatePoints(entity.points);
        break;

      case "hatch":
        for (const loop of entity.loops) {
          translatePoints(loop.points);
        }
        break;
    }
  }
}

function asRecord(value: unknown): UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function appendItems<T>(target: T[], source: readonly T[]): void {
  for (const item of source) {
    target.push(item);
  }
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }

  if (value instanceof Map) {
    return [...value.values()];
  }

  const record = asRecord(value);
  return Object.keys(record).length > 0 ? Object.values(record) : [];
}

function asRecordArray(value: unknown): UnknownRecord[] {
  return asArray(value)
    .map(asRecord)
    .filter((record) => Object.keys(record).length > 0);
}

function entityType(entity: UnknownRecord): string {
  return normalizeName(
    stringValue(
      entity,
      ["type", "entityType", "dxfName", "subclassMarker"],
      "UNKNOWN",
    ),
  );
}

function stringValue(
  record: UnknownRecord,
  keys: string[],
  fallback: string,
): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" || typeof value === "number") {
      return String(value);
    }
  }
  return fallback;
}

function finiteNumber(value: unknown, fallback: number): number {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(number) ? number : fallback;
}

function positiveNumber(value: unknown, fallback: number): number {
  const number = finiteNumber(value, fallback);
  return number > 0 ? number : fallback;
}

function nullablePositiveNumber(value: unknown): number | null {
  const number = finiteNumber(value, Number.NaN);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function booleanValue(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  if (typeof value === "string") {
    return ["true", "1", "yes", "evet"].includes(value.toLowerCase());
  }
  return fallback;
}

function point2d(value: unknown): CadPoint | null {
  const record = asRecord(value);
  const x = finiteNumber(record["x"], Number.NaN);
  const y = finiteNumber(record["y"], Number.NaN);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function point3d(value: unknown): CadPoint3D | null {
  const point = point2d(value);
  return point ? { ...point, z: finiteNumber(asRecord(value)["z"], 0) } : null;
}

function normalizeName(value: string): string {
  return value.trim().toUpperCase();
}

function numericColor(value: unknown): string | null {
  const number = finiteNumber(value, Number.NaN);
  if (!Number.isFinite(number)) {
    return null;
  }
  const rgb = Math.abs(Math.trunc(number)) & 0xffffff;
  return rgb === 0 ? null : `#${rgb.toString(16).padStart(6, "0")}`;
}

function aciColor(index: number): string {
  const primary: Record<number, string> = {
    0: "#e2e8f0",
    1: "#ff0000",
    2: "#ffff00",
    3: "#00ff00",
    4: "#00ffff",
    5: "#0000ff",
    6: "#ff00ff",
    7: "#e2e8f0",
    8: "#808080",
    9: "#c0c0c0",
  };
  if (primary[index]) {
    return primary[index];
  }
  const hue = ((index - 10) % 24) * 15;
  const lightnessBand = Math.floor((index - 10) / 24) % 10;
  const lightness = Math.max(30, 75 - lightnessBand * 5);
  return hslToHex(hue, 100, lightness);
}

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100;
  const l = lightness / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - chroma / 2;
  let red = 0;
  let green = 0;
  let blue = 0;
  if (hue < 60) [red, green, blue] = [chroma, x, 0];
  else if (hue < 120) [red, green, blue] = [x, chroma, 0];
  else if (hue < 180) [red, green, blue] = [0, chroma, x];
  else if (hue < 240) [red, green, blue] = [0, x, chroma];
  else if (hue < 300) [red, green, blue] = [x, 0, chroma];
  else [red, green, blue] = [chroma, 0, x];
  return `#${[red, green, blue]
    .map((channel) =>
      Math.round((channel + m) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function normalizeLineWeight(value: number): number {
  if (!Number.isFinite(value) || value < 0)
    return DEFAULT_LINE_STYLE.lineWeight;
  if (value === 0) return 0.05;
  return value > 2 ? value / 100 : value;
}

function translationTransform(x: number, y: number): CadTransform {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

function rotationTransform(angle: number): CadTransform {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return { a: cosine, b: sine, c: -sine, d: cosine, e: 0, f: 0 };
}

function scaleTransform(x: number, y: number): CadTransform {
  return { a: x, b: 0, c: 0, d: y, e: 0, f: 0 };
}

function multiplyTransforms(
  first: CadTransform,
  second: CadTransform,
): CadTransform {
  return {
    a: first.a * second.a + first.c * second.b,
    b: first.b * second.a + first.d * second.b,
    c: first.a * second.c + first.c * second.d,
    d: first.b * second.c + first.d * second.d,
    e: first.a * second.e + first.c * second.f + first.e,
    f: first.b * second.e + first.d * second.f + first.f,
  };
}

function transformPoint(point: CadPoint, transform: CadTransform): CadPoint {
  return {
    x: transform.a * point.x + transform.c * point.y + transform.e,
    y: transform.b * point.x + transform.d * point.y + transform.f,
  };
}

function transformVector(vector: CadPoint, transform: CadTransform): CadPoint {
  return {
    x: transform.a * vector.x + transform.c * vector.y,
    y: transform.b * vector.x + transform.d * vector.y,
  };
}

function isIdentityTransform(transform: CadTransform): boolean {
  return (
    Math.abs(transform.a - 1) < EPSILON &&
    Math.abs(transform.b) < EPSILON &&
    Math.abs(transform.c) < EPSILON &&
    Math.abs(transform.d - 1) < EPSILON &&
    Math.abs(transform.e) < EPSILON &&
    Math.abs(transform.f) < EPSILON
  );
}

function dotColumns(transform: CadTransform): number {
  return transform.a * transform.c + transform.b * transform.d;
}

function createOcsBasis(normalValue: CadPoint3D): OcsBasis {
  const normal = normalizeVector3(normalValue);
  const arbitrary =
    Math.abs(normal.x) < 1 / 64 && Math.abs(normal.y) < 1 / 64
      ? { x: 0, y: 1, z: 0 }
      : { x: 0, y: 0, z: 1 };
  const xAxis = normalizeVector3(crossProduct(arbitrary, normal));
  const yAxis = normalizeVector3(crossProduct(normal, xAxis));
  return { xAxis, yAxis, normal };
}

function normalizeVector3(vector: CadPoint3D): CadPoint3D {
  const length = Math.hypot(vector.x, vector.y, vector.z) || 1;
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

function crossProduct(first: CadPoint3D, second: CadPoint3D): CadPoint3D {
  return {
    x: first.y * second.z - first.z * second.y,
    y: first.z * second.x - first.x * second.z,
    z: first.x * second.y - first.y * second.x,
  };
}

function sampleCircularArc(
  center: CadPoint,
  radius: number,
  startAngle: number,
  endAngle: number,
  counterClockwise: boolean,
): CadPoint[] {
  let sweep = normalizedSweep(startAngle, endAngle);
  if (!counterClockwise)
    sweep = sweep >= Math.PI * 2 - EPSILON ? -Math.PI * 2 : sweep - Math.PI * 2;
  const steps = Math.max(12, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
  const points: CadPoint[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const angle = startAngle + (sweep * step) / steps;
    points.push({
      x: center.x + radius * Math.cos(angle),
      y: center.y + radius * Math.sin(angle),
    });
  }
  return points;
}

function normalizedSweep(start: number, end: number): number {
  let sweep = end - start;
  while (sweep <= 0) sweep += Math.PI * 2;
  return Math.min(sweep, Math.PI * 2);
}

function isCubicBezierSpline(
  controlPoints: readonly CadPoint[],
  degree: number,
  knots: readonly number[],
  weights: readonly number[],
): boolean {
  if (degree !== 3 || controlPoints.length !== 4) {
    return false;
  }

  if (
    weights.length > 0 &&
    weights.some((weight) => Math.abs(weight - weights[0]) > EPSILON)
  ) {
    return false;
  }

  if (knots.length === 0) {
    return true;
  }

  if (knots.length < 8) {
    return false;
  }

  const first = knots[0];
  const last = knots[knots.length - 1];
  return (
    last > first &&
    knots.slice(0, 4).every((value) => Math.abs(value - first) < EPSILON) &&
    knots.slice(-4).every((value) => Math.abs(value - last) < EPSILON)
  );
}

function radiansToDegrees(value: number): number {
  return (value * 180) / Math.PI;
}

function normalizeDegrees(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return ((value % 360) + 360) % 360;
}

/**
 * LibreDWG 0.7.x çıktısında bazı DWG sürümleri extentsWidth/extentsHeight
 * alanlarını CAD yerel eksenlerine göre, bazıları ise ters sırada yayınlıyor.
 * Alan adını körlemesine kullanmak yazıyı 6-10 kat sıkıştırabiliyor. Referans
 * kutusu varsa genişliğe en yakın değeri; yoksa beklenen metin yüksekliğine en
 * yakın değeri seçerek sürümden bağımsız şekilde eksenleri çözeriz.
 */
function resolveLibreTextExtents(
  textSource: UnknownRecord,
  embeddedMText: UnknownRecord,
  referenceWidth: number | null,
  textHeight: number,
  text: string,
): { width: number | null; height: number | null } {
  const first = nullablePositiveNumber(
    textSource["extentsWidth"] ?? embeddedMText["extentsWidth"],
  );
  const second = nullablePositiveNumber(
    textSource["extentsHeight"] ?? embeddedMText["extentsHeight"],
  );

  if (first === null || second === null) {
    return { width: null, height: null };
  }

  if (referenceWidth !== null && referenceWidth > EPSILON) {
    const firstDistance = Math.abs(Math.log(first / referenceWidth));
    const secondDistance = Math.abs(Math.log(second / referenceWidth));

    return firstDistance <= secondDistance
      ? { width: first, height: second }
      : { width: second, height: first };
  }

  const explicitLineCount = Math.max(text.split("\n").length, 1);
  const expectedHeight = Math.max(
    textHeight * (1 + Math.max(explicitLineCount - 1, 0) * 1.66),
    EPSILON,
  );
  const firstDistance = Math.abs(Math.log(first / expectedHeight));
  const secondDistance = Math.abs(Math.log(second / expectedHeight));

  return firstDistance <= secondDistance
    ? { width: second, height: first }
    : { width: first, height: second };
}

function estimateTextLineWidth(
  text: string,
  height: number,
  widthFactor: number,
): number {
  let emWidth = 0;

  for (const character of text || " ") {
    if (/\s/u.test(character)) {
      emWidth += 0.34;
    } else if (/[.,:;!|'`ijlIİı1()\[\]]/u.test(character)) {
      emWidth += 0.31;
    } else if (/[MWmw@%&ĞŞÇÖÜ]/u.test(character)) {
      emWidth += 0.86;
    } else if (/[A-ZÇĞİÖŞÜ0-9]/u.test(character)) {
      emWidth += 0.64;
    } else {
      emWidth += 0.54;
    }
  }

  return Math.max(emWidth, 0.2) * height * widthFactor;
}

function resolveCadFontFamily(
  styleName: string,
  fontFileName: string | null,
): string {
  const source = `${styleName} ${fontFileName ?? ""}`.toLowerCase();
  const fileBaseName = (fontFileName ?? "")
    .replace(/^.*[\\/]/, "")
    .replace(/\.(shx|ttf|otf)$/i, "")
    .trim();

  if (/romans|romand|times|serif/.test(source)) {
    return '"Times New Roman", Times, serif';
  }

  if (/courier|mono|monotxt|isocp|isocpeur/.test(source)) {
    return '"Courier New", Consolas, monospace';
  }

  if (/simplex|txt|narrow|gothic|iso/.test(source)) {
    return '"Arial Narrow", Arial, sans-serif';
  }

  if (/arial|helvetica|swiss/.test(source)) {
    return "Arial, Helvetica, sans-serif";
  }

  if (fileBaseName && !fontFileName?.toLowerCase().endsWith(".shx")) {
    const safeName = fileBaseName.replace(/["']/g, "").trim();

    if (safeName) {
      return `"${safeName}", Arial, sans-serif`;
    }
  }

  return "Arial, Helvetica, sans-serif";
}

function resolveCadFontTraits(fontFileName: string | null): {
  fontWeight: 400 | 700;
  fontStyle: "normal" | "italic";
} {
  const fileName = (fontFileName ?? "").replace(/^.*[\\/]/, "").toLowerCase();
  const fontWeight: 400 | 700 =
    /(?:bold|black|heavy|demi|arialbd|arialbi|calibrib|trebucbd)/.test(fileName)
      ? 700
      : 400;
  const fontStyle: "normal" | "italic" =
    /(?:italic|oblique|ariali|arialbi|calibrii|trebucit)/.test(fileName)
      ? "italic"
      : "normal";

  return { fontWeight, fontStyle };
}

function parsePrimaryMTextFormatting(value: string): {
  widthFactor: number | null;
  fontFamily: string | null;
  fontWeight: 400 | 700 | null;
  fontStyle: "normal" | "italic" | null;
} {
  const widthMatch = /\\W([+-]?(?:\d+(?:\.\d*)?|\.\d+))x?;/i.exec(value);
  const parsedWidth = widthMatch ? Number(widthMatch[1]) : Number.NaN;
  const fontMatch = /\\F[^;|]*(?:\|[^;]*)?;/i.exec(value);
  const fontCommand = fontMatch?.[0] ?? "";
  const fontNameMatch = /\\F([^;|]*)/i.exec(fontCommand);
  const boldMatch = /\|b([01])/i.exec(fontCommand);
  const italicMatch = /\|i([01])/i.exec(fontCommand);

  return {
    widthFactor:
      Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : null,
    fontFamily: fontNameMatch?.[1]
      ? resolveCadFontFamily(fontNameMatch[1].trim(), null)
      : null,
    fontWeight: boldMatch ? (boldMatch[1] === "1" ? 700 : 400) : null,
    fontStyle: italicMatch
      ? italicMatch[1] === "1"
        ? "italic"
        : "normal"
      : null,
  };
}

const WINDOWS_1254_DECIMAL_CHARACTERS: Readonly<Record<number, string>> = {
  208: "Ğ",
  221: "İ",
  222: "Ş",
  240: "ğ",
  253: "ı",
  254: "ş",
};

function cleanCadText(value: string): string {
  const cleaned = decodeCadUnicodeEscapes(value)
    // MTEXT'te küçük `\\p...;` paragraf özelliğidir, büyük `\\P` ise satır
    // sonudur. Büyük/küçük harf duyarsız değiştirmek `\\pqc;` ifadesini
    // yanlışlıkla `qc;` metnine dönüştürüyordu.
    .replace(/\\p[^;]*;/g, "")
    .replace(/\\P/g, "\n")
    .replace(/\\X/g, "\n")
    .replace(/\\S([^;]*);/gi, (_match, stacked: string) =>
      stacked.replace(/[#^]/g, "/").replace(/\\/g, ""),
    )
    .replace(/\\~|%%32/g, " ")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "±")
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%(\d{2,3})/g, (_match, code: string) => {
      const characterCode = Number(code);
      return Number.isFinite(characterCode)
        ? (WINDOWS_1254_DECIMAL_CHARACTERS[characterCode] ??
            String.fromCharCode(characterCode))
        : "";
    })
    .replace(/\\[AaCcFfHhQqTtWw][^;]*;/g, "")
    .replace(/\\[LlOoKk]/g, "")
    .replace(/\\([{}\\])/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/[\u0000\uFFFD]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .normalize("NFC")
    .trim();

  return repairTurkishCadText(cleaned);
}

/**
 * Bazı eski Türkçe SHX fontları tek bir özel glifte birden fazla harf bağlar.
 * LibreDWG bu glifleri Unicode özel karakterleri olarak döndürdüğünde tarayıcı
 * aynı kod noktasını farklı bir alfabe işareti gibi çizer. Dosyada gözlenen
 * eşlemeler kelime tahmini yapılmadan burada gerçek harf dizisine çevrilir.
 */
function repairTurkishCadText(value: string): string {
  const directCharacterMap: Readonly<Record<string, string>> = {
    "౺": "ÇA",
    "౾": "ÇE",
    Ð: "Ğ",
    ð: "ğ",
    Ý: "İ",
    ý: "ı",
    Þ: "Ş",
    þ: "ş",
  };
  const characters = Array.from(value);

  return characters
    .map((character, index) => {
      const directReplacement = directCharacterMap[character];
      if (directReplacement) return directReplacement;

      if (
        character === "ψ" ||
        character === "Ψ" ||
        character === "ч" ||
        character === "Ч"
      ) {
        const previousCharacter = characters[index - 1] ?? "";
        const nextCharacter = characters[index + 1] ?? "";
        const nextToUppercaseText =
          /[A-ZÇĞİÖŞÜ]/u.test(previousCharacter) ||
          /[A-ZÇĞİÖŞÜ]/u.test(nextCharacter);
        return nextToUppercaseText ? "Ç" : "ç";
      }

      return character;
    })
    .join("");
}

function decodeCadUnicodeEscapes(value: string): string {
  return value.replace(
    /(?:\\)?U\+([0-9a-f]{4,8})/gi,
    (_match, hexadecimal: string) => {
      const codePoint = Number.parseInt(hexadecimal, 16);

      if (
        !Number.isFinite(codePoint) ||
        codePoint < 0 ||
        codePoint > 0x10ffff
      ) {
        return "\uFFFD";
      }

      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return "\uFFFD";
      }
    },
  );
}

function cleanCadTextLines(value: string): string[] {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(
      (line, index, all) =>
        line.length > 0 || (index > 0 && index < all.length - 1),
    );
  return lines.length > 0 ? lines : [value];
}

function createCirclePolygon(
  center: CadPoint,
  radius: number,
  steps: number,
): CadPoint[] {
  return Array.from({ length: steps }, (_, index) => {
    const angle = (index / steps) * Math.PI * 2;
    return {
      x: center.x + radius * Math.cos(angle),
      y: center.y + radius * Math.sin(angle),
    };
  });
}

function pointsEqual(first: CadPoint, second: CadPoint): boolean {
  return (
    Math.abs(first.x - second.x) < 1e-7 && Math.abs(first.y - second.y) < 1e-7
  );
}

function lerp(start: number, end: number, ratio: number): number {
  return start + (end - start) * ratio;
}

function createClampedKnots(pointCount: number, degree: number): number[] {
  const knotCount = pointCount + degree + 1;
  const last = pointCount - degree;
  return Array.from({ length: knotCount }, (_, index) => {
    if (index <= degree) return 0;
    if (index >= pointCount) return last;
    return index - degree;
  });
}

function bsplineBasis(
  index: number,
  degree: number,
  parameter: number,
  knots: number[],
): number {
  const basis: number[] = Array.from({ length: degree + 1 }, (_, offset) =>
    knots[index + offset] <= parameter && parameter < knots[index + offset + 1]
      ? 1
      : 0,
  );

  for (let currentDegree = 1; currentDegree <= degree; currentDegree += 1) {
    const remainingBasisCount = degree - currentDegree + 1;

    for (let offset = 0; offset < remainingBasisCount; offset += 1) {
      const currentIndex = index + offset;
      const firstDenominator =
        knots[currentIndex + currentDegree] - knots[currentIndex];
      const secondDenominator =
        knots[currentIndex + currentDegree + 1] - knots[currentIndex + 1];
      const first =
        Math.abs(firstDenominator) < EPSILON
          ? 0
          : ((parameter - knots[currentIndex]) / firstDenominator) *
            basis[offset];
      const second =
        Math.abs(secondDenominator) < EPSILON
          ? 0
          : ((knots[currentIndex + currentDegree + 1] - parameter) /
              secondDenominator) *
            basis[offset + 1];

      basis[offset] = first + second;
    }
  }

  return basis[0] ?? 0;
}

function calculateTextBounds(entity: CadTextEntity): CadPoint[] {
  const lines = entity.lines?.length
    ? entity.lines
    : entity.text.split(/\r?\n/);
  const widthFactor = entity.widthFactor ?? 1;
  const estimatedWidth = Math.max(
    ...lines.map((line) =>
      estimateTextLineWidth(line, entity.height, widthFactor),
    ),
    entity.height * 0.2,
  );
  const lineHeight =
    entity.height *
    1.66 *
    Math.min(Math.max(entity.lineSpacingFactor ?? 1, 0.25), 4);
  const estimatedHeight =
    entity.height + Math.max(lines.length - 1, 0) * lineHeight;
  const width = entity.actualWidth ?? estimatedWidth;
  const height = entity.actualHeight ?? estimatedHeight;
  let minX = 0;
  let maxX = width;

  if (entity.horizontalAlignment === "center") {
    minX = -width / 2;
    maxX = width / 2;
  } else if (entity.horizontalAlignment === "right") {
    minX = -width;
    maxX = 0;
  }

  let minY = -entity.height * 0.8;
  let maxY = height - entity.height * 0.8;

  if (entity.verticalAlignment === "top") {
    minY = 0;
    maxY = height;
  } else if (entity.verticalAlignment === "middle") {
    minY = -height / 2;
    maxY = height / 2;
  } else if (entity.verticalAlignment === "bottom") {
    minY = -height;
    maxY = 0;
  }

  const backgroundScale = entity.backgroundFill?.enabled
    ? Math.min(Math.max(entity.backgroundFill.scale, 1), 5)
    : 1;
  const padding = ((backgroundScale - 1) * entity.height) / 2;
  minX -= padding;
  maxX += padding;
  minY -= padding;
  maxY += padding;

  const angle = (entity.rotation * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const obliqueTangent = Math.tan(((entity.obliqueAngle ?? 0) * Math.PI) / 180);

  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ].map((point) => {
    const mirroredX = entity.mirroredX ? -point.x : point.x;
    const mirroredY = entity.mirroredY ? -point.y : point.y;
    const obliqueX = mirroredX + obliqueTangent * mirroredY;

    return {
      x: entity.position.x + obliqueX * cosine + mirroredY * sine,
      y: entity.position.y + obliqueX * sine - mirroredY * cosine,
    };
  });
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  return new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 3 }).format(
    value,
  );
}
