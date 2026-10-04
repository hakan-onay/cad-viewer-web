import { Injectable } from "@angular/core";

import DxfParser, {
  type I3DfaceEntity,
  type IArcEntity,
  type IAttdefEntity,
  type IBlock,
  type ICircleEntity,
  type IDxf,
  type IDimensionEntity,
  type IEllipseEntity,
  type IEntity,
  type IInsertEntity,
  type ILineEntity,
  type IMtextEntity,
  type IPoint,
  type IPointEntity,
  type ISolidEntity,
  type ISplineEntity,
  type ITextEntity,
} from "dxf-parser";

import type {
  CadBounds,
  CadDrawing,
  CadDrawingEntity,
  CadDrawingLayer,
  CadDrawingUnit,
  CadEntityLineStyle,
  CadHatchLoop,
  CadPoint,
  CadPolylineWidthSegment,
  CadTextBackgroundFill,
  CadTextDrawingDirection,
  CadTextEntity,
  CadTextHorizontalAlignment,
  CadTextSourceType,
  CadTextVerticalAlignment,
} from "../models/cad-drawing";

export interface DxfImportSummary {
  entityCount: number;
  layerNames: string[];
  entityTypes: Record<string, number>;
}

export interface DxfImportResult {
  drawing: CadDrawing;
  summary: DxfImportSummary;
}

interface CadTransform {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

interface ExpansionContext {
  transform: CadTransform;
  inheritedLayerName: string | null;
  inheritedColor: string | null;
  inheritedLineStyle: CadEntityLineStyle | null;
  attributeOverrides: ReadonlyMap<string, RawAttribute> | null;
  idPrefix: string;
  depth: number;
  blockStack: ReadonlySet<string>;
}

interface EntityLineStyleSource {
  lineType?: string;
  lineTypeScale?: number;
  lineweight?: number;
}

interface DxfLayerWithLineStyle {
  lineType?: string;
  lineweight?: number;
}

interface EntityExpansion {
  entities: CadDrawingEntity[];
  unsupportedCount: number;
}

interface RawThreeDFace {
  handle: string | null;
  layerName: string;
  points: IPoint[];
}

interface RawAttribute {
  handle: string | null;
  layerName: string;
  tag: string;
  text: string;
  startPoint: CadPoint | null;
  alignmentPoint: CadPoint | null;
  textHeight: number | undefined;
  rotation: number | undefined;
  widthFactor: number | undefined;
  obliqueAngle: number | undefined;
  styleName: string;
  generationFlags: number;
  horizontalJustification: number;
  verticalJustification: number;
  invisible: boolean;
  constant: boolean;
  colorIndex: number | null;
  trueColor: number | null;
  lineType?: string;
  lineTypeScale?: number;
  lineweight?: number;
}

interface RawTextMetadata {
  entityType: "TEXT" | "MTEXT";
  handle: string | null;
  layerName: string;
  text: string;
  styleName: string;
  widthFactor: number | undefined;
  obliqueAngle: number | undefined;
  generationFlags: number;
  horizontalJustification: number;
  verticalJustification: number;
  attachmentPoint: number;
  drawingDirection: number;
  referenceWidth: number | undefined;
  lineSpacingFactor: number | undefined;
  lineSpacingStyle: number;
  backgroundMode: number;
  backgroundScale: number | undefined;
  backgroundColorIndex: number | null;
  backgroundTrueColor: number | null;
  rotationValue: number | undefined;
  directionVector: CadPoint | null;
  lastOrientationSource: "rotation" | "direction" | null;
  position: CadPoint | null;
}

interface TextEntityWithRawMetadata extends IEntity {
  __rawTextMetadata?: RawTextMetadata;
}

interface CadTextLayout {
  position: CadPoint;
  height: number;
  rotation: number;
  horizontalAlignment: CadTextHorizontalAlignment;
  verticalAlignment: CadTextVerticalAlignment;
  widthFactor: number;
}

interface RawInsertAttributes {
  handle: string | null;
  blockName: string;
  position: CadPoint | null;
  attributes: RawAttribute[];
}

interface InsertEntityWithAttributes extends IInsertEntity {
  __rawAttributes?: RawAttribute[];
}

interface RawDxfPair {
  code: number;
  value: string;
}

interface RawHatchData {
  patternName: string;
  solidFill: boolean;
  associative: boolean;
  style: 0 | 1 | 2;
  patternAngle: number;
  patternScale: number;
  loops: CadHatchLoop[];
}

interface RawHatchEntity extends IEntity {
  type: "HATCH";
  __hatchData: RawHatchData;
}

interface LocatedRawHatch {
  blockName: string | null;
  entity: RawHatchEntity;
}

interface HatchPolylineVertex extends CadPoint {
  bulge: number;
}

interface DxfPolylineVertexWithBulge extends IPoint {
  /**
   * DXF grup kodu 42. Değer, bu köşe ile sonraki köşe arasındaki
   * yayın tan(includedAngle / 4) karşılığıdır.
   */
  bulge?: number;
  startWidth?: number;
  endWidth?: number;
}

interface CadVector3 {
  x: number;
  y: number;
  z: number;
}

interface OcsBasis {
  xAxis: CadVector3;
  yAxis: CadVector3;
  normal: CadVector3;
}

interface DxfPolylineWithOcs {
  type: "LWPOLYLINE" | "POLYLINE";
  vertices: DxfPolylineVertexWithBulge[];
  shape?: boolean;
  elevation?: number;
  position?: Partial<CadVector3>;
  extrusionDirection?: Partial<CadVector3>;
  extrusionDirectionX?: number;
  extrusionDirectionY?: number;
  extrusionDirectionZ?: number;
  is3dPolyline?: boolean;
  width?: number;
  defaultStartWidth?: number;
  defaultEndWidth?: number;
}

interface RawPolylineVertexWidth {
  startWidth?: number;
  endWidth?: number;
}

interface RawPolylineWidthData {
  handle: string | null;
  layerName: string;
  defaultStartWidth?: number;
  defaultEndWidth?: number;
  vertexWidths: RawPolylineVertexWidth[];
}

interface PolylineGeometry {
  points: CadPoint[];
  widthSegments: CadPolylineWidthSegment[];
  widthPolygons: CadPoint[][];
}

interface HatchLoopParseResult {
  loop: CadHatchLoop | null;
  nextIndex: number;
}

const IDENTITY_TRANSFORM: Readonly<CadTransform> = {
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  e: 0,
  f: 0,
};

const MAX_BLOCK_DEPTH = 12;
const MAX_BLOCK_ARRAY_INSTANCES = 2000;
const DEFAULT_LINE_WEIGHT_MM = 0.25;
const OCS_AXIS_EPSILON = 1 / 64;
const VECTOR_EPSILON = 0.000000001;
const WIDTH_EPSILON = 0.000000001;
const WIDTH_JOIN_SEGMENT_COUNT = 12;

@Injectable({
  providedIn: "root",
})
export class DxfImportService {
  private readonly parser = new DxfParser();

  private readonly rawInsertAttributesByHandle = new Map<
    string,
    RawAttribute[]
  >();
  private readonly rawInsertAttributesBySignature = new Map<
    string,
    RawAttribute[]
  >();
  private readonly rawAttributeDefinitionsByBlockName = new Map<
    string,
    RawAttribute[]
  >();

  private readonly fallbackColors = [
    "#e2e8f0",
    "#38bdf8",
    "#fbbf24",
    "#f472b6",
    "#a7f3d0",
    "#c084fc",
  ];

  private readonly unitDefinitions: Record<
    number,
    Omit<CadDrawingUnit, "code">
  > = {
    0: {
      name: "Birimsiz",
      symbol: "birim",
      millimetersPerUnit: null,
    },
    1: {
      name: "İnç",
      symbol: "in",
      millimetersPerUnit: 25.4,
    },
    2: {
      name: "Fit",
      symbol: "ft",
      millimetersPerUnit: 304.8,
    },
    3: {
      name: "Mil",
      symbol: "mi",
      millimetersPerUnit: 1_609_344,
    },
    4: {
      name: "Milimetre",
      symbol: "mm",
      millimetersPerUnit: 1,
    },
    5: {
      name: "Santimetre",
      symbol: "cm",
      millimetersPerUnit: 10,
    },
    6: {
      name: "Metre",
      symbol: "m",
      millimetersPerUnit: 1000,
    },
    7: {
      name: "Kilometre",
      symbol: "km",
      millimetersPerUnit: 1_000_000,
    },
    8: {
      name: "Mikroinç",
      symbol: "µin",
      millimetersPerUnit: 0.0000254,
    },
    9: {
      name: "Mil",
      symbol: "mil",
      millimetersPerUnit: 0.0254,
    },
    10: {
      name: "Yarda",
      symbol: "yd",
      millimetersPerUnit: 914.4,
    },
    11: {
      name: "Angström",
      symbol: "Å",
      millimetersPerUnit: 1e-7,
    },
    12: {
      name: "Nanometre",
      symbol: "nm",
      millimetersPerUnit: 0.000001,
    },
    13: {
      name: "Mikron",
      symbol: "µm",
      millimetersPerUnit: 0.001,
    },
    14: {
      name: "Desimetre",
      symbol: "dm",
      millimetersPerUnit: 100,
    },
    15: {
      name: "Dekametre",
      symbol: "dam",
      millimetersPerUnit: 10_000,
    },
    16: {
      name: "Hektometre",
      symbol: "hm",
      millimetersPerUnit: 100_000,
    },
    17: {
      name: "Gigametre",
      symbol: "Gm",
      millimetersPerUnit: 1e12,
    },
    18: {
      name: "Astronomik Birim",
      symbol: "AU",
      millimetersPerUnit: 149_597_870_700_000,
    },
    19: {
      name: "Işık Yılı",
      symbol: "ly",
      millimetersPerUnit: 9.4607304725808e18,
    },
    20: {
      name: "Parsek",
      symbol: "pc",
      millimetersPerUnit: 3.085677581491367e19,
    },
  };

  parseSummary(source: string): DxfImportSummary {
    const drawing = this.parseSource(source);

    this.attachRawHatches(source, drawing);

    return this.createSummary(drawing);
  }

  importDrawing(source: string, fileName: string): DxfImportResult {
    const sourceDrawing = this.parseSource(source);

    this.repairThreeDFaceVertices(source, sourceDrawing);
    this.attachRawPolylineWidths(source, sourceDrawing);
    this.attachRawTextMetadata(source, sourceDrawing);
    this.attachRawInsertAttributes(source, sourceDrawing);
    this.attachRawHatches(source, sourceDrawing);

    const expansion = this.expandEntities(
      sourceDrawing.entities,
      sourceDrawing,
      {
        transform: IDENTITY_TRANSFORM,
        inheritedLayerName: null,
        inheritedColor: null,
        inheritedLineStyle: null,
        attributeOverrides: null,
        idPrefix: "",
        depth: 0,
        blockStack: new Set<string>(),
      },
    );

    const entities = expansion.entities;

    if (entities.length === 0) {
      throw new Error("DXF dosyasında desteklenen çizim nesnesi bulunamadı.");
    }

    return {
      summary: this.createSummary(sourceDrawing),

      drawing: {
        fileName,
        entities,
        layers: this.createLayers(entities, sourceDrawing),
        bounds: this.calculateBounds(entities),
        unit: this.resolveUnit(sourceDrawing),
        unsupportedEntityCount: expansion.unsupportedCount,
      },
    };
  }

  private parseSource(source: string): IDxf {
    const drawing = this.parser.parse(source);

    if (!drawing) {
      throw new Error("DXF dosyası ayrıştırılamadı.");
    }

    this.attachRawLayerLineStyles(source, drawing);

    return drawing;
  }

  /**
   * dxf-parser 1.1.x LAYER kayıtlarında renk ve görünürlüğü okur; ancak grup
   * kodu 6 (linetype) ile 370'i (lineweight) modeline aktarmadığı için bu iki
   * ortak özelliği ham DXF çiftlerinden tamamlıyoruz.
   */
  private attachRawLayerLineStyles(source: string, drawing: IDxf): void {
    const pairs = this.createRawDxfPairs(source);
    let pairIndex = 0;

    while (pairIndex < pairs.length) {
      const marker = pairs[pairIndex];

      if (marker.code !== 0 || marker.value.toUpperCase() !== "LAYER") {
        pairIndex += 1;
        continue;
      }

      pairIndex += 1;

      let layerName = "";
      let lineType: string | undefined;
      let lineweight: number | undefined;

      while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
        const pair = pairs[pairIndex];

        if (pair.code === 2) {
          layerName = pair.value;
        } else if (pair.code === 6) {
          lineType = pair.value;
        } else if (pair.code === 370) {
          lineweight = this.parseFiniteNumber(pair.value);
        }

        pairIndex += 1;
      }

      const normalizedLayerName = layerName.trim().toUpperCase();

      if (!normalizedLayerName) {
        continue;
      }

      const sourceLayers = drawing.tables?.layer?.layers ?? {};

      const matchingLayerName = Object.keys(sourceLayers).find(
        (name) => name.trim().toUpperCase() === normalizedLayerName,
      );

      if (!matchingLayerName) {
        continue;
      }

      const sourceLayer = sourceLayers[
        matchingLayerName
      ] as DxfLayerWithLineStyle;

      if (lineType?.trim()) {
        sourceLayer.lineType = lineType.trim();
      }

      if (Number.isFinite(lineweight)) {
        sourceLayer.lineweight = Number(lineweight);
      }
    }
  }

  private repairThreeDFaceVertices(source: string, drawing: IDxf): void {
    const rawFaces = this.extractRawThreeDFaces(source);

    if (rawFaces.length === 0) {
      return;
    }

    const blockFaces = Object.values(drawing.blocks ?? {}).flatMap(
      (block) => block.entities ?? [],
    );

    const parsedFaces = [...blockFaces, ...drawing.entities].filter(
      (entity): entity is I3DfaceEntity => entity.type === "3DFACE",
    );

    const usedRawFaceIndexes = new Set<number>();

    for (const face of parsedFaces) {
      const handle = String(face.handle ?? "")
        .trim()
        .toUpperCase();

      let rawFaceIndex = handle
        ? rawFaces.findIndex(
            (rawFace, index) =>
              !usedRawFaceIndexes.has(index) &&
              rawFace.handle?.toUpperCase() === handle,
          )
        : -1;

      if (rawFaceIndex < 0) {
        const firstParsedPoint = face.vertices?.[0];

        rawFaceIndex = rawFaces.findIndex((rawFace, index) => {
          if (usedRawFaceIndexes.has(index) || rawFace.points.length < 3) {
            return false;
          }

          const layerMatches =
            !face.layer ||
            !rawFace.layerName ||
            face.layer.toUpperCase() === rawFace.layerName.toUpperCase();

          return (
            layerMatches &&
            Boolean(firstParsedPoint) &&
            this.areSamePoints(firstParsedPoint, rawFace.points[0])
          );
        });
      }

      if (rawFaceIndex < 0) {
        continue;
      }

      const rawFace = rawFaces[rawFaceIndex];

      usedRawFaceIndexes.add(rawFaceIndex);

      if (rawFace.points.length >= 3) {
        face.vertices = rawFace.points;
      }
    }
  }

  private extractRawThreeDFaces(source: string): RawThreeDFace[] {
    const lines = source.replace(/\r/g, "").split("\n");
    const result: RawThreeDFace[] = [];

    let lineIndex = 0;

    while (lineIndex + 1 < lines.length) {
      const groupCode = Number(lines[lineIndex].trim());
      const groupValue = lines[lineIndex + 1].trim();

      if (groupCode !== 0 || groupValue.toUpperCase() !== "3DFACE") {
        lineIndex += 2;
        continue;
      }

      lineIndex += 2;

      let handle: string | null = null;
      let layerName = "";

      const sourcePoints: Array<Partial<IPoint>> = [{}, {}, {}, {}];

      while (lineIndex + 1 < lines.length) {
        const entityCode = Number(lines[lineIndex].trim());
        const entityValue = lines[lineIndex + 1].trim();

        if (entityCode === 0) {
          break;
        }

        if (entityCode === 5) {
          handle = entityValue;
        } else if (entityCode === 8) {
          layerName = entityValue;
        } else if (entityCode >= 10 && entityCode <= 13) {
          sourcePoints[entityCode - 10].x = Number(entityValue);
        } else if (entityCode >= 20 && entityCode <= 23) {
          sourcePoints[entityCode - 20].y = Number(entityValue);
        } else if (entityCode >= 30 && entityCode <= 33) {
          sourcePoints[entityCode - 30].z = Number(entityValue);
        }

        lineIndex += 2;
      }

      const points = sourcePoints
        .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
        .map<IPoint>((point) => ({
          x: Number(point.x),
          y: Number(point.y),
          z: Number.isFinite(point.z) ? Number(point.z) : 0,
        }));

      if (points.length >= 3) {
        result.push({
          handle,
          layerName,
          points,
        });
      }
    }

    return result;
  }

  /**
   * dxf-parser 1.1.x klasik POLYLINE başlığındaki 40/41 kodlarını ve VERTEX
   * genişliklerini modeline aktarmıyor. Ham çiftlerden okuyup ayrıştırılmış
   * POLYLINE nesnelerine ekleyerek eski DXF sürümlerini de destekliyoruz.
   */
  private attachRawPolylineWidths(source: string, drawing: IDxf): void {
    const rawPolylines = this.extractRawPolylineWidths(source);

    if (rawPolylines.length === 0) {
      return;
    }

    const blockPolylines = Object.values(drawing.blocks ?? {}).flatMap(
      (block) => block.entities ?? [],
    );

    const parsedPolylines = [...blockPolylines, ...drawing.entities]
      .filter((entity) => entity.type === "POLYLINE")
      .map((entity) => entity as unknown as DxfPolylineWithOcs & IEntity);

    const usedRawIndexes = new Set<number>();

    for (const polyline of parsedPolylines) {
      const handle = this.normalizeHandle(polyline.handle);

      let rawIndex = handle
        ? rawPolylines.findIndex(
            (rawPolyline, index) =>
              !usedRawIndexes.has(index) &&
              this.normalizeHandle(rawPolyline.handle) === handle,
          )
        : -1;

      if (rawIndex < 0) {
        const layerName = (polyline.layer || "0").trim().toUpperCase();

        rawIndex = rawPolylines.findIndex(
          (rawPolyline, index) =>
            !usedRawIndexes.has(index) &&
            rawPolyline.layerName.trim().toUpperCase() === layerName &&
            rawPolyline.vertexWidths.length === polyline.vertices.length,
        );
      }

      if (rawIndex < 0) {
        continue;
      }

      const rawPolyline = rawPolylines[rawIndex];

      usedRawIndexes.add(rawIndex);

      if (Number.isFinite(rawPolyline.defaultStartWidth)) {
        polyline.defaultStartWidth = Number(rawPolyline.defaultStartWidth);
      }

      if (Number.isFinite(rawPolyline.defaultEndWidth)) {
        polyline.defaultEndWidth = Number(rawPolyline.defaultEndWidth);
      }

      polyline.vertices.forEach((vertex, index) => {
        const rawWidth = rawPolyline.vertexWidths[index];

        if (!rawWidth) {
          return;
        }

        if (Number.isFinite(rawWidth.startWidth)) {
          vertex.startWidth = Number(rawWidth.startWidth);
        }

        if (Number.isFinite(rawWidth.endWidth)) {
          vertex.endWidth = Number(rawWidth.endWidth);
        }
      });
    }
  }

  private extractRawPolylineWidths(source: string): RawPolylineWidthData[] {
    const pairs = this.createRawDxfPairs(source);
    const result: RawPolylineWidthData[] = [];
    let pairIndex = 0;

    while (pairIndex < pairs.length) {
      const marker = pairs[pairIndex];

      if (marker.code !== 0 || marker.value.toUpperCase() !== "POLYLINE") {
        pairIndex += 1;
        continue;
      }

      pairIndex += 1;

      let handle: string | null = null;
      let layerName = "0";
      let defaultStartWidth: number | undefined;
      let defaultEndWidth: number | undefined;

      while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
        const pair = pairs[pairIndex];

        if (pair.code === 5) {
          handle = pair.value;
        } else if (pair.code === 8) {
          layerName = pair.value;
        } else if (pair.code === 40) {
          defaultStartWidth = this.parseFiniteNumber(pair.value);
        } else if (pair.code === 41) {
          defaultEndWidth = this.parseFiniteNumber(pair.value);
        }

        pairIndex += 1;
      }

      const vertexWidths: RawPolylineVertexWidth[] = [];

      while (
        pairIndex < pairs.length &&
        pairs[pairIndex].code === 0 &&
        pairs[pairIndex].value.toUpperCase() === "VERTEX"
      ) {
        pairIndex += 1;

        let startWidth: number | undefined;
        let endWidth: number | undefined;

        while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
          const pair = pairs[pairIndex];

          if (pair.code === 40) {
            startWidth = this.parseFiniteNumber(pair.value);
          } else if (pair.code === 41) {
            endWidth = this.parseFiniteNumber(pair.value);
          }

          pairIndex += 1;
        }

        vertexWidths.push({
          startWidth,
          endWidth,
        });
      }

      result.push({
        handle,
        layerName,
        defaultStartWidth,
        defaultEndWidth,
        vertexWidths,
      });
    }

    return result;
  }

  /**
   * dxf-parser 1.1.x temel TEXT/MTEXT alanlarını okur; fakat TEXT eğiklik,
   * üretim bayrakları ve stil adı ile MTEXT satır aralığı/arka plan alanlarını
   * dışarı aktarmıyor. Bu ek verileri ham DXF çiftlerinden tamamlıyoruz.
   */
  private attachRawTextMetadata(source: string, drawing: IDxf): void {
    const rawTexts = this.extractRawTextMetadata(source);

    if (rawTexts.length === 0) {
      return;
    }

    const blockEntities = Object.values(drawing.blocks ?? {}).flatMap(
      (block) => block.entities ?? [],
    );

    const parsedTexts = [...blockEntities, ...drawing.entities].filter(
      (entity): entity is TextEntityWithRawMetadata =>
        entity.type === "TEXT" || entity.type === "MTEXT",
    );

    const usedRawIndexes = new Set<number>();

    for (const entity of parsedTexts) {
      const handle = this.normalizeHandle(entity.handle);

      let rawIndex = handle
        ? rawTexts.findIndex(
            (rawText, index) =>
              !usedRawIndexes.has(index) &&
              rawText.entityType === entity.type &&
              this.normalizeHandle(rawText.handle) === handle,
          )
        : -1;

      if (rawIndex < 0) {
        const layerName = (entity.layer || "0").trim().toUpperCase();

        rawIndex = rawTexts.findIndex(
          (rawText, index) =>
            !usedRawIndexes.has(index) &&
            rawText.entityType === entity.type &&
            rawText.layerName.trim().toUpperCase() === layerName,
        );
      }

      if (rawIndex < 0) {
        continue;
      }

      usedRawIndexes.add(rawIndex);
      entity.__rawTextMetadata = rawTexts[rawIndex];
    }
  }

  private extractRawTextMetadata(source: string): RawTextMetadata[] {
    const pairs = this.createRawDxfPairs(source);
    const result: RawTextMetadata[] = [];
    let pairIndex = 0;

    while (pairIndex < pairs.length) {
      const marker = pairs[pairIndex];
      const entityType = marker.value.toUpperCase();

      if (
        marker.code !== 0 ||
        (entityType !== "TEXT" && entityType !== "MTEXT")
      ) {
        pairIndex += 1;
        continue;
      }

      pairIndex += 1;

      const entityPairs: RawDxfPair[] = [];

      while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
        entityPairs.push(pairs[pairIndex]);
        pairIndex += 1;
      }

      let handle: string | null = null;
      let layerName = "0";
      let text = "";
      let styleName = "STANDARD";
      let widthFactor: number | undefined;
      let obliqueAngle: number | undefined;
      let generationFlags = 0;
      let horizontalJustification = 0;
      let verticalJustification = 0;
      let attachmentPoint = 1;
      let drawingDirection = 1;
      let referenceWidth: number | undefined;
      let lineSpacingFactor: number | undefined;
      let lineSpacingStyle = 1;
      let backgroundMode = 0;
      let backgroundScale: number | undefined;
      let backgroundColorIndex: number | null = null;
      let backgroundTrueColor: number | null = null;
      let rotationValue: number | undefined;
      let directionX: number | undefined;
      let directionY: number | undefined;
      let positionX: number | undefined;
      let positionY: number | undefined;
      let lastOrientationSource: RawTextMetadata["lastOrientationSource"] =
        null;

      for (const pair of entityPairs) {
        switch (pair.code) {
          case 1:
          case 3:
            text += pair.value;
            break;

          case 5:
            handle = pair.value;
            break;

          case 7:
            styleName = pair.value || "STANDARD";
            break;

          case 8:
            layerName = pair.value || "0";
            break;

          case 10:
            positionX = this.parseFiniteNumber(pair.value);
            break;

          case 20:
            positionY = this.parseFiniteNumber(pair.value);
            break;

          case 11:
            if (entityType === "MTEXT") {
              directionX = this.parseFiniteNumber(pair.value);
              lastOrientationSource = "direction";
            }
            break;

          case 21:
            if (entityType === "MTEXT") {
              directionY = this.parseFiniteNumber(pair.value);
            }
            break;

          case 41:
            if (entityType === "TEXT") {
              widthFactor = this.parseFiniteNumber(pair.value);
            } else {
              referenceWidth = this.parseFiniteNumber(pair.value);
            }
            break;

          case 44:
            lineSpacingFactor = this.parseFiniteNumber(pair.value);
            break;

          case 45:
            backgroundScale = this.parseFiniteNumber(pair.value);
            break;

          case 50:
            rotationValue = this.parseFiniteNumber(pair.value);
            lastOrientationSource = "rotation";
            break;

          case 51:
            obliqueAngle = this.parseFiniteNumber(pair.value);
            break;

          case 63:
            backgroundColorIndex = this.parseFiniteNumber(pair.value) ?? null;
            break;

          case 71:
            if (entityType === "TEXT") {
              generationFlags = this.parseFiniteNumber(pair.value) ?? 0;
            } else {
              attachmentPoint = this.parseFiniteNumber(pair.value) ?? 1;
            }
            break;

          case 72:
            if (entityType === "TEXT") {
              horizontalJustification = this.parseFiniteNumber(pair.value) ?? 0;
            } else {
              drawingDirection = this.parseFiniteNumber(pair.value) ?? 1;
            }
            break;

          case 73:
            if (entityType === "TEXT") {
              verticalJustification = this.parseFiniteNumber(pair.value) ?? 0;
            } else {
              lineSpacingStyle = this.parseFiniteNumber(pair.value) ?? 1;
            }
            break;

          case 90:
            backgroundMode = this.parseFiniteNumber(pair.value) ?? 0;
            break;

          case 420:
            backgroundTrueColor = this.parseFiniteNumber(pair.value) ?? null;
            break;
        }
      }

      result.push({
        entityType,
        handle,
        layerName,
        text,
        styleName,
        widthFactor,
        obliqueAngle,
        generationFlags,
        horizontalJustification,
        verticalJustification,
        attachmentPoint,
        drawingDirection,
        referenceWidth,
        lineSpacingFactor,
        lineSpacingStyle,
        backgroundMode,
        backgroundScale,
        backgroundColorIndex,
        backgroundTrueColor,
        rotationValue,
        directionVector: this.createRawPoint(directionX, directionY),
        lastOrientationSource,
        position: this.createRawPoint(positionX, positionY),
      });
    }

    return result;
  }

  /**
   * dxf-parser 1.1.x ATTDEF kayıtlarını okur ancak INSERT sonrasındaki ATTRIB
   * kayıtlarını modeline eklemez. Bu nedenle ATTRIB kayıtlarını ham DXF
   * çiftlerinden okuyup ait oldukları INSERT nesnesine bağlıyoruz.
   */
  private attachRawInsertAttributes(source: string, drawing: IDxf): void {
    this.rawInsertAttributesByHandle.clear();
    this.rawInsertAttributesBySignature.clear();
    this.rawAttributeDefinitionsByBlockName.clear();

    const rawInserts = this.extractRawInsertAttributes(source);

    for (const rawInsert of rawInserts) {
      const normalizedHandle = this.normalizeHandle(rawInsert.handle);

      if (normalizedHandle) {
        this.rawInsertAttributesByHandle.set(
          normalizedHandle,
          rawInsert.attributes,
        );
      }

      const signature = this.createInsertSignature(
        rawInsert.blockName,
        rawInsert.position,
      );

      if (signature) {
        this.rawInsertAttributesBySignature.set(
          signature,
          rawInsert.attributes,
        );
      }
    }

    for (const [blockName, definitions] of this.extractRawAttributeDefinitions(
      source,
    )) {
      this.rawAttributeDefinitionsByBlockName.set(blockName, definitions);
    }

    if (rawInserts.length === 0) {
      return;
    }

    const blockInserts = Object.values(drawing.blocks ?? {}).flatMap(
      (block) => block.entities ?? [],
    );

    const parsedInserts = [...blockInserts, ...drawing.entities].filter(
      (entity): entity is InsertEntityWithAttributes =>
        entity.type === "INSERT",
    );

    const usedRawInsertIndexes = new Set<number>();

    for (const insert of parsedInserts) {
      const insertHandle = this.normalizeHandle(insert.handle);

      let rawInsertIndex = insertHandle
        ? rawInserts.findIndex(
            (rawInsert, index) =>
              !usedRawInsertIndexes.has(index) &&
              this.normalizeHandle(rawInsert.handle) === insertHandle,
          )
        : -1;

      if (rawInsertIndex < 0) {
        const normalizedBlockName = this.normalizeAttributeTag(insert.name);

        rawInsertIndex = rawInserts.findIndex((rawInsert, index) => {
          if (
            usedRawInsertIndexes.has(index) ||
            this.normalizeAttributeTag(rawInsert.blockName) !==
              normalizedBlockName
          ) {
            return false;
          }

          if (!rawInsert.position || !insert.position) {
            return true;
          }

          return this.areSamePoints(rawInsert.position, insert.position);
        });
      }

      if (rawInsertIndex < 0) {
        continue;
      }

      const rawInsert = rawInserts[rawInsertIndex];

      usedRawInsertIndexes.add(rawInsertIndex);
      insert.__rawAttributes = rawInsert.attributes;
    }
  }

  private extractRawInsertAttributes(source: string): RawInsertAttributes[] {
    const pairs = this.createRawDxfPairs(source);
    const result: RawInsertAttributes[] = [];

    let pairIndex = 0;

    while (pairIndex < pairs.length) {
      const marker = pairs[pairIndex];

      if (marker.code !== 0 || marker.value.toUpperCase() !== "INSERT") {
        pairIndex += 1;
        continue;
      }

      pairIndex += 1;

      let handle: string | null = null;
      let blockName = "";
      let positionX: number | undefined;
      let positionY: number | undefined;

      while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
        const pair = pairs[pairIndex];

        if (pair.code === 5) {
          handle = pair.value;
        } else if (pair.code === 2) {
          blockName = pair.value;
        } else if (pair.code === 10) {
          positionX = this.parseFiniteNumber(pair.value);
        } else if (pair.code === 20) {
          positionY = this.parseFiniteNumber(pair.value);
        }

        pairIndex += 1;
      }

      const attributes: RawAttribute[] = [];

      while (
        pairIndex < pairs.length &&
        pairs[pairIndex].code === 0 &&
        pairs[pairIndex].value.toUpperCase() === "ATTRIB"
      ) {
        pairIndex += 1;

        const attributePairs: RawDxfPair[] = [];

        while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
          attributePairs.push(pairs[pairIndex]);
          pairIndex += 1;
        }

        attributes.push(this.parseRawAttribute(attributePairs));
      }

      if (
        pairIndex < pairs.length &&
        pairs[pairIndex].code === 0 &&
        pairs[pairIndex].value.toUpperCase() === "SEQEND"
      ) {
        pairIndex += 1;

        while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
          pairIndex += 1;
        }
      }

      if (attributes.length > 0) {
        result.push({
          handle,
          blockName,
          position: this.createRawPoint(positionX, positionY),
          attributes,
        });
      }
    }

    return result;
  }

  /**
   * Bazı dxf-parser sürümleri ATTDEF kayıtlarını blok listesinden düşürebiliyor.
   * Varsayılan antet metinlerini ham BLOCKS bölümünden de okuyarak bu davranışa
   * karşı aynı sonucu üretiyoruz.
   */
  private extractRawAttributeDefinitions(
    source: string,
  ): Map<string, RawAttribute[]> {
    const pairs = this.createRawDxfPairs(source);
    const result = new Map<string, RawAttribute[]>();

    let pairIndex = 0;

    while (pairIndex < pairs.length) {
      const marker = pairs[pairIndex];

      if (marker.code !== 0 || marker.value.toUpperCase() !== "BLOCK") {
        pairIndex += 1;
        continue;
      }

      pairIndex += 1;

      let blockName = "";

      while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
        if (pairs[pairIndex].code === 2) {
          blockName = pairs[pairIndex].value;
        }

        pairIndex += 1;
      }

      const definitions: RawAttribute[] = [];

      while (pairIndex < pairs.length) {
        const entityMarker = pairs[pairIndex];

        if (entityMarker.code !== 0) {
          pairIndex += 1;
          continue;
        }

        const entityType = entityMarker.value.toUpperCase();

        if (entityType === "ENDBLK") {
          pairIndex += 1;

          while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
            pairIndex += 1;
          }

          break;
        }

        pairIndex += 1;

        const entityPairs: RawDxfPair[] = [];

        while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
          entityPairs.push(pairs[pairIndex]);
          pairIndex += 1;
        }

        if (entityType === "ATTDEF") {
          definitions.push(this.parseRawAttribute(entityPairs));
        }
      }

      const normalizedBlockName = this.normalizeAttributeTag(blockName);

      if (normalizedBlockName && definitions.length > 0) {
        result.set(normalizedBlockName, definitions);
      }
    }

    return result;
  }

  private parseRawAttribute(pairs: RawDxfPair[]): RawAttribute {
    let handle: string | null = null;
    let layerName = "0";
    let tag = "";
    let text = "";
    let startX: number | undefined;
    let startY: number | undefined;
    let alignmentX: number | undefined;
    let alignmentY: number | undefined;
    let textHeight: number | undefined;
    let rotation: number | undefined;
    let widthFactor: number | undefined;
    let obliqueAngle: number | undefined;
    let styleName = "STANDARD";
    let generationFlags = 0;
    let horizontalJustification = 0;
    let verticalJustification = 0;
    let flags = 0;
    let colorIndex: number | null = null;
    let trueColor: number | null = null;
    let lineType: string | undefined;
    let lineTypeScale: number | undefined;
    let lineweight: number | undefined;

    for (const pair of pairs) {
      switch (pair.code) {
        case 1:
          text = pair.value;
          break;

        case 2:
          tag = pair.value;
          break;

        case 5:
          handle = pair.value;
          break;

        case 6:
          lineType = pair.value;
          break;

        case 7:
          styleName = pair.value || "STANDARD";
          break;

        case 8:
          layerName = pair.value || "0";
          break;

        case 10:
          startX = this.parseFiniteNumber(pair.value);
          break;

        case 20:
          startY = this.parseFiniteNumber(pair.value);
          break;

        case 11:
          alignmentX = this.parseFiniteNumber(pair.value);
          break;

        case 21:
          alignmentY = this.parseFiniteNumber(pair.value);
          break;

        case 40:
          textHeight = this.parseFiniteNumber(pair.value);
          break;

        case 41:
          widthFactor = this.parseFiniteNumber(pair.value);
          break;

        case 48:
          lineTypeScale = this.parseFiniteNumber(pair.value);
          break;

        case 50:
          rotation = this.parseFiniteNumber(pair.value);
          break;

        case 51:
          obliqueAngle = this.parseFiniteNumber(pair.value);
          break;

        case 62:
          colorIndex = this.parseFiniteNumber(pair.value) ?? null;
          break;

        case 70:
          flags = this.parseFiniteNumber(pair.value) ?? 0;
          break;

        case 71:
          generationFlags = this.parseFiniteNumber(pair.value) ?? 0;
          break;

        case 72:
          horizontalJustification = this.parseFiniteNumber(pair.value) ?? 0;
          break;

        case 74:
          verticalJustification = this.parseFiniteNumber(pair.value) ?? 0;
          break;

        case 370:
          lineweight = this.parseFiniteNumber(pair.value);
          break;

        case 420:
          trueColor = this.parseFiniteNumber(pair.value) ?? null;
          break;
      }
    }

    return {
      handle,
      layerName,
      tag,
      text,
      startPoint: this.createRawPoint(startX, startY),
      alignmentPoint: this.createRawPoint(alignmentX, alignmentY),
      textHeight,
      rotation,
      widthFactor,
      obliqueAngle,
      styleName,
      generationFlags,
      horizontalJustification,
      verticalJustification,
      invisible: (flags & 1) !== 0,
      constant: (flags & 2) !== 0,
      colorIndex,
      trueColor,
      lineType,
      lineTypeScale,
      lineweight,
    };
  }

  private createRawDxfPairs(source: string): RawDxfPair[] {
    const lines = source.replace(/\r/g, "").split("\n");
    const pairs: RawDxfPair[] = [];

    for (let lineIndex = 0; lineIndex + 1 < lines.length; lineIndex += 2) {
      const code = Number(lines[lineIndex].trim());

      if (!Number.isFinite(code)) {
        continue;
      }

      pairs.push({
        code,
        value: lines[lineIndex + 1].trim(),
      });
    }

    return pairs;
  }

  private createRawPoint(
    x: number | undefined,
    y: number | undefined,
  ): CadPoint | null {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }

    return {
      x: Number(x),
      y: Number(y),
    };
  }

  private parseFiniteNumber(value: string): number | undefined {
    const result = Number(value);

    return Number.isFinite(result) ? result : undefined;
  }

  /**
   * dxf-parser 1.1.x HATCH nesnesini desteklemediği için ham DXF kayıtlarını
   * okuyup normal entity listesine ekliyoruz. Böylece HATCH hem model alanında
   * hem de INSERT bloklarının içinde aynı dönüşüm hattından geçebiliyor.
   */
  private attachRawHatches(source: string, drawing: IDxf): void {
    const locatedHatches = this.extractRawHatches(source);

    for (const locatedHatch of locatedHatches) {
      let targetEntities: IEntity[] | null = null;

      if (locatedHatch.blockName) {
        const blockReference = this.findBlock(drawing, locatedHatch.blockName);

        if (blockReference) {
          blockReference.block.entities ??= [];
          targetEntities = blockReference.block.entities;
        }
      } else {
        targetEntities = drawing.entities;
      }

      if (!targetEntities) {
        continue;
      }

      const hatchHandle = this.normalizeHandle(locatedHatch.entity.handle);

      const alreadyExists = targetEntities.some(
        (entity) =>
          entity.type === "HATCH" &&
          this.normalizeHandle(entity.handle) === hatchHandle,
      );

      if (!alreadyExists) {
        targetEntities.push(locatedHatch.entity);
      }
    }
  }

  private extractRawHatches(source: string): LocatedRawHatch[] {
    const pairs = this.createRawDxfPairs(source);
    const result: LocatedRawHatch[] = [];

    let currentSection = "";
    let currentBlockName: string | null = null;
    let pairIndex = 0;
    let fallbackHandle = 1;

    while (pairIndex < pairs.length) {
      const pair = pairs[pairIndex];

      if (pair.code !== 0) {
        pairIndex += 1;
        continue;
      }

      const marker = pair.value.toUpperCase();

      if (marker === "SECTION") {
        const sectionPair = pairs[pairIndex + 1];

        currentSection =
          sectionPair?.code === 2 ? sectionPair.value.toUpperCase() : "";

        currentBlockName = null;
        pairIndex += sectionPair?.code === 2 ? 2 : 1;
        continue;
      }

      if (marker === "ENDSEC") {
        currentSection = "";
        currentBlockName = null;
        pairIndex += 1;
        continue;
      }

      if (marker === "BLOCK" && currentSection === "BLOCKS") {
        pairIndex += 1;
        currentBlockName = null;

        while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
          if (pairs[pairIndex].code === 2) {
            currentBlockName = pairs[pairIndex].value;
          }

          pairIndex += 1;
        }

        continue;
      }

      if (marker === "ENDBLK") {
        currentBlockName = null;
        pairIndex += 1;
        continue;
      }

      if (marker !== "HATCH") {
        pairIndex += 1;
        continue;
      }

      pairIndex += 1;

      const entityPairs: RawDxfPair[] = [];

      while (pairIndex < pairs.length && pairs[pairIndex].code !== 0) {
        entityPairs.push(pairs[pairIndex]);
        pairIndex += 1;
      }

      const entity = this.parseRawHatchEntity(entityPairs, fallbackHandle);

      fallbackHandle += 1;

      if (entity) {
        result.push({
          blockName: currentSection === "BLOCKS" ? currentBlockName : null,
          entity,
        });
      }
    }

    return result;
  }

  private parseRawHatchEntity(
    pairs: RawDxfPair[],
    fallbackHandle: number,
  ): RawHatchEntity | null {
    const boundaryCountIndex = pairs.findIndex((pair) => pair.code === 91);

    if (boundaryCountIndex < 0) {
      return null;
    }

    const headerPairs = pairs.slice(0, boundaryCountIndex);
    const boundaryCount = Math.max(
      0,
      Math.trunc(
        this.firstPairNumber(pairs.slice(boundaryCountIndex), 91) ?? 0,
      ),
    );

    const loops: CadHatchLoop[] = [];
    let pairIndex = boundaryCountIndex + 1;

    for (let loopIndex = 0; loopIndex < boundaryCount; loopIndex += 1) {
      pairIndex = this.findNextPairIndex(pairs, pairIndex, 92);

      if (pairIndex < 0) {
        break;
      }

      const pathFlags = Math.trunc(Number(pairs[pairIndex].value) || 0);

      const parsedLoop =
        (pathFlags & 2) !== 0
          ? this.parseHatchPolylineLoop(pairs, pairIndex + 1, pathFlags)
          : this.parseHatchEdgeLoop(pairs, pairIndex + 1, pathFlags);

      if (parsedLoop.loop) {
        loops.push(parsedLoop.loop);
      }

      pairIndex = parsedLoop.nextIndex;
    }

    const handle =
      this.firstPairValue(headerPairs, 5) || `RAW-HATCH-${fallbackHandle}`;
    const layerName = this.firstPairValue(headerPairs, 8) || "0";
    const colorIndex = this.firstPairNumber(headerPairs, 62);
    const trueColor = this.firstPairNumber(headerPairs, 420);
    const visibilityFlag = this.firstPairNumber(headerPairs, 60) ?? 0;
    const lineType = this.firstPairValue(headerPairs, 6) || "BYLAYER";
    const lineTypeScale = this.firstPairNumber(headerPairs, 48) ?? 1;
    const lineweight = this.firstPairNumber(headerPairs, 370) ?? -2;
    const hatchStyle = Math.trunc(this.firstPairNumber(pairs, 75) ?? 0);

    const data: RawHatchData = {
      patternName: this.firstPairValue(headerPairs, 2) || "SOLID",
      solidFill: (this.firstPairNumber(headerPairs, 70) ?? 0) === 1,
      associative: (this.firstPairNumber(headerPairs, 71) ?? 0) === 1,
      style: hatchStyle === 1 || hatchStyle === 2 ? hatchStyle : 0,
      patternAngle: this.firstPairNumber(pairs, 52) ?? 0,
      patternScale: this.positiveNumber(this.firstPairNumber(pairs, 41), 1),
      loops,
    };

    return {
      type: "HATCH",
      handle: handle as unknown as number,
      layer: layerName,
      visible: visibilityFlag !== 1,
      colorIndex: colorIndex ?? 256,
      color: trueColor as number,
      lineType,
      lineTypeScale,
      lineweight,
      __hatchData: data,
    } as unknown as RawHatchEntity;
  }

  private parseHatchPolylineLoop(
    pairs: RawDxfPair[],
    startIndex: number,
    pathFlags: number,
  ): HatchLoopParseResult {
    let pairIndex = startIndex;
    let hasBulge = false;
    let closed = true;

    while (pairIndex < pairs.length && pairs[pairIndex].code !== 93) {
      if (pairs[pairIndex].code === 72) {
        hasBulge = Number(pairs[pairIndex].value) === 1;
      } else if (pairs[pairIndex].code === 73) {
        closed = Number(pairs[pairIndex].value) === 1;
      } else if (pairs[pairIndex].code === 92) {
        return {
          loop: null,
          nextIndex: pairIndex,
        };
      }

      pairIndex += 1;
    }

    if (pairIndex >= pairs.length || pairs[pairIndex].code !== 93) {
      return {
        loop: null,
        nextIndex: pairs.length,
      };
    }

    const vertexCount = Math.max(
      0,
      Math.trunc(Number(pairs[pairIndex].value) || 0),
    );
    pairIndex += 1;

    const vertices: HatchPolylineVertex[] = [];

    for (let vertexIndex = 0; vertexIndex < vertexCount; vertexIndex += 1) {
      pairIndex = this.findNextPairIndex(pairs, pairIndex, 10);

      if (pairIndex < 0) {
        break;
      }

      const x = Number(pairs[pairIndex].value);
      pairIndex += 1;

      let y: number | undefined;
      let bulge = 0;

      while (pairIndex < pairs.length) {
        const pair = pairs[pairIndex];

        if (pair.code === 10 || pair.code === 92 || pair.code === 97) {
          break;
        }

        if (pair.code === 20 && y === undefined) {
          y = Number(pair.value);
        } else if (pair.code === 42 && hasBulge) {
          bulge = Number(pair.value) || 0;
        }

        pairIndex += 1;
      }

      if (Number.isFinite(x) && Number.isFinite(y)) {
        vertices.push({
          x,
          y: Number(y),
          bulge,
        });
      }
    }

    const points = this.createBulgedPolylinePoints(vertices, closed);
    const nextLoopIndex = this.findNextPairIndex(pairs, pairIndex, 92);

    return {
      loop:
        points.length >= 3
          ? {
              points,
              external: (pathFlags & 1) !== 0,
              outermost: (pathFlags & 16) !== 0,
            }
          : null,
      nextIndex: nextLoopIndex >= 0 ? nextLoopIndex : pairs.length,
    };
  }

  private parseHatchEdgeLoop(
    pairs: RawDxfPair[],
    startIndex: number,
    pathFlags: number,
  ): HatchLoopParseResult {
    const edgeCountIndex = this.findNextPairIndex(pairs, startIndex, 93);

    if (edgeCountIndex < 0) {
      return {
        loop: null,
        nextIndex: pairs.length,
      };
    }

    const edgeCount = Math.max(
      0,
      Math.trunc(Number(pairs[edgeCountIndex].value) || 0),
    );

    const points: CadPoint[] = [];
    let pairIndex = edgeCountIndex + 1;

    for (let edgeIndex = 0; edgeIndex < edgeCount; edgeIndex += 1) {
      const edgeTypeIndex = this.findNextPairIndex(pairs, pairIndex, 72);

      if (edgeTypeIndex < 0) {
        break;
      }

      const edgeType = Math.trunc(Number(pairs[edgeTypeIndex].value) || 0);
      const edgeDataStart = edgeTypeIndex + 1;

      let edgeDataEnd: number;

      if (edgeIndex < edgeCount - 1) {
        const nextEdgeIndex = this.findNextPairIndex(pairs, edgeDataStart, 72);
        edgeDataEnd = nextEdgeIndex >= 0 ? nextEdgeIndex : pairs.length;
      } else {
        const nextLoopIndex = this.findNextPairIndex(pairs, edgeDataStart, 92);
        edgeDataEnd = nextLoopIndex >= 0 ? nextLoopIndex : pairs.length;
      }

      const edgePoints = this.parseHatchEdge(
        edgeType,
        pairs.slice(edgeDataStart, edgeDataEnd),
      );

      this.appendConnectedPoints(points, edgePoints);
      pairIndex = edgeDataEnd;
    }

    if (
      points.length > 2 &&
      this.areSamePoints(points[0], points[points.length - 1])
    ) {
      points.pop();
    }

    const nextLoopIndex = this.findNextPairIndex(pairs, pairIndex, 92);

    return {
      loop:
        points.length >= 3
          ? {
              points,
              external: (pathFlags & 1) !== 0,
              outermost: (pathFlags & 16) !== 0,
            }
          : null,
      nextIndex: nextLoopIndex >= 0 ? nextLoopIndex : pairs.length,
    };
  }

  private parseHatchEdge(edgeType: number, pairs: RawDxfPair[]): CadPoint[] {
    switch (edgeType) {
      case 1: {
        const startX = this.firstPairNumber(pairs, 10);
        const startY = this.firstPairNumber(pairs, 20);
        const endX = this.firstPairNumber(pairs, 11);
        const endY = this.firstPairNumber(pairs, 21);

        if (
          !Number.isFinite(startX) ||
          !Number.isFinite(startY) ||
          !Number.isFinite(endX) ||
          !Number.isFinite(endY)
        ) {
          return [];
        }

        return [
          { x: Number(startX), y: Number(startY) },
          { x: Number(endX), y: Number(endY) },
        ];
      }

      case 2: {
        const centerX = this.firstPairNumber(pairs, 10);
        const centerY = this.firstPairNumber(pairs, 20);
        const radius = this.firstPairNumber(pairs, 40);
        const startAngle = this.firstPairNumber(pairs, 50);
        const endAngle = this.firstPairNumber(pairs, 51);

        if (
          !Number.isFinite(centerX) ||
          !Number.isFinite(centerY) ||
          !Number.isFinite(radius) ||
          Number(radius) <= 0 ||
          !Number.isFinite(startAngle) ||
          !Number.isFinite(endAngle)
        ) {
          return [];
        }

        return this.sampleHatchArcEdge(
          { x: Number(centerX), y: Number(centerY) },
          Number(radius),
          Number(startAngle),
          Number(endAngle),
          (this.firstPairNumber(pairs, 73) ?? 0) === 1,
        );
      }

      case 3: {
        const centerX = this.firstPairNumber(pairs, 10);
        const centerY = this.firstPairNumber(pairs, 20);
        const majorAxisX = this.firstPairNumber(pairs, 11);
        const majorAxisY = this.firstPairNumber(pairs, 21);
        const axisRatio = this.firstPairNumber(pairs, 40);
        const startAngle = this.firstPairNumber(pairs, 50);
        const endAngle = this.firstPairNumber(pairs, 51);

        if (
          !Number.isFinite(centerX) ||
          !Number.isFinite(centerY) ||
          !Number.isFinite(majorAxisX) ||
          !Number.isFinite(majorAxisY) ||
          !Number.isFinite(axisRatio) ||
          Number(axisRatio) <= 0 ||
          !Number.isFinite(startAngle) ||
          !Number.isFinite(endAngle)
        ) {
          return [];
        }

        return this.sampleHatchEllipseEdge(
          { x: Number(centerX), y: Number(centerY) },
          { x: Number(majorAxisX), y: Number(majorAxisY) },
          Number(axisRatio),
          Number(startAngle),
          Number(endAngle),
          (this.firstPairNumber(pairs, 73) ?? 0) === 1,
        );
      }

      case 4: {
        const degree = Math.max(
          1,
          Math.trunc(this.firstPairNumber(pairs, 94) ?? 3),
        );

        const controlPointCount = Math.max(
          0,
          Math.trunc(this.firstPairNumber(pairs, 96) ?? 0),
        );

        const controlPoints = this.collectPairedPoints(
          pairs,
          10,
          20,
          controlPointCount,
        );

        if (controlPoints.length < 2) {
          return [];
        }

        const limitedDegree = Math.min(degree, controlPoints.length - 1);
        const sourceKnots = pairs
          .filter((pair) => pair.code === 40)
          .map((pair) => Number(pair.value))
          .filter((value) => Number.isFinite(value));

        const knots = this.prepareSplineKnots(
          sourceKnots,
          controlPoints.length,
          limitedDegree,
        );

        return this.sampleSpline(
          controlPoints,
          limitedDegree,
          knots,
          (this.firstPairNumber(pairs, 74) ?? 0) === 1,
        );
      }

      default:
        return [];
    }
  }

  private createBulgedPolylinePoints(
    vertices: HatchPolylineVertex[],
    closed: boolean,
  ): CadPoint[] {
    if (vertices.length < 2) {
      return vertices.map(({ x, y }) => ({ x, y }));
    }

    const result: CadPoint[] = [];
    const segmentCount = closed ? vertices.length : vertices.length - 1;

    for (let index = 0; index < segmentCount; index += 1) {
      const start = vertices[index];
      const end = vertices[(index + 1) % vertices.length];
      const segmentPoints = this.sampleBulgeSegment(start, end, start.bulge);

      this.appendConnectedPoints(result, segmentPoints);
    }

    if (
      result.length > 2 &&
      this.areSamePoints(result[0], result[result.length - 1])
    ) {
      result.pop();
    }

    return result;
  }

  private createPolylineGeometry(
    vertices: DxfPolylineVertexWithBulge[],
    closed: boolean,
    polyline: DxfPolylineWithOcs,
  ): PolylineGeometry {
    if (vertices.length < 2) {
      return {
        points: vertices.map(({ x, y }) => ({ x, y })),
        widthSegments: [],
        widthPolygons: [],
      };
    }

    const points: CadPoint[] = [];
    const widthSegments: CadPolylineWidthSegment[] = [];
    const segmentCount = closed ? vertices.length : vertices.length - 1;
    const hasVariableWidth = vertices.some(
      (vertex) =>
        Number.isFinite(vertex.startWidth) || Number.isFinite(vertex.endWidth),
    );

    const constantWidth =
      polyline.type === "LWPOLYLINE" &&
      !hasVariableWidth &&
      Number.isFinite(polyline.width)
        ? this.nonNegativeNumber(polyline.width)
        : null;

    for (let vertexIndex = 0; vertexIndex < segmentCount; vertexIndex += 1) {
      const startVertex = vertices[vertexIndex];
      const endVertex = vertices[(vertexIndex + 1) % vertices.length];
      const bulge = polyline.is3dPolyline
        ? 0
        : Number.isFinite(startVertex.bulge)
          ? Number(startVertex.bulge)
          : 0;

      const segmentPoints = this.sampleBulgeSegment(
        startVertex,
        endVertex,
        bulge,
      );

      this.appendConnectedPoints(points, segmentPoints);

      const startWidth =
        constantWidth ??
        this.resolveVertexWidth(
          startVertex.startWidth,
          polyline.defaultStartWidth,
        );

      const endWidth =
        constantWidth ??
        this.resolveVertexWidth(startVertex.endWidth, polyline.defaultEndWidth);

      const sampledSegmentCount = segmentPoints.length - 1;

      for (
        let sampleIndex = 0;
        sampleIndex < sampledSegmentCount;
        sampleIndex += 1
      ) {
        const startRatio = sampleIndex / sampledSegmentCount;
        const endRatio = (sampleIndex + 1) / sampledSegmentCount;

        widthSegments.push({
          start: segmentPoints[sampleIndex],
          end: segmentPoints[sampleIndex + 1],
          startWidth: this.interpolateNumber(startWidth, endWidth, startRatio),
          endWidth: this.interpolateNumber(startWidth, endWidth, endRatio),
        });
      }
    }

    if (
      points.length > 2 &&
      this.areSamePoints(points[0], points[points.length - 1])
    ) {
      points.pop();
    }

    const hasWidth = widthSegments.some(
      (segment) =>
        segment.startWidth > WIDTH_EPSILON || segment.endWidth > WIDTH_EPSILON,
    );

    if (!hasWidth) {
      return {
        points,
        widthSegments: [],
        widthPolygons: [],
      };
    }

    return {
      points,
      widthSegments,
      widthPolygons: this.createPolylineWidthPolygons(widthSegments, closed),
    };
  }

  private createPolylineWidthPolygons(
    segments: CadPolylineWidthSegment[],
    closed: boolean,
  ): CadPoint[][] {
    const polygons: CadPoint[][] = [];

    for (const segment of segments) {
      const polygon = this.createWidthSegmentPolygon(segment);

      if (polygon) {
        polygons.push(polygon);
      }
    }

    for (let index = 1; index < segments.length; index += 1) {
      const previous = segments[index - 1];
      const current = segments[index];

      if (!this.areSamePoints(previous.end, current.start)) {
        continue;
      }

      const radius = Math.max(previous.endWidth, current.startWidth) / 2;

      if (radius > WIDTH_EPSILON) {
        polygons.push(this.createWidthJoinPolygon(current.start, radius));
      }
    }

    if (closed && segments.length > 1) {
      const last = segments[segments.length - 1];
      const first = segments[0];

      if (this.areSamePoints(last.end, first.start)) {
        const radius = Math.max(last.endWidth, first.startWidth) / 2;

        if (radius > WIDTH_EPSILON) {
          polygons.push(this.createWidthJoinPolygon(first.start, radius));
        }
      }
    }

    return polygons;
  }

  private createWidthSegmentPolygon(
    segment: CadPolylineWidthSegment,
  ): CadPoint[] | null {
    const deltaX = segment.end.x - segment.start.x;
    const deltaY = segment.end.y - segment.start.y;
    const length = Math.hypot(deltaX, deltaY);

    if (length < VECTOR_EPSILON) {
      return null;
    }

    const normalX = -deltaY / length;
    const normalY = deltaX / length;
    const startRadius = Math.max(segment.startWidth, 0) / 2;
    const endRadius = Math.max(segment.endWidth, 0) / 2;

    if (startRadius <= WIDTH_EPSILON && endRadius <= WIDTH_EPSILON) {
      return null;
    }

    return [
      {
        x: segment.start.x + normalX * startRadius,
        y: segment.start.y + normalY * startRadius,
      },
      {
        x: segment.end.x + normalX * endRadius,
        y: segment.end.y + normalY * endRadius,
      },
      {
        x: segment.end.x - normalX * endRadius,
        y: segment.end.y - normalY * endRadius,
      },
      {
        x: segment.start.x - normalX * startRadius,
        y: segment.start.y - normalY * startRadius,
      },
    ];
  }

  private createWidthJoinPolygon(center: CadPoint, radius: number): CadPoint[] {
    return Array.from({ length: WIDTH_JOIN_SEGMENT_COUNT }, (_, index) => {
      const angle = (index / WIDTH_JOIN_SEGMENT_COUNT) * Math.PI * 2;

      return {
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius,
      };
    });
  }

  private resolveVertexWidth(
    vertexWidth: number | undefined,
    defaultWidth: number | undefined,
  ): number {
    if (Number.isFinite(vertexWidth)) {
      return this.nonNegativeNumber(vertexWidth);
    }

    return this.nonNegativeNumber(defaultWidth);
  }

  private nonNegativeNumber(value: number | undefined): number {
    return Number.isFinite(value) ? Math.max(Number(value), 0) : 0;
  }

  private interpolateNumber(start: number, end: number, ratio: number): number {
    return start + (end - start) * ratio;
  }

  private sampleBulgeSegment(
    start: CadPoint,
    end: CadPoint,
    bulge: number,
  ): CadPoint[] {
    const startPoint = { x: start.x, y: start.y };
    const endPoint = { x: end.x, y: end.y };

    if (!Number.isFinite(bulge) || Math.abs(bulge) < 0.000000001) {
      return [startPoint, endPoint];
    }

    const chordX = end.x - start.x;
    const chordY = end.y - start.y;
    const chordLength = Math.hypot(chordX, chordY);

    if (chordLength < 0.000000001) {
      return [startPoint];
    }

    const centerOffset = (chordLength * (1 - bulge * bulge)) / (4 * bulge);
    const midpointX = (start.x + end.x) / 2;
    const midpointY = (start.y + end.y) / 2;
    const leftNormalX = -chordY / chordLength;
    const leftNormalY = chordX / chordLength;

    const center = {
      x: midpointX + leftNormalX * centerOffset,
      y: midpointY + leftNormalY * centerOffset,
    };

    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const sweep = 4 * Math.atan(bulge);
    const radius = Math.hypot(start.x - center.x, start.y - center.y);
    const segmentCount = Math.min(
      96,
      Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 18))),
    );

    const points: CadPoint[] = [];

    for (let index = 0; index <= segmentCount; index += 1) {
      const angle = startAngle + sweep * (index / segmentCount);

      points.push({
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius,
      });
    }

    points[0] = startPoint;
    points[points.length - 1] = endPoint;

    return points;
  }

  /**
   * DXF 2B polyline koordinatları çoğunlukla OCS (Object Coordinate System)
   * içinde tutulur. Önce bulge yaylarını OCS düzleminde örnekliyor, ardından
   * Autodesk'in arbitrary-axis algoritmasıyla WCS düzlemine taşıyoruz.
   */
  private transformPolylineGeometryFromOcs(
    geometry: PolylineGeometry,
    polyline: DxfPolylineWithOcs,
  ): PolylineGeometry {
    // 3B POLYLINE VERTEX koordinatları zaten WCS içindedir.
    if (polyline.type === "POLYLINE" && polyline.is3dPolyline) {
      return geometry;
    }

    const normal = this.resolvePolylineNormal(polyline);
    const elevation = this.resolvePolylineElevation(polyline);
    const basis = this.createOcsBasis(normal);

    const transformPoint = (point: CadPoint): CadPoint =>
      this.transformOcsPoint(
        {
          x: point.x,
          y: point.y,
          z: elevation,
        },
        basis,
      );

    return {
      points: geometry.points.map(transformPoint),
      widthSegments: geometry.widthSegments.map((segment) => ({
        ...segment,
        start: transformPoint(segment.start),
        end: transformPoint(segment.end),
      })),
      widthPolygons: geometry.widthPolygons.map((polygon) =>
        polygon.map(transformPoint),
      ),
    };
  }

  private resolvePolylineNormal(polyline: DxfPolylineWithOcs): CadVector3 {
    const vector = polyline.extrusionDirection;

    const x = Number.isFinite(vector?.x)
      ? Number(vector?.x)
      : Number.isFinite(polyline.extrusionDirectionX)
        ? Number(polyline.extrusionDirectionX)
        : 0;

    const y = Number.isFinite(vector?.y)
      ? Number(vector?.y)
      : Number.isFinite(polyline.extrusionDirectionY)
        ? Number(polyline.extrusionDirectionY)
        : 0;

    const z = Number.isFinite(vector?.z)
      ? Number(vector?.z)
      : Number.isFinite(polyline.extrusionDirectionZ)
        ? Number(polyline.extrusionDirectionZ)
        : 1;

    return this.normalizeVector({ x, y, z });
  }

  private resolvePolylineElevation(polyline: DxfPolylineWithOcs): number {
    const candidates =
      polyline.type === "LWPOLYLINE"
        ? [polyline.elevation, polyline.position?.z, polyline.vertices[0]?.z]
        : [polyline.position?.z, polyline.elevation, polyline.vertices[0]?.z];

    const elevation = candidates.find((value) => Number.isFinite(value));

    return elevation === undefined ? 0 : Number(elevation);
  }

  private createOcsBasis(normal: CadVector3): OcsBasis {
    const normalizedNormal = this.normalizeVector(normal);

    const xAxis =
      Math.abs(normalizedNormal.x) < OCS_AXIS_EPSILON &&
      Math.abs(normalizedNormal.y) < OCS_AXIS_EPSILON
        ? this.normalizeVector(
            this.crossProduct({ x: 0, y: 1, z: 0 }, normalizedNormal),
          )
        : this.normalizeVector(
            this.crossProduct({ x: 0, y: 0, z: 1 }, normalizedNormal),
          );

    const yAxis = this.normalizeVector(
      this.crossProduct(normalizedNormal, xAxis),
    );

    return {
      xAxis,
      yAxis,
      normal: normalizedNormal,
    };
  }

  private transformOcsPoint(point: CadVector3, basis: OcsBasis): CadPoint {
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

  private normalizeVector(vector: CadVector3): CadVector3 {
    const length = Math.hypot(vector.x, vector.y, vector.z);

    if (!Number.isFinite(length) || length < VECTOR_EPSILON) {
      return { x: 0, y: 0, z: 1 };
    }

    return {
      x: vector.x / length,
      y: vector.y / length,
      z: vector.z / length,
    };
  }

  private crossProduct(first: CadVector3, second: CadVector3): CadVector3 {
    return {
      x: first.y * second.z - first.z * second.y,
      y: first.z * second.x - first.x * second.z,
      z: first.x * second.y - first.y * second.x,
    };
  }

  private sampleHatchArcEdge(
    center: CadPoint,
    radius: number,
    startDegrees: number,
    endDegrees: number,
    counterClockwise: boolean,
  ): CadPoint[] {
    const startAngle = (startDegrees * Math.PI) / 180;
    let endAngle = (endDegrees * Math.PI) / 180;

    if (counterClockwise) {
      while (endAngle <= startAngle) {
        endAngle += Math.PI * 2;
      }
    } else {
      while (endAngle >= startAngle) {
        endAngle -= Math.PI * 2;
      }
    }

    const sweep = endAngle - startAngle;
    const segmentCount = Math.min(
      128,
      Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 24))),
    );

    const points: CadPoint[] = [];

    for (let index = 0; index <= segmentCount; index += 1) {
      const angle = startAngle + sweep * (index / segmentCount);

      points.push({
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius,
      });
    }

    return points;
  }

  private sampleHatchEllipseEdge(
    center: CadPoint,
    majorAxisVector: CadPoint,
    axisRatio: number,
    startDegrees: number,
    endDegrees: number,
    counterClockwise: boolean,
  ): CadPoint[] {
    const startParameter = (startDegrees * Math.PI) / 180;
    let endParameter = (endDegrees * Math.PI) / 180;

    if (counterClockwise) {
      while (endParameter <= startParameter) {
        endParameter += Math.PI * 2;
      }
    } else {
      while (endParameter >= startParameter) {
        endParameter -= Math.PI * 2;
      }
    }

    const sweep = endParameter - startParameter;
    const segmentCount = Math.min(
      128,
      Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 24))),
    );

    const minorAxisVector = {
      x: -majorAxisVector.y * axisRatio,
      y: majorAxisVector.x * axisRatio,
    };

    const points: CadPoint[] = [];

    for (let index = 0; index <= segmentCount; index += 1) {
      const parameter = startParameter + sweep * (index / segmentCount);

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

  private collectPairedPoints(
    pairs: RawDxfPair[],
    xCode: number,
    yCode: number,
    limit: number,
  ): CadPoint[] {
    const points: CadPoint[] = [];

    for (
      let index = 0;
      index < pairs.length && points.length < limit;
      index += 1
    ) {
      if (pairs[index].code !== xCode) {
        continue;
      }

      const x = Number(pairs[index].value);
      let y: number | undefined;

      for (
        let nextIndex = index + 1;
        nextIndex < pairs.length;
        nextIndex += 1
      ) {
        if (pairs[nextIndex].code === xCode) {
          break;
        }

        if (pairs[nextIndex].code === yCode) {
          y = Number(pairs[nextIndex].value);
          break;
        }
      }

      if (Number.isFinite(x) && Number.isFinite(y)) {
        points.push({ x, y: Number(y) });
      }
    }

    return points;
  }

  private appendConnectedPoints(target: CadPoint[], source: CadPoint[]): void {
    if (source.length === 0) {
      return;
    }

    if (target.length === 0) {
      target.push(...source);
      return;
    }

    const targetEnd = target[target.length - 1];

    if (this.areSamePoints(targetEnd, source[0])) {
      target.push(...source.slice(1));
      return;
    }

    if (this.areSamePoints(targetEnd, source[source.length - 1])) {
      target.push(...[...source].reverse().slice(1));
      return;
    }

    target.push(...source);
  }

  private findNextPairIndex(
    pairs: RawDxfPair[],
    startIndex: number,
    code: number,
  ): number {
    for (
      let index = Math.max(0, startIndex);
      index < pairs.length;
      index += 1
    ) {
      if (pairs[index].code === code) {
        return index;
      }
    }

    return -1;
  }

  private firstPairValue(
    pairs: RawDxfPair[],
    code: number,
  ): string | undefined {
    return pairs.find((pair) => pair.code === code)?.value;
  }

  private firstPairNumber(
    pairs: RawDxfPair[],
    code: number,
  ): number | undefined {
    const value = this.firstPairValue(pairs, code);

    return value === undefined ? undefined : this.parseFiniteNumber(value);
  }

  private resolveUnit(drawing: IDxf): CadDrawingUnit {
    const headerValue = drawing.header?.["$INSUNITS"];

    const code = typeof headerValue === "number" ? Math.trunc(headerValue) : 0;

    const definition = this.unitDefinitions[code];

    if (!definition) {
      return {
        code,
        name: `Bilinmeyen Birim (${code})`,
        symbol: "birim",
        millimetersPerUnit: null,
      };
    }

    return {
      code,
      ...definition,
    };
  }

  private createSummary(drawing: IDxf): DxfImportSummary {
    const layerNames = [
      ...new Set(drawing.entities.map((entity) => entity.layer || "0")),
    ].sort((first, second) => first.localeCompare(second, "tr"));

    const entityTypes = drawing.entities.reduce<Record<string, number>>(
      (result, entity) => {
        result[entity.type] = (result[entity.type] ?? 0) + 1;

        return result;
      },
      {},
    );

    return {
      entityCount: drawing.entities.length,
      layerNames,
      entityTypes,
    };
  }

  private expandEntities(
    sourceEntities: IEntity[],
    sourceDrawing: IDxf,
    context: ExpansionContext,
  ): EntityExpansion {
    const result: EntityExpansion = {
      entities: [],
      unsupportedCount: 0,
    };

    for (let index = 0; index < sourceEntities.length; index += 1) {
      const expandedEntity = this.expandEntity(
        sourceEntities[index],
        index,
        sourceDrawing,
        context,
      );

      result.entities.push(...expandedEntity.entities);
      result.unsupportedCount += expandedEntity.unsupportedCount;
    }

    return result;
  }

  private expandEntity(
    entity: IEntity,
    index: number,
    sourceDrawing: IDxf,
    context: ExpansionContext,
  ): EntityExpansion {
    const layerName = this.resolveEffectiveLayerName(
      entity.layer,
      context.inheritedLayerName,
    );

    if (entity.type === "ATTDEF") {
      const attributeDefinition = entity as IAttdefEntity;
      const attributeTag = this.normalizeAttributeTag(attributeDefinition.tag);

      if (
        attributeDefinition.invisible ||
        (attributeTag && context.attributeOverrides?.has(attributeTag))
      ) {
        return {
          entities: [],
          unsupportedCount: 0,
        };
      }
    }

    if (entity.type === "HATCH" && entity.visible === false) {
      return {
        entities: [],
        unsupportedCount: 0,
      };
    }

    if (entity.type === "DIMENSION") {
      return this.expandDimension(
        entity as IDimensionEntity,
        index,
        layerName,
        sourceDrawing,
        context,
      );
    }

    if (entity.type === "INSERT") {
      return this.expandInsert(
        entity as IInsertEntity,
        index,
        layerName,
        sourceDrawing,
        context,
      );
    }

    const convertedEntity = this.convertEntity(
      entity,
      index,
      sourceDrawing,
      layerName,
      context.idPrefix,
      context.inheritedColor,
      context.inheritedLineStyle,
    );

    const compatibleEntity =
      convertedEntity ??
      this.createCompatibilityFallback(
        entity,
        index,
        sourceDrawing,
        layerName,
        context.idPrefix,
        context.inheritedColor,
        context.inheritedLineStyle,
      );

    if (!compatibleEntity) {
      return {
        entities: [],
        unsupportedCount: 1,
      };
    }

    return {
      entities: [this.transformCadEntity(compatibleEntity, context.transform)],
      unsupportedCount: 0,
    };
  }

  private expandDimension(
    dimension: IDimensionEntity,
    index: number,
    layerName: string,
    sourceDrawing: IDxf,
    context: ExpansionContext,
  ): EntityExpansion {
    const blockReference = this.findBlock(sourceDrawing, dimension.block);

    if (
      !blockReference ||
      context.depth >= MAX_BLOCK_DEPTH ||
      context.blockStack.has(blockReference.key)
    ) {
      const fallback = this.createCompatibilityFallback(
        dimension,
        index,
        sourceDrawing,
        layerName,
        context.idPrefix,
        context.inheritedColor,
        context.inheritedLineStyle,
      );
      return {
        entities: fallback
          ? [this.transformCadEntity(fallback, context.transform)]
          : [],
        unsupportedCount: fallback ? 0 : 1,
      };
    }

    const blockEntities = blockReference.block.entities ?? [];

    if (blockEntities.length === 0) {
      const fallback = this.createCompatibilityFallback(
        dimension,
        index,
        sourceDrawing,
        layerName,
        context.idPrefix,
        context.inheritedColor,
        context.inheritedLineStyle,
      );
      return {
        entities: fallback
          ? [this.transformCadEntity(fallback, context.transform)]
          : [],
        unsupportedCount: fallback ? 0 : 1,
      };
    }

    const dimensionColor = this.resolveColor(
      dimension,
      layerName,
      sourceDrawing,
      context.inheritedColor,
    );

    const dimensionLineStyle = this.resolveLineStyle(
      dimension,
      layerName,
      sourceDrawing,
      context.inheritedLineStyle,
    );

    const nextBlockStack = new Set(context.blockStack);
    nextBlockStack.add(blockReference.key);

    const dimensionTransform = this.createDimensionTransform(
      dimension,
      blockReference.block,
    );

    return this.expandEntities(blockEntities, sourceDrawing, {
      transform: this.combineTransforms(context.transform, dimensionTransform),
      inheritedLayerName: layerName,
      inheritedColor: dimensionColor,
      inheritedLineStyle: dimensionLineStyle,
      attributeOverrides: null,
      idPrefix: `${context.idPrefix}DIMENSION-${dimension.handle ?? index + 1}/`,
      depth: context.depth + 1,
      blockStack: nextBlockStack,
    });
  }

  private expandInsert(
    insert: IInsertEntity,
    index: number,
    layerName: string,
    sourceDrawing: IDxf,
    context: ExpansionContext,
  ): EntityExpansion {
    const blockReference = this.findBlock(sourceDrawing, insert.name);

    if (
      !blockReference ||
      !insert.position ||
      !Number.isFinite(insert.position.x) ||
      !Number.isFinite(insert.position.y) ||
      context.depth >= MAX_BLOCK_DEPTH ||
      context.blockStack.has(blockReference.key)
    ) {
      const fallback = this.createCompatibilityFallback(
        insert,
        index,
        sourceDrawing,
        layerName,
        context.idPrefix,
        context.inheritedColor,
        context.inheritedLineStyle,
      );
      return {
        entities: fallback
          ? [this.transformCadEntity(fallback, context.transform)]
          : [],
        unsupportedCount: fallback ? 0 : 1,
      };
    }

    const blockEntities = blockReference.block.entities ?? [];

    const rawAttributeDefinitions =
      this.rawAttributeDefinitionsByBlockName.get(blockReference.key) ?? [];

    const expandableBlockEntities =
      rawAttributeDefinitions.length > 0
        ? blockEntities.filter((entity) => entity.type !== "ATTDEF")
        : blockEntities;

    if (blockEntities.length === 0) {
      const fallback = this.createCompatibilityFallback(
        insert,
        index,
        sourceDrawing,
        layerName,
        context.idPrefix,
        context.inheritedColor,
        context.inheritedLineStyle,
      );
      return {
        entities: fallback
          ? [this.transformCadEntity(fallback, context.transform)]
          : [],
        unsupportedCount: fallback ? 0 : 1,
      };
    }

    const columnCount = this.positiveInteger(insert.columnCount, 1);
    const rowCount = this.positiveInteger(insert.rowCount, 1);

    if (
      columnCount > MAX_BLOCK_ARRAY_INSTANCES ||
      rowCount > MAX_BLOCK_ARRAY_INSTANCES ||
      columnCount * rowCount > MAX_BLOCK_ARRAY_INSTANCES
    ) {
      const fallback = this.createCompatibilityFallback(
        insert,
        index,
        sourceDrawing,
        layerName,
        context.idPrefix,
        context.inheritedColor,
        context.inheritedLineStyle,
      );
      return {
        entities: fallback
          ? [this.transformCadEntity(fallback, context.transform)]
          : [],
        unsupportedCount: fallback ? 0 : 1,
      };
    }

    const insertColor = this.resolveColor(
      insert,
      layerName,
      sourceDrawing,
      context.inheritedColor,
    );

    const insertLineStyle = this.resolveLineStyle(
      insert,
      layerName,
      sourceDrawing,
      context.inheritedLineStyle,
    );

    const nextBlockStack = new Set(context.blockStack);
    nextBlockStack.add(blockReference.key);

    const normalizedInsertHandle = this.normalizeHandle(insert.handle);
    const insertSignature = this.createInsertSignature(
      insert.name,
      insert.position,
    );

    const rawAttributes =
      (insert as InsertEntityWithAttributes).__rawAttributes ??
      this.rawInsertAttributesByHandle.get(normalizedInsertHandle) ??
      this.rawInsertAttributesBySignature.get(insertSignature) ??
      [];

    const attributeOverrides = new Map<string, RawAttribute>();

    for (const attribute of rawAttributes) {
      const normalizedTag = this.normalizeAttributeTag(attribute.tag);

      if (normalizedTag) {
        attributeOverrides.set(normalizedTag, attribute);
      }
    }

    const result: EntityExpansion = {
      entities: [],
      unsupportedCount: 0,
    };

    const insertId = insert.handle ?? index + 1;

    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
        const localTransform = this.createInsertTransform(
          insert,
          blockReference.block,
          columnIndex,
          rowIndex,
        );

        const instanceContext: ExpansionContext = {
          transform: this.combineTransforms(context.transform, localTransform),
          inheritedLayerName: layerName,
          inheritedColor: insertColor,
          inheritedLineStyle: insertLineStyle,
          attributeOverrides,
          idPrefix:
            `${context.idPrefix}INSERT-${insertId}` +
            `[${rowIndex + 1},${columnIndex + 1}]/`,
          depth: context.depth + 1,
          blockStack: nextBlockStack,
        };

        const instanceExpansion = this.expandEntities(
          expandableBlockEntities,
          sourceDrawing,
          instanceContext,
        );

        result.entities.push(...instanceExpansion.entities);

        result.entities.push(
          ...this.expandRawAttributeDefinitions(
            rawAttributeDefinitions,
            attributeOverrides,
            layerName,
            insertColor,
            sourceDrawing,
            instanceContext,
          ),
        );

        result.entities.push(
          ...this.expandRawAttributes(
            rawAttributes,
            insert,
            layerName,
            insertColor,
            insertLineStyle,
            sourceDrawing,
            context,
            instanceContext.idPrefix,
            columnIndex,
            rowIndex,
          ),
        );

        result.unsupportedCount += instanceExpansion.unsupportedCount;
      }
    }

    return result;
  }

  private expandRawAttributeDefinitions(
    definitions: RawAttribute[],
    overrides: ReadonlyMap<string, RawAttribute>,
    insertLayerName: string,
    insertColor: string,
    sourceDrawing: IDxf,
    instanceContext: ExpansionContext,
  ): CadDrawingEntity[] {
    const result: CadDrawingEntity[] = [];

    for (let index = 0; index < definitions.length; index += 1) {
      const definition = definitions[index];
      const normalizedTag = this.normalizeAttributeTag(definition.tag);

      if (
        definition.invisible ||
        (normalizedTag && overrides.has(normalizedTag))
      ) {
        continue;
      }

      const text = this.cleanText(definition.text);
      const layout = this.createSingleLineTextLayout(
        definition.startPoint,
        definition.alignmentPoint,
        definition.horizontalJustification,
        definition.verticalJustification,
        this.positiveNumber(definition.textHeight, 10),
        definition.rotation ?? 0,
        this.positiveNumber(definition.widthFactor, 1),
        text,
      );

      if (!text || !layout) {
        continue;
      }

      const layerName = this.resolveEffectiveLayerName(
        definition.layerName,
        insertLayerName,
      );

      const definitionId = definition.handle || normalizedTag || index + 1;

      const textEntity: CadDrawingEntity = {
        id: `${instanceContext.idPrefix}ATTDEF-${definitionId}`,
        type: "text",
        layerName,
        color: this.resolveRawAttributeColor(
          definition,
          layerName,
          sourceDrawing,
          insertColor,
        ),
        lineStyle: this.resolveLineStyle(
          definition,
          layerName,
          sourceDrawing,
          instanceContext.inheritedLineStyle,
        ),
        position: layout.position,
        text,
        lines: [text],
        height: layout.height,
        rotation: layout.rotation,
        sourceType: "ATTDEF",
        horizontalAlignment: layout.horizontalAlignment,
        verticalAlignment: layout.verticalAlignment,
        drawingDirection: "left-to-right",
        widthFactor: layout.widthFactor,
        obliqueAngle: definition.obliqueAngle ?? 0,
        styleName: definition.styleName,
        referenceWidth: null,
        lineSpacingFactor: 1,
        mirroredX: (definition.generationFlags & 2) !== 0,
        mirroredY: (definition.generationFlags & 4) !== 0,
        backgroundFill: this.createDisabledTextBackground(),
      };

      result.push(
        this.transformCadEntity(textEntity, instanceContext.transform),
      );
    }

    return result;
  }

  private expandRawAttributes(
    attributes: RawAttribute[],
    insert: IInsertEntity,
    insertLayerName: string,
    insertColor: string,
    insertLineStyle: CadEntityLineStyle,
    sourceDrawing: IDxf,
    parentContext: ExpansionContext,
    idPrefix: string,
    columnIndex: number,
    rowIndex: number,
  ): CadDrawingEntity[] {
    if (attributes.length === 0) {
      return [];
    }

    const arrayOffset = this.createInsertArrayOffsetTransform(
      insert,
      columnIndex,
      rowIndex,
    );

    const attributeTransform = this.combineTransforms(
      parentContext.transform,
      arrayOffset,
    );

    const result: CadDrawingEntity[] = [];

    for (let index = 0; index < attributes.length; index += 1) {
      const attribute = attributes[index];

      if (attribute.invisible) {
        continue;
      }

      const text = this.cleanText(attribute.text);
      const layout = this.createSingleLineTextLayout(
        attribute.startPoint,
        attribute.alignmentPoint,
        attribute.horizontalJustification,
        attribute.verticalJustification,
        this.positiveNumber(attribute.textHeight, 10),
        attribute.rotation ?? 0,
        this.positiveNumber(attribute.widthFactor, 1),
        text,
      );

      if (!text || !layout) {
        continue;
      }

      const layerName = this.resolveEffectiveLayerName(
        attribute.layerName,
        insertLayerName,
      );

      const attributeId =
        attribute.handle ||
        this.normalizeAttributeTag(attribute.tag) ||
        index + 1;

      const textEntity: CadDrawingEntity = {
        id: `${idPrefix}ATTRIB-${attributeId}`,
        type: "text",
        layerName,
        color: this.resolveRawAttributeColor(
          attribute,
          layerName,
          sourceDrawing,
          insertColor,
        ),
        lineStyle: this.resolveLineStyle(
          attribute,
          layerName,
          sourceDrawing,
          insertLineStyle,
        ),
        position: layout.position,
        text,
        lines: [text],
        height: layout.height,
        rotation: layout.rotation,
        sourceType: "ATTRIB",
        horizontalAlignment: layout.horizontalAlignment,
        verticalAlignment: layout.verticalAlignment,
        drawingDirection: "left-to-right",
        widthFactor: layout.widthFactor,
        obliqueAngle: attribute.obliqueAngle ?? 0,
        styleName: attribute.styleName,
        referenceWidth: null,
        lineSpacingFactor: 1,
        mirroredX: (attribute.generationFlags & 2) !== 0,
        mirroredY: (attribute.generationFlags & 4) !== 0,
        backgroundFill: this.createDisabledTextBackground(),
      };

      result.push(this.transformCadEntity(textEntity, attributeTransform));
    }

    return result;
  }

  private findBlock(
    sourceDrawing: IDxf,
    blockName: string | undefined,
  ): { key: string; block: IBlock } | null {
    const searchedName = (blockName ?? "").trim();

    if (!searchedName) {
      return null;
    }

    const directBlock = sourceDrawing.blocks?.[searchedName];

    if (directBlock) {
      return {
        key: searchedName.toUpperCase(),
        block: directBlock,
      };
    }

    const normalizedName = searchedName.toUpperCase();

    for (const [name, block] of Object.entries(sourceDrawing.blocks ?? {})) {
      if (name.toUpperCase() === normalizedName) {
        return {
          key: normalizedName,
          block,
        };
      }
    }

    return null;
  }

  private resolveEffectiveLayerName(
    sourceLayerName: string | undefined,
    inheritedLayerName: string | null,
  ): string {
    const layerName = sourceLayerName?.trim() || "0";

    return layerName === "0" && inheritedLayerName
      ? inheritedLayerName
      : layerName;
  }

  private convertEntity(
    entity: IEntity,
    index: number,
    sourceDrawing: IDxf,
    effectiveLayerName?: string,
    idPrefix = "",
    inheritedColor: string | null = null,
    inheritedLineStyle: CadEntityLineStyle | null = null,
  ): CadDrawingEntity | null {
    const layerName = (effectiveLayerName ?? entity.layer) || "0";

    const baseEntity = {
      id: `${idPrefix}${entity.type}-${entity.handle ?? index + 1}`,
      layerName,
      color: this.resolveColor(
        entity,
        layerName,
        sourceDrawing,
        inheritedColor,
      ),
      lineStyle: this.resolveLineStyle(
        entity,
        layerName,
        sourceDrawing,
        inheritedLineStyle,
      ),
    };

    switch (entity.type) {
      case "HATCH": {
        const hatch = entity as RawHatchEntity;

        if (!hatch.__hatchData || hatch.__hatchData.loops.length === 0) {
          return null;
        }

        return {
          ...baseEntity,
          type: "hatch",
          patternName: hatch.__hatchData.patternName,
          solidFill: hatch.__hatchData.solidFill,
          associative: hatch.__hatchData.associative,
          style: hatch.__hatchData.style,
          patternAngle: hatch.__hatchData.patternAngle,
          patternScale: hatch.__hatchData.patternScale,
          loops: hatch.__hatchData.loops.map((loop) => ({
            ...loop,
            points: loop.points.map((point) => ({ ...point })),
          })),
        };
      }

      case "LINE": {
        const line = entity as ILineEntity;

        if (!line.vertices || line.vertices.length < 2) {
          return null;
        }

        return {
          ...baseEntity,
          type: "line",
          start: this.toCadPoint(line.vertices[0]),
          end: this.toCadPoint(line.vertices[1]),
        };
      }

      case "LWPOLYLINE":
      case "POLYLINE": {
        const polyline = entity as unknown as DxfPolylineWithOcs;

        if (!polyline.vertices || polyline.vertices.length < 2) {
          return null;
        }

        const closed = Boolean(polyline.shape);
        const vertices = polyline.vertices as DxfPolylineVertexWithBulge[];
        const geometry = this.transformPolylineGeometryFromOcs(
          this.createPolylineGeometry(vertices, closed, polyline),
          polyline,
        );

        return {
          ...baseEntity,
          type: "polyline",
          points: geometry.points,
          closed,
          widthSegments: geometry.widthSegments,
          widthPolygons: geometry.widthPolygons,
        };
      }

      case "SOLID": {
        const solid = entity as ISolidEntity;
        const points = this.createFacePoints(solid.points, true);

        if (points.length < 3) {
          return null;
        }

        return {
          ...baseEntity,
          type: "polyline",
          points,
          closed: true,
          widthSegments: [],
          widthPolygons: [],
        };
      }

      case "3DFACE": {
        const face = entity as I3DfaceEntity;
        const points = this.createFacePoints(face.vertices, false);

        if (points.length < 3) {
          return null;
        }

        return {
          ...baseEntity,
          type: "polyline",
          points,
          closed: true,
          widthSegments: [],
          widthPolygons: [],
        };
      }

      case "CIRCLE": {
        const circle = entity as ICircleEntity;

        if (!circle.center || circle.radius <= 0) {
          return null;
        }

        return {
          ...baseEntity,
          type: "circle",
          center: this.toCadPoint(circle.center),
          radius: circle.radius,
        };
      }

      case "ARC": {
        const arc = entity as IArcEntity;

        if (!arc.center || arc.radius <= 0) {
          return null;
        }

        return {
          ...baseEntity,
          type: "arc",
          center: this.toCadPoint(arc.center),
          radius: arc.radius,
          startAngle: arc.startAngle,
          endAngle: arc.endAngle,
        };
      }

      case "POINT": {
        const point = entity as IPointEntity;

        if (!point.position) {
          return null;
        }

        return {
          ...baseEntity,
          type: "point",
          position: this.toCadPoint(point.position),
        };
      }

      case "ELLIPSE": {
        const ellipse = entity as IEllipseEntity;

        if (
          !ellipse.center ||
          !ellipse.majorAxisEndPoint ||
          !Number.isFinite(ellipse.axisRatio) ||
          ellipse.axisRatio <= 0
        ) {
          return null;
        }

        const center = this.toCadPoint(ellipse.center);
        const majorAxisVector = this.toCadPoint(ellipse.majorAxisEndPoint);

        const sampledEllipse = this.sampleEllipse(
          center,
          majorAxisVector,
          ellipse.axisRatio,
          ellipse.startAngle,
          ellipse.endAngle,
        );

        if (sampledEllipse.points.length < 2) {
          return null;
        }

        return {
          ...baseEntity,
          type: "ellipse",
          center,
          majorAxisVector,
          axisRatio: ellipse.axisRatio,
          startParameter: ellipse.startAngle,
          endParameter: ellipse.endAngle,
          points: sampledEllipse.points,
          closed: sampledEllipse.closed,
        };
      }

      case "SPLINE": {
        const spline = entity as ISplineEntity;

        const sourceControlPoints =
          spline.controlPoints && spline.controlPoints.length >= 2
            ? spline.controlPoints
            : spline.fitPoints;

        if (!sourceControlPoints || sourceControlPoints.length < 2) {
          return null;
        }

        const controlPoints = sourceControlPoints.map((point) =>
          this.toCadPoint(point),
        );

        const degree = Math.min(
          Math.max(Math.trunc(spline.degreeOfSplineCurve ?? 3), 1),
          controlPoints.length - 1,
        );

        const knots = this.prepareSplineKnots(
          spline.knotValues,
          controlPoints.length,
          degree,
        );

        const closed = Boolean(spline.closed || spline.periodic);

        const points = this.sampleSpline(controlPoints, degree, knots, closed);

        if (points.length < 2) {
          return null;
        }

        return {
          ...baseEntity,
          type: "spline",
          degree,
          controlPoints,
          knots,
          weights: new Array(controlPoints.length).fill(1),
          points,
          closed,
        };
      }

      case "ATTDEF": {
        const attributeDefinition = entity as IAttdefEntity;
        const text = this.cleanText(attributeDefinition.text);

        const layout = this.createSingleLineTextLayout(
          attributeDefinition.startPoint
            ? this.toCadPoint(attributeDefinition.startPoint)
            : null,
          attributeDefinition.endPoint
            ? this.toCadPoint(attributeDefinition.endPoint)
            : null,
          attributeDefinition.horizontalJustification ?? 0,
          attributeDefinition.verticalJustification ?? 0,
          this.positiveNumber(attributeDefinition.textHeight, 10),
          attributeDefinition.rotation ?? 0,
          this.positiveNumber(attributeDefinition.scale, 1),
          text,
        );

        if (!text || !layout) {
          return null;
        }

        return {
          ...baseEntity,
          type: "text",
          position: layout.position,
          text,
          lines: [text],
          height: layout.height,
          rotation: layout.rotation,
          sourceType: "ATTDEF",
          horizontalAlignment: layout.horizontalAlignment,
          verticalAlignment: layout.verticalAlignment,
          drawingDirection: "left-to-right",
          widthFactor: layout.widthFactor,
          obliqueAngle: attributeDefinition.obliqueAngle ?? 0,
          styleName: attributeDefinition.textStyle || "STANDARD",
          referenceWidth: null,
          lineSpacingFactor: 1,
          mirroredX: Boolean(attributeDefinition.backwards),
          mirroredY: Boolean(attributeDefinition.mirrored),
          backgroundFill: this.createDisabledTextBackground(),
        };
      }

      case "TEXT": {
        const text = entity as ITextEntity;
        const rawMetadata = (entity as TextEntityWithRawMetadata)
          .__rawTextMetadata;
        const content = this.cleanText(text.text || rawMetadata?.text);
        const horizontalJustification = Number.isFinite(text.halign)
          ? Number(text.halign)
          : (rawMetadata?.horizontalJustification ?? 0);
        const verticalJustification = Number.isFinite(text.valign)
          ? Number(text.valign)
          : (rawMetadata?.verticalJustification ?? 0);

        const layout = this.createSingleLineTextLayout(
          text.startPoint ? this.toCadPoint(text.startPoint) : null,
          text.endPoint ? this.toCadPoint(text.endPoint) : null,
          horizontalJustification,
          verticalJustification,
          this.positiveNumber(text.textHeight, 10),
          text.rotation ?? rawMetadata?.rotationValue ?? 0,
          this.positiveNumber(text.xScale ?? rawMetadata?.widthFactor, 1),
          content,
        );

        if (!content || !layout) {
          return null;
        }

        return {
          ...baseEntity,
          type: "text",
          position: layout.position,
          text: content,
          lines: [content],
          height: layout.height,
          rotation: layout.rotation,
          sourceType: "TEXT",
          horizontalAlignment: layout.horizontalAlignment,
          verticalAlignment: layout.verticalAlignment,
          drawingDirection: "left-to-right",
          widthFactor: layout.widthFactor,
          obliqueAngle: rawMetadata?.obliqueAngle ?? 0,
          styleName: rawMetadata?.styleName || "STANDARD",
          referenceWidth: null,
          lineSpacingFactor: 1,
          mirroredX: ((rawMetadata?.generationFlags ?? 0) & 2) !== 0,
          mirroredY: ((rawMetadata?.generationFlags ?? 0) & 4) !== 0,
          backgroundFill: this.createDisabledTextBackground(),
        };
      }

      case "MTEXT": {
        const text = entity as IMtextEntity;
        const rawMetadata = (entity as TextEntityWithRawMetadata)
          .__rawTextMetadata;
        const content = this.cleanText(text.text || rawMetadata?.text);

        if (!text.position || !content) {
          return null;
        }

        const height = this.positiveNumber(text.height, 10);
        const referenceWidthValue = text.width ?? rawMetadata?.referenceWidth;
        const referenceWidth =
          Number.isFinite(referenceWidthValue) &&
          Number(referenceWidthValue) > 0
            ? Number(referenceWidthValue)
            : null;

        const attachmentPoint = Number.isFinite(text.attachmentPoint)
          ? Number(text.attachmentPoint)
          : (rawMetadata?.attachmentPoint ?? 1);

        const attachment = this.resolveMTextAttachment(attachmentPoint);
        const lineSpacingFactor = this.clampNumber(
          rawMetadata?.lineSpacingFactor ?? 1,
          0.25,
          4,
        );

        return {
          ...baseEntity,
          type: "text",
          position: this.toCadPoint(text.position),
          text: content,
          lines: this.wrapTextLines(content, referenceWidth, height, 1),
          height,
          rotation: this.resolveMTextRotation(text, rawMetadata),
          sourceType: "MTEXT",
          horizontalAlignment: attachment.horizontalAlignment,
          verticalAlignment: attachment.verticalAlignment,
          drawingDirection: this.resolveMTextDrawingDirection(
            text.drawingDirection ?? rawMetadata?.drawingDirection,
          ),
          widthFactor: 1,
          obliqueAngle: 0,
          styleName: rawMetadata?.styleName || "STANDARD",
          referenceWidth,
          lineSpacingFactor,
          mirroredX: false,
          mirroredY: false,
          backgroundFill: this.resolveMTextBackground(rawMetadata),
        };
      }

      default:
        return null;
    }
  }

  /** Özel dönüştürücüsü olmayan 2B DXF nesnesini sınır/konum geometrisiyle korur. */
  private createCompatibilityFallback(
    entity: IEntity,
    index: number,
    sourceDrawing: IDxf,
    layerName: string,
    idPrefix: string,
    inheritedColor: string | null,
    inheritedLineStyle: CadEntityLineStyle | null,
  ): CadDrawingEntity | null {
    const record = entity as unknown as Record<string, unknown>;
    const points: CadPoint[] = [];
    const append = (value: unknown): void => {
      if (!value || typeof value !== "object") return;
      const point = value as Record<string, unknown>;
      const x = Number(point["x"]);
      const y = Number(point["y"]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (
        !points.some(
          (candidate) =>
            Math.abs(candidate.x - x) < 1e-9 &&
            Math.abs(candidate.y - y) < 1e-9,
        )
      ) {
        points.push({ x, y });
      }
    };

    for (const key of [
      "vertices",
      "points",
      "controlPoints",
      "fitPoints",
      "clipBoundary",
    ]) {
      const collection = record[key];
      if (Array.isArray(collection)) collection.slice(0, 4096).forEach(append);
    }
    for (const key of [
      "startPoint",
      "endPoint",
      "position",
      "center",
      "anchorPoint",
      "middleOfText",
      "insertionPoint",
      "linearOrAngularPoint1",
      "linearOrAngularPoint2",
      "diameterOrRadiusPoint",
      "arcPoint",
      "point0",
      "point1",
      "point2",
      "point3",
    ])
      append(record[key]);

    if (points.length === 0) return null;
    const base = {
      id: `${idPrefix}${entity.type}-${entity.handle ?? index + 1}-compat`,
      layerName,
      color: this.resolveColor(
        entity,
        layerName,
        sourceDrawing,
        inheritedColor,
      ),
      lineStyle: this.resolveLineStyle(
        entity,
        layerName,
        sourceDrawing,
        inheritedLineStyle,
      ),
    };
    if (points.length === 1)
      return { ...base, type: "point", position: points[0] };
    return {
      ...base,
      type: "polyline",
      points,
      closed:
        Boolean(record["closed"] ?? record["shape"]) || points.length >= 3,
    };
  }

  private transformCadEntity(
    entity: CadDrawingEntity,
    transform: CadTransform,
  ): CadDrawingEntity {
    if (this.isIdentityTransform(transform)) {
      return entity;
    }

    switch (entity.type) {
      case "hatch":
        return {
          ...entity,
          loops: entity.loops.map((loop) => ({
            ...loop,
            points: loop.points.map((point) =>
              this.transformPoint(point, transform),
            ),
          })),
        };

      case "line":
        return {
          ...entity,
          start: this.transformPoint(entity.start, transform),
          end: this.transformPoint(entity.end, transform),
        };

      case "polyline":
        return {
          ...entity,
          points: entity.points.map((point) =>
            this.transformPoint(point, transform),
          ),
          widthSegments: (entity.widthSegments ?? []).map((segment) => ({
            ...segment,
            start: this.transformPoint(segment.start, transform),
            end: this.transformPoint(segment.end, transform),
          })),
          widthPolygons: (entity.widthPolygons ?? []).map((polygon) =>
            polygon.map((point) => this.transformPoint(point, transform)),
          ),
        };

      case "point":
        return {
          ...entity,
          position: this.transformPoint(entity.position, transform),
        };

      case "circle": {
        const center = this.transformPoint(entity.center, transform);
        const xRadiusVector = this.transformVector(
          {
            x: entity.radius,
            y: 0,
          },
          transform,
        );

        const yRadiusVector = this.transformVector(
          {
            x: 0,
            y: entity.radius,
          },
          transform,
        );

        const xRadius = Math.hypot(xRadiusVector.x, xRadiusVector.y);
        const yRadius = Math.hypot(yRadiusVector.x, yRadiusVector.y);
        const dotProduct =
          xRadiusVector.x * yRadiusVector.x + xRadiusVector.y * yRadiusVector.y;

        const scaleReference = Math.max(xRadius, yRadius, 1);
        const isCircular =
          Math.abs(xRadius - yRadius) <= scaleReference * 0.000001 &&
          Math.abs(dotProduct) <= scaleReference * scaleReference * 0.000001;

        if (isCircular) {
          return {
            ...entity,
            center,
            radius: (xRadius + yRadius) / 2,
          };
        }

        const points = this.sampleCirclePoints(
          entity.center,
          entity.radius,
        ).map((point) => this.transformPoint(point, transform));

        const majorAxisVector =
          xRadius >= yRadius ? xRadiusVector : yRadiusVector;
        const majorRadius = Math.max(xRadius, yRadius, 0.000001);
        const minorRadius = Math.min(xRadius, yRadius);

        return {
          id: entity.id,
          type: "ellipse",
          layerName: entity.layerName,
          color: entity.color,
          lineStyle: entity.lineStyle,
          center,
          majorAxisVector,
          axisRatio: minorRadius / majorRadius,
          startParameter: 0,
          endParameter: Math.PI * 2,
          points,
          closed: true,
        };
      }

      case "arc": {
        const similarityScale = this.getSimilarityScale(transform);

        if (similarityScale !== null) {
          const startVector = this.transformVector(
            {
              x: Math.cos(entity.startAngle),
              y: Math.sin(entity.startAngle),
            },
            transform,
          );

          const endVector = this.transformVector(
            {
              x: Math.cos(entity.endAngle),
              y: Math.sin(entity.endAngle),
            },
            transform,
          );

          let startAngle = this.normalizeRadians(
            Math.atan2(startVector.y, startVector.x),
          );

          let endAngle = this.normalizeRadians(
            Math.atan2(endVector.y, endVector.x),
          );

          if (transform.a * transform.d - transform.b * transform.c < 0) {
            [startAngle, endAngle] = [endAngle, startAngle];
          }

          return {
            ...entity,
            center: this.transformPoint(entity.center, transform),
            radius: entity.radius * similarityScale,
            startAngle,
            endAngle,
          };
        }

        return {
          id: entity.id,
          type: "polyline",
          layerName: entity.layerName,
          color: entity.color,
          lineStyle: entity.lineStyle,
          points: this.sampleArcPoints(entity).map((point) =>
            this.transformPoint(point, transform),
          ),
          closed: false,
          widthSegments: [],
          widthPolygons: [],
        };
      }

      case "ellipse": {
        const transformedMajorAxis = this.transformVector(
          entity.majorAxisVector,
          transform,
        );

        const sourceMinorAxis = {
          x: -entity.majorAxisVector.y * entity.axisRatio,
          y: entity.majorAxisVector.x * entity.axisRatio,
        };

        const transformedMinorAxis = this.transformVector(
          sourceMinorAxis,
          transform,
        );
        const majorRadius = Math.max(
          Math.hypot(transformedMajorAxis.x, transformedMajorAxis.y),
          0.000001,
        );

        return {
          ...entity,
          center: this.transformPoint(entity.center, transform),
          majorAxisVector: transformedMajorAxis,
          axisRatio:
            Math.hypot(transformedMinorAxis.x, transformedMinorAxis.y) /
            majorRadius,
          points: entity.points.map((point) =>
            this.transformPoint(point, transform),
          ),
        };
      }

      case "spline":
        return {
          ...entity,
          controlPoints: entity.controlPoints.map((point) =>
            this.transformPoint(point, transform),
          ),
          points: entity.points.map((point) =>
            this.transformPoint(point, transform),
          ),
        };

      case "text": {
        const sourceRotation = (entity.rotation * Math.PI) / 180;
        const baselineVector = this.transformVector(
          {
            x: Math.cos(sourceRotation),
            y: Math.sin(sourceRotation),
          },
          transform,
        );

        const heightVector = this.transformVector(
          {
            x: -Math.sin(sourceRotation),
            y: Math.cos(sourceRotation),
          },
          transform,
        );

        const baselineScale = Math.max(
          Math.hypot(baselineVector.x, baselineVector.y),
          0.000001,
        );

        const heightScale = Math.max(
          Math.hypot(heightVector.x, heightVector.y),
          0.000001,
        );

        const determinant =
          transform.a * transform.d - transform.b * transform.c;

        return {
          ...entity,
          position: this.transformPoint(entity.position, transform),
          height: entity.height * heightScale,
          rotation: this.normalizeDegrees(
            (Math.atan2(baselineVector.y, baselineVector.x) * 180) / Math.PI,
          ),
          widthFactor:
            this.positiveNumber(entity.widthFactor, 1) *
            (baselineScale / heightScale),
          referenceWidth:
            entity.referenceWidth === null ||
            entity.referenceWidth === undefined
              ? entity.referenceWidth
              : entity.referenceWidth * baselineScale,
          mirroredY:
            determinant < 0 ? !Boolean(entity.mirroredY) : entity.mirroredY,
        };
      }
    }
  }

  private createDimensionTransform(
    dimension: IDimensionEntity,
    block: IBlock,
  ): CadTransform {
    const insertionX = Number.isFinite(dimension.insertionPoint?.x)
      ? Number(dimension.insertionPoint.x)
      : 0;

    const insertionY = Number.isFinite(dimension.insertionPoint?.y)
      ? Number(dimension.insertionPoint.y)
      : 0;

    const baseX = Number.isFinite(block.position?.x)
      ? Number(block.position.x)
      : 0;
    const baseY = Number.isFinite(block.position?.y)
      ? Number(block.position.y)
      : 0;

    return {
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      e: insertionX - baseX,
      f: insertionY - baseY,
    };
  }

  private createInsertTransform(
    insert: IInsertEntity,
    block: IBlock,
    columnIndex: number,
    rowIndex: number,
  ): CadTransform {
    const xScale = Number.isFinite(insert.xScale) ? Number(insert.xScale) : 1;
    const yScale = Number.isFinite(insert.yScale) ? Number(insert.yScale) : 1;
    const rotation = Number.isFinite(insert.rotation)
      ? Number(insert.rotation)
      : 0;
    const rotationRadians = (rotation * Math.PI) / 180;
    const cosRotation = Math.cos(rotationRadians);
    const sinRotation = Math.sin(rotationRadians);

    const columnSpacing = Number.isFinite(insert.columnSpacing)
      ? Number(insert.columnSpacing)
      : 0;

    const rowSpacing = Number.isFinite(insert.rowSpacing)
      ? Number(insert.rowSpacing)
      : 0;

    const columnOffset = columnIndex * columnSpacing;
    const rowOffset = rowIndex * rowSpacing;

    const rotatedOffsetX = cosRotation * columnOffset - sinRotation * rowOffset;
    const rotatedOffsetY = sinRotation * columnOffset + cosRotation * rowOffset;

    const baseX = Number.isFinite(block.position?.x)
      ? Number(block.position.x)
      : 0;
    const baseY = Number.isFinite(block.position?.y)
      ? Number(block.position.y)
      : 0;

    const a = cosRotation * xScale;
    const b = sinRotation * xScale;
    const c = -sinRotation * yScale;
    const d = cosRotation * yScale;

    return {
      a,
      b,
      c,
      d,
      e: insert.position.x + rotatedOffsetX - a * baseX - c * baseY,
      f: insert.position.y + rotatedOffsetY - b * baseX - d * baseY,
    };
  }

  private createInsertArrayOffsetTransform(
    insert: IInsertEntity,
    columnIndex: number,
    rowIndex: number,
  ): CadTransform {
    if (columnIndex === 0 && rowIndex === 0) {
      return IDENTITY_TRANSFORM;
    }

    const rotation = Number.isFinite(insert.rotation)
      ? Number(insert.rotation)
      : 0;
    const rotationRadians = (rotation * Math.PI) / 180;
    const cosRotation = Math.cos(rotationRadians);
    const sinRotation = Math.sin(rotationRadians);

    const columnSpacing = Number.isFinite(insert.columnSpacing)
      ? Number(insert.columnSpacing)
      : 0;

    const rowSpacing = Number.isFinite(insert.rowSpacing)
      ? Number(insert.rowSpacing)
      : 0;

    const columnOffset = columnIndex * columnSpacing;
    const rowOffset = rowIndex * rowSpacing;

    return {
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      e: cosRotation * columnOffset - sinRotation * rowOffset,
      f: sinRotation * columnOffset + cosRotation * rowOffset,
    };
  }

  private combineTransforms(
    parent: CadTransform,
    child: CadTransform,
  ): CadTransform {
    return {
      a: parent.a * child.a + parent.c * child.b,
      b: parent.b * child.a + parent.d * child.b,
      c: parent.a * child.c + parent.c * child.d,
      d: parent.b * child.c + parent.d * child.d,
      e: parent.a * child.e + parent.c * child.f + parent.e,
      f: parent.b * child.e + parent.d * child.f + parent.f,
    };
  }

  private transformPoint(point: CadPoint, transform: CadTransform): CadPoint {
    return {
      x: transform.a * point.x + transform.c * point.y + transform.e,
      y: transform.b * point.x + transform.d * point.y + transform.f,
    };
  }

  private transformVector(vector: CadPoint, transform: CadTransform): CadPoint {
    return {
      x: transform.a * vector.x + transform.c * vector.y,
      y: transform.b * vector.x + transform.d * vector.y,
    };
  }

  private isIdentityTransform(transform: CadTransform): boolean {
    const tolerance = 0.000000001;

    return (
      Math.abs(transform.a - 1) <= tolerance &&
      Math.abs(transform.b) <= tolerance &&
      Math.abs(transform.c) <= tolerance &&
      Math.abs(transform.d - 1) <= tolerance &&
      Math.abs(transform.e) <= tolerance &&
      Math.abs(transform.f) <= tolerance
    );
  }

  private getSimilarityScale(transform: CadTransform): number | null {
    const xAxisLength = Math.hypot(transform.a, transform.b);
    const yAxisLength = Math.hypot(transform.c, transform.d);
    const scaleReference = Math.max(xAxisLength, yAxisLength, 1);
    const dotProduct = transform.a * transform.c + transform.b * transform.d;

    const hasEqualAxisScale =
      Math.abs(xAxisLength - yAxisLength) <= scaleReference * 0.000001;

    const hasPerpendicularAxes =
      Math.abs(dotProduct) <= scaleReference * scaleReference * 0.000001;

    if (!hasEqualAxisScale || !hasPerpendicularAxes) {
      return null;
    }

    return (xAxisLength + yAxisLength) / 2;
  }

  private sampleCirclePoints(center: CadPoint, radius: number): CadPoint[] {
    const segmentCount = 96;
    const points: CadPoint[] = [];

    for (let index = 0; index < segmentCount; index += 1) {
      const angle = (index / segmentCount) * Math.PI * 2;

      points.push({
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius,
      });
    }

    return points;
  }

  private sampleArcPoints(
    entity: Extract<CadDrawingEntity, { type: "arc" }>,
  ): CadPoint[] {
    let sweep = entity.endAngle - entity.startAngle;

    while (sweep <= 0) {
      sweep += Math.PI * 2;
    }

    sweep = Math.min(sweep, Math.PI * 2);

    const segmentCount = Math.min(
      128,
      Math.max(16, Math.ceil(96 * (sweep / (Math.PI * 2)))),
    );

    const points: CadPoint[] = [];

    for (let index = 0; index <= segmentCount; index += 1) {
      const angle = entity.startAngle + sweep * (index / segmentCount);

      points.push({
        x: entity.center.x + Math.cos(angle) * entity.radius,
        y: entity.center.y + Math.sin(angle) * entity.radius,
      });
    }

    return points;
  }

  private normalizeDegrees(value: number): number {
    return ((value % 360) + 360) % 360;
  }

  private normalizeRadians(value: number): number {
    const fullTurn = Math.PI * 2;

    return ((value % fullTurn) + fullTurn) % fullTurn;
  }

  private positiveInteger(value: number | undefined, fallback: number): number {
    if (!Number.isFinite(value) || Number(value) < 1) {
      return fallback;
    }

    return Math.trunc(Number(value));
  }

  private createLayers(
    entities: CadDrawingEntity[],
    sourceDrawing: IDxf,
  ): CadDrawingLayer[] {
    const layers = new Map<string, CadDrawingLayer>();

    for (const entity of entities) {
      const existingLayer = layers.get(entity.layerName);

      if (existingLayer) {
        existingLayer.entityCount += 1;
        continue;
      }

      const sourceLayer =
        sourceDrawing.tables?.layer?.layers?.[entity.layerName];

      layers.set(entity.layerName, {
        name: entity.layerName,
        color: entity.color,
        visible: sourceLayer?.visible ?? true,
        entityCount: 1,
      });
    }

    return [...layers.values()].sort((first, second) =>
      first.name.localeCompare(second.name, "tr"),
    );
  }

  private calculateBounds(entities: CadDrawingEntity[]): CadBounds {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    const includePoint = (point: CadPoint): void => {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    };

    for (const entity of entities) {
      switch (entity.type) {
        case "hatch":
          entity.loops.forEach((loop) => loop.points.forEach(includePoint));
          break;

        case "line":
          includePoint(entity.start);
          includePoint(entity.end);
          break;

        case "polyline":
          entity.points.forEach(includePoint);
          (entity.widthPolygons ?? []).forEach((polygon) =>
            polygon.forEach(includePoint),
          );
          break;

        case "ellipse":
        case "spline":
          entity.points.forEach(includePoint);
          break;

        case "point":
          includePoint(entity.position);
          break;

        case "circle":
        case "arc":
          includePoint({
            x: entity.center.x - entity.radius,
            y: entity.center.y - entity.radius,
          });

          includePoint({
            x: entity.center.x + entity.radius,
            y: entity.center.y + entity.radius,
          });
          break;

        case "text":
          this.calculateTextBoundaryPoints(entity).forEach(includePoint);
          break;
      }
    }

    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxY)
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
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(maxX - minX, 1),
      height: Math.max(maxY - minY, 1),
    };
  }

  private resolveLineStyle(
    source: EntityLineStyleSource,
    layerName: string,
    sourceDrawing: IDxf,
    inheritedLineStyle: CadEntityLineStyle | null,
  ): CadEntityLineStyle {
    const requestedName = source.lineType?.trim() || "BYLAYER";
    const normalizedRequestedName = requestedName.toUpperCase();

    const name = this.resolveLineTypeName(
      normalizedRequestedName,
      layerName,
      sourceDrawing,
      inheritedLineStyle,
    );

    const pattern =
      normalizedRequestedName === "BYBLOCK" && inheritedLineStyle
        ? [...inheritedLineStyle.pattern]
        : this.resolveLineTypePattern(name, sourceDrawing);

    const entityScale = this.positiveNumber(source.lineTypeScale, 1);
    const headerScale = this.positiveNumber(
      typeof sourceDrawing.header?.["$LTSCALE"] === "number"
        ? sourceDrawing.header["$LTSCALE"]
        : undefined,
      1,
    );

    return {
      name,
      pattern,
      scale: entityScale * headerScale,
      lineWeight: this.resolveLineWeight(
        source.lineweight,
        layerName,
        sourceDrawing,
        inheritedLineStyle,
      ),
    };
  }

  private resolveLineTypeName(
    requestedName: string,
    layerName: string,
    sourceDrawing: IDxf,
    inheritedLineStyle: CadEntityLineStyle | null,
  ): string {
    if (requestedName === "BYBLOCK") {
      return inheritedLineStyle?.name ?? "CONTINUOUS";
    }

    if (requestedName !== "BYLAYER") {
      return requestedName || "CONTINUOUS";
    }

    const sourceLayer = this.findSourceLayer(sourceDrawing, layerName);
    const layerLineType = sourceLayer?.lineType?.trim().toUpperCase();

    if (
      !layerLineType ||
      layerLineType === "BYLAYER" ||
      layerLineType === "BYBLOCK"
    ) {
      return "CONTINUOUS";
    }

    return layerLineType;
  }

  private resolveLineTypePattern(
    lineTypeName: string,
    sourceDrawing: IDxf,
  ): number[] {
    const normalizedName = lineTypeName.trim().toUpperCase();
    const lineTypes = sourceDrawing.tables?.lineType?.lineTypes ?? {};

    const matchingName = Object.keys(lineTypes).find(
      (name) => name.trim().toUpperCase() === normalizedName,
    );

    if (matchingName) {
      const sourcePattern = lineTypes[matchingName]?.pattern ?? [];
      const parsedPattern = sourcePattern
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value));

      if (parsedPattern.length > 0) {
        return parsedPattern;
      }
    }

    const fallbackPatterns: Readonly<Record<string, readonly number[]>> = {
      DASHED: [0.5, -0.25],
      DASHED2: [0.25, -0.125],
      DASHEDX2: [1, -0.5],
      HIDDEN: [0.25, -0.125],
      HIDDEN2: [0.125, -0.0625],
      HIDDENX2: [0.5, -0.25],
      CENTER: [1.25, -0.25, 0.25, -0.25],
      CENTER2: [0.625, -0.125, 0.125, -0.125],
      CENTERX2: [2.5, -0.5, 0.5, -0.5],
      PHANTOM: [1.25, -0.25, 0.25, -0.25, 0.25, -0.25],
      DOT: [0, -0.25],
      DASHDOT: [0.5, -0.25, 0, -0.25],
      DIVIDE: [0.5, -0.25, 0, -0.25, 0, -0.25],
      BORDER: [0.5, -0.25, 0.5, -0.25, 0, -0.25],
    };

    return [...(fallbackPatterns[normalizedName] ?? [])];
  }

  private resolveLineWeight(
    sourceLineWeight: number | undefined,
    layerName: string,
    sourceDrawing: IDxf,
    inheritedLineStyle: CadEntityLineStyle | null,
  ): number {
    if (sourceLineWeight === -1) {
      return inheritedLineStyle?.lineWeight ?? DEFAULT_LINE_WEIGHT_MM;
    }

    if (sourceLineWeight === -3) {
      return DEFAULT_LINE_WEIGHT_MM;
    }

    if (sourceLineWeight === undefined || sourceLineWeight === -2) {
      const layerLineWeight = this.findSourceLayer(
        sourceDrawing,
        layerName,
      )?.lineweight;

      if (Number.isFinite(layerLineWeight) && Number(layerLineWeight) >= 0) {
        return Number(layerLineWeight) / 100;
      }

      return DEFAULT_LINE_WEIGHT_MM;
    }

    if (Number.isFinite(sourceLineWeight) && sourceLineWeight >= 0) {
      return sourceLineWeight / 100;
    }

    return DEFAULT_LINE_WEIGHT_MM;
  }

  private findSourceLayer(
    sourceDrawing: IDxf,
    layerName: string,
  ): DxfLayerWithLineStyle | null {
    const sourceLayers = sourceDrawing.tables?.layer?.layers ?? {};
    const directLayer = sourceLayers[layerName];

    if (directLayer) {
      return directLayer as DxfLayerWithLineStyle;
    }

    const normalizedLayerName = layerName.trim().toUpperCase();
    const matchingLayerName = Object.keys(sourceLayers).find(
      (name) => name.trim().toUpperCase() === normalizedLayerName,
    );

    return matchingLayerName
      ? (sourceLayers[matchingLayerName] as DxfLayerWithLineStyle)
      : null;
  }

  private resolveColor(
    entity: IEntity,
    layerName: string,
    sourceDrawing: IDxf,
    inheritedColor: string | null = null,
  ): string {
    if (entity.colorIndex === 0 && inheritedColor) {
      return inheritedColor;
    }

    const sourceLayer = sourceDrawing.tables?.layer?.layers?.[layerName];

    const numericColor = entity.color ?? sourceLayer?.color;

    if (Number.isFinite(numericColor)) {
      const rgbColor = Math.abs(numericColor) & 0xffffff;

      if (rgbColor !== 0) {
        return `#${rgbColor.toString(16).padStart(6, "0")}`;
      }
    }

    return this.getFallbackColor(layerName);
  }

  private resolveRawAttributeColor(
    attribute: RawAttribute,
    layerName: string,
    sourceDrawing: IDxf,
    inheritedColor: string,
  ): string {
    if (attribute.colorIndex === 0) {
      return inheritedColor;
    }

    if (Number.isFinite(attribute.trueColor)) {
      const rgbColor = Math.abs(Number(attribute.trueColor)) & 0xffffff;

      if (rgbColor !== 0) {
        return `#${rgbColor.toString(16).padStart(6, "0")}`;
      }
    }

    const sourceLayer = sourceDrawing.tables?.layer?.layers?.[layerName];

    if (Number.isFinite(sourceLayer?.color)) {
      const rgbColor = Math.abs(Number(sourceLayer.color)) & 0xffffff;

      if (rgbColor !== 0) {
        return `#${rgbColor.toString(16).padStart(6, "0")}`;
      }
    }

    return this.getFallbackColor(layerName);
  }

  private getFallbackColor(layerName: string): string {
    let hash = 0;

    for (const character of layerName) {
      hash = (hash * 31 + character.charCodeAt(0)) | 0;
    }

    return this.fallbackColors[Math.abs(hash) % this.fallbackColors.length];
  }

  private toCadPoint(point: IPoint): CadPoint {
    return {
      x: point.x,
      y: point.y,
    };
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
  ): CadTextLayout | null {
    const horizontalCode = Math.trunc(horizontalJustification);
    const verticalCode = Math.trunc(verticalJustification);
    const safeHeight = this.positiveNumber(height, 10);
    const safeWidthFactor = this.positiveNumber(widthFactor, 1);

    if (
      (horizontalCode === 3 || horizontalCode === 5) &&
      startPoint &&
      alignmentPoint
    ) {
      const deltaX = alignmentPoint.x - startPoint.x;
      const deltaY = alignmentPoint.y - startPoint.y;
      const targetWidth = Math.hypot(deltaX, deltaY);
      const estimatedWidth = this.estimateTextLineWidth(
        text,
        safeHeight,
        safeWidthFactor,
      );

      if (targetWidth > VECTOR_EPSILON && estimatedWidth > VECTOR_EPSILON) {
        const fitScale = targetWidth / estimatedWidth;

        return {
          position: {
            x: (startPoint.x + alignmentPoint.x) / 2,
            y: (startPoint.y + alignmentPoint.y) / 2,
          },
          height: horizontalCode === 3 ? safeHeight * fitScale : safeHeight,
          rotation: this.normalizeDegrees(
            (Math.atan2(deltaY, deltaX) * 180) / Math.PI,
          ),
          horizontalAlignment: "center",
          verticalAlignment: "baseline",
          widthFactor:
            horizontalCode === 3 ? safeWidthFactor : safeWidthFactor * fitScale,
        };
      }
    }

    const usesAlignmentPoint =
      horizontalJustification !== 0 || verticalJustification !== 0;
    const position =
      usesAlignmentPoint && alignmentPoint
        ? alignmentPoint
        : (startPoint ?? alignmentPoint);

    if (!position) {
      return null;
    }

    const horizontalAlignment: CadTextHorizontalAlignment =
      horizontalCode === 1 || horizontalCode === 4
        ? "center"
        : horizontalCode === 2
          ? "right"
          : "left";

    const verticalAlignment: CadTextVerticalAlignment =
      horizontalCode === 4 && verticalCode === 0
        ? "middle"
        : verticalCode === 1
          ? "bottom"
          : verticalCode === 2
            ? "middle"
            : verticalCode === 3
              ? "top"
              : "baseline";

    return {
      position,
      height: safeHeight,
      rotation: this.normalizeDegrees(rotation),
      horizontalAlignment,
      verticalAlignment,
      widthFactor: safeWidthFactor,
    };
  }

  private resolveMTextAttachment(attachmentPoint: number): {
    horizontalAlignment: CadTextHorizontalAlignment;
    verticalAlignment: CadTextVerticalAlignment;
  } {
    const normalizedAttachment = Math.min(
      Math.max(Math.trunc(attachmentPoint), 1),
      9,
    );
    const column = (normalizedAttachment - 1) % 3;
    const row = Math.floor((normalizedAttachment - 1) / 3);

    return {
      horizontalAlignment:
        column === 1 ? "center" : column === 2 ? "right" : "left",
      verticalAlignment: row === 0 ? "top" : row === 1 ? "middle" : "bottom",
    };
  }

  private resolveMTextRotation(
    text: IMtextEntity,
    rawMetadata: RawTextMetadata | undefined,
  ): number {
    const rawDirection = rawMetadata?.directionVector;

    if (
      rawMetadata?.lastOrientationSource === "direction" &&
      rawDirection &&
      Math.hypot(rawDirection.x, rawDirection.y) > VECTOR_EPSILON
    ) {
      return this.normalizeDegrees(
        (Math.atan2(rawDirection.y, rawDirection.x) * 180) / Math.PI,
      );
    }

    if (
      rawMetadata?.lastOrientationSource === "rotation" &&
      Number.isFinite(rawMetadata.rotationValue)
    ) {
      return this.normalizeDegrees(
        (Number(rawMetadata.rotationValue) * 180) / Math.PI,
      );
    }

    if (
      text.directionVector &&
      Math.hypot(text.directionVector.x, text.directionVector.y) >
        VECTOR_EPSILON
    ) {
      return this.normalizeDegrees(
        (Math.atan2(text.directionVector.y, text.directionVector.x) * 180) /
          Math.PI,
      );
    }

    const rotationRadians = Number.isFinite(text.rotation)
      ? Number(text.rotation)
      : Number(rawMetadata?.rotationValue ?? 0);

    return this.normalizeDegrees((rotationRadians * 180) / Math.PI);
  }

  private resolveMTextDrawingDirection(
    value: number | undefined,
  ): CadTextDrawingDirection {
    return value === 3
      ? "top-to-bottom"
      : value === 5
        ? "by-style"
        : "left-to-right";
  }

  private resolveMTextBackground(
    rawMetadata: RawTextMetadata | undefined,
  ): CadTextBackgroundFill {
    const mode = Math.trunc(rawMetadata?.backgroundMode ?? 0);
    const enabled = (mode & 1) !== 0 || (mode & 2) !== 0;
    const useDrawingBackground = (mode & 2) !== 0;

    return {
      enabled,
      useDrawingBackground,
      color: useDrawingBackground
        ? null
        : this.resolveRawTextBackgroundColor(rawMetadata),
      scale: this.clampNumber(rawMetadata?.backgroundScale ?? 1.5, 1, 5),
    };
  }

  private createDisabledTextBackground(): CadTextBackgroundFill {
    return {
      enabled: false,
      useDrawingBackground: false,
      color: null,
      scale: 1,
    };
  }

  private resolveRawTextBackgroundColor(
    rawMetadata: RawTextMetadata | undefined,
  ): string | null {
    if (Number.isFinite(rawMetadata?.backgroundTrueColor)) {
      const rgbColor =
        Math.abs(Number(rawMetadata?.backgroundTrueColor)) & 0xffffff;

      if (rgbColor !== 0) {
        return `#${rgbColor.toString(16).padStart(6, "0")}`;
      }
    }

    const commonAciColors: Record<number, string> = {
      1: "#ff0000",
      2: "#ffff00",
      3: "#00ff00",
      4: "#00ffff",
      5: "#0000ff",
      6: "#ff00ff",
      7: "#ffffff",
    };

    const colorIndex = Math.abs(
      Math.trunc(rawMetadata?.backgroundColorIndex ?? 0),
    );

    return commonAciColors[colorIndex] ?? null;
  }

  private wrapTextLines(
    text: string,
    referenceWidth: number | null,
    height: number,
    widthFactor: number,
  ): string[] {
    const paragraphs = text.split("\n");

    if (!referenceWidth || referenceWidth <= 0) {
      return paragraphs.length > 0 ? paragraphs : [""];
    }

    const averageCharacterWidth = Math.max(
      height * 0.6 * widthFactor,
      0.000001,
    );
    const maximumCharacters = Math.max(
      1,
      Math.floor(referenceWidth / averageCharacterWidth),
    );
    const result: string[] = [];

    for (const paragraph of paragraphs) {
      if (!paragraph) {
        result.push("");
        continue;
      }

      const words = paragraph.split(/\s+/).filter(Boolean);
      let currentLine = "";

      for (const word of words) {
        if (word.length > maximumCharacters) {
          if (currentLine) {
            result.push(currentLine);
            currentLine = "";
          }

          for (let index = 0; index < word.length; index += maximumCharacters) {
            const chunk = word.slice(index, index + maximumCharacters);

            if (
              chunk.length === maximumCharacters ||
              index + maximumCharacters < word.length
            ) {
              result.push(chunk);
            } else {
              currentLine = chunk;
            }
          }

          continue;
        }

        const candidate = currentLine ? `${currentLine} ${word}` : word;

        if (candidate.length <= maximumCharacters) {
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

  private estimateTextLineWidth(
    text: string,
    height: number,
    widthFactor: number,
  ): number {
    return Math.max(text.length, 1) * height * 0.6 * widthFactor;
  }

  private calculateTextBoundaryPoints(entity: CadTextEntity): CadPoint[] {
    const lines = entity.lines?.length ? entity.lines : entity.text.split("\n");
    const height = this.positiveNumber(entity.height, 10);
    const widthFactor = this.positiveNumber(entity.widthFactor, 1);
    const lineSpacing =
      height * 1.66 * this.clampNumber(entity.lineSpacingFactor ?? 1, 0.25, 4);
    const contentWidth = Math.max(
      ...lines.map((line) =>
        this.estimateTextLineWidth(line, height, widthFactor),
      ),
      height * 0.2,
    );
    const blockHeight = height + Math.max(lines.length - 1, 0) * lineSpacing;
    const horizontalAlignment = entity.horizontalAlignment ?? "left";
    const verticalAlignment = entity.verticalAlignment ?? "baseline";

    let minX = 0;
    let maxX = contentWidth;

    if (horizontalAlignment === "center") {
      minX = -contentWidth / 2;
      maxX = contentWidth / 2;
    } else if (horizontalAlignment === "right") {
      minX = -contentWidth;
      maxX = 0;
    }

    let minY = -height * 0.8;
    let maxY = blockHeight - height * 0.8;

    if (verticalAlignment === "top") {
      minY = 0;
      maxY = blockHeight;
    } else if (verticalAlignment === "middle") {
      minY = -blockHeight / 2;
      maxY = blockHeight / 2;
    } else if (verticalAlignment === "bottom") {
      minY = -blockHeight;
      maxY = 0;
    }

    const backgroundScale = entity.backgroundFill?.enabled
      ? this.clampNumber(entity.backgroundFill.scale, 1, 5)
      : 1;
    const padding = ((backgroundScale - 1) * height) / 2;

    minX -= padding;
    maxX += padding;
    minY -= padding;
    maxY += padding;

    const rotationRadians = (entity.rotation * Math.PI) / 180;
    const cosRotation = Math.cos(rotationRadians);
    const sinRotation = Math.sin(rotationRadians);
    const obliqueTangent = Math.tan(
      ((entity.obliqueAngle ?? 0) * Math.PI) / 180,
    );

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
        x: entity.position.x + obliqueX * cosRotation + mirroredY * sinRotation,
        y: entity.position.y + obliqueX * sinRotation - mirroredY * cosRotation,
      };
    });
  }

  private normalizeHandle(value: string | number | null | undefined): string {
    return value === null || value === undefined
      ? ""
      : String(value).trim().toUpperCase();
  }

  private normalizeAttributeTag(value: string | undefined): string {
    return (value ?? "").trim().toUpperCase();
  }

  private createInsertSignature(
    blockName: string | undefined,
    position: CadPoint | null | undefined,
  ): string {
    const normalizedBlockName = this.normalizeAttributeTag(blockName);

    if (
      !normalizedBlockName ||
      !position ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y)
    ) {
      return "";
    }

    return `${normalizedBlockName}|${Number(position.x)}|${Number(position.y)}`;
  }

  private createFacePoints(
    sourcePoints: Array<IPoint | undefined> | undefined,
    reverseLastTwo: boolean,
  ): CadPoint[] {
    const points = sourcePoints ?? [];

    const orderedPoints =
      reverseLastTwo && points.length >= 4
        ? [points[0], points[1], points[3], points[2]]
        : points;

    const result: CadPoint[] = [];

    for (const point of orderedPoints) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        continue;
      }

      const cadPoint = this.toCadPoint(point);
      const previousPoint = result[result.length - 1];

      if (previousPoint && this.areSamePoints(previousPoint, cadPoint)) {
        continue;
      }

      result.push(cadPoint);
    }

    if (
      result.length > 2 &&
      this.areSamePoints(result[0], result[result.length - 1])
    ) {
      result.pop();
    }

    return result;
  }

  private areSamePoints(first: CadPoint, second: CadPoint): boolean {
    const tolerance = 0.000000001;

    return (
      Math.abs(first.x - second.x) <= tolerance &&
      Math.abs(first.y - second.y) <= tolerance
    );
  }

  private sampleEllipse(
    center: CadPoint,
    majorAxisVector: CadPoint,
    axisRatio: number,
    startParameter: number | undefined,
    endParameter: number | undefined,
  ): { points: CadPoint[]; closed: boolean } {
    const majorRadius = Math.hypot(majorAxisVector.x, majorAxisVector.y);

    if (majorRadius < 0.000001) {
      return {
        points: [],
        closed: false,
      };
    }

    const start = Number.isFinite(startParameter) ? Number(startParameter) : 0;
    const end = Number.isFinite(endParameter)
      ? Number(endParameter)
      : Math.PI * 2;

    let sweep = end - start;

    while (sweep <= 0) {
      sweep += Math.PI * 2;
    }

    sweep = Math.min(sweep, Math.PI * 2);

    const closed = Math.abs(sweep - Math.PI * 2) < 0.000001;

    const segmentCount = Math.min(
      256,
      Math.max(24, Math.ceil(96 * (sweep / (Math.PI * 2)))),
    );

    const pointCount = closed ? segmentCount : segmentCount + 1;
    const points: CadPoint[] = [];

    const minorAxisVector = {
      x: -majorAxisVector.y * axisRatio,
      y: majorAxisVector.x * axisRatio,
    };

    for (let index = 0; index < pointCount; index += 1) {
      const parameter = start + sweep * (index / segmentCount);

      const cosParameter = Math.cos(parameter);
      const sinParameter = Math.sin(parameter);

      points.push({
        x:
          center.x +
          majorAxisVector.x * cosParameter +
          minorAxisVector.x * sinParameter,
        y:
          center.y +
          majorAxisVector.y * cosParameter +
          minorAxisVector.y * sinParameter,
      });
    }

    return {
      points,
      closed,
    };
  }

  private prepareSplineKnots(
    sourceKnots: number[] | undefined,
    controlPointCount: number,
    degree: number,
  ): number[] {
    const requiredKnotCount = controlPointCount + degree + 1;

    const validSourceKnots = (sourceKnots ?? []).filter((value) =>
      Number.isFinite(value),
    );

    const hasEnoughKnots = validSourceKnots.length >= requiredKnotCount;

    const isNonDecreasing = validSourceKnots.every(
      (value, index) => index === 0 || value >= validSourceKnots[index - 1],
    );

    if (hasEnoughKnots && isNonDecreasing) {
      return validSourceKnots.slice(0, requiredKnotCount);
    }

    const knots: number[] = [];

    for (let index = 0; index < requiredKnotCount; index += 1) {
      if (index <= degree) {
        knots.push(0);
        continue;
      }

      if (index >= controlPointCount) {
        knots.push(1);
        continue;
      }

      knots.push((index - degree) / (controlPointCount - degree));
    }

    return knots;
  }

  private sampleSpline(
    controlPoints: CadPoint[],
    degree: number,
    knots: number[],
    closed: boolean,
  ): CadPoint[] {
    const startParameter = knots[degree];
    const endParameter = knots[controlPoints.length];

    if (
      !Number.isFinite(startParameter) ||
      !Number.isFinite(endParameter) ||
      endParameter <= startParameter
    ) {
      return [...controlPoints];
    }

    const segmentCount = Math.min(512, Math.max(32, controlPoints.length * 12));
    const pointCount = closed ? segmentCount : segmentCount + 1;
    const points: CadPoint[] = [];

    for (let index = 0; index < pointCount; index += 1) {
      const ratio = index / segmentCount;
      const parameter =
        startParameter + (endParameter - startParameter) * ratio;

      points.push(
        this.evaluateSplinePoint(controlPoints, degree, knots, parameter),
      );
    }

    return points.filter(
      (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
    );
  }

  private evaluateSplinePoint(
    controlPoints: CadPoint[],
    degree: number,
    knots: number[],
    parameter: number,
  ): CadPoint {
    const controlPointCount = controlPoints.length;
    const endParameter = knots[controlPointCount];

    let span = degree;

    if (parameter >= endParameter) {
      span = controlPointCount - 1;
    } else {
      for (let index = degree; index < controlPointCount; index += 1) {
        if (parameter >= knots[index] && parameter < knots[index + 1]) {
          span = index;
          break;
        }
      }
    }

    const workingPoints: CadPoint[] = [];

    for (let index = 0; index <= degree; index += 1) {
      const controlPoint = controlPoints[span - degree + index];

      workingPoints.push({
        x: controlPoint.x,
        y: controlPoint.y,
      });
    }

    for (let level = 1; level <= degree; level += 1) {
      for (let index = degree; index >= level; index -= 1) {
        const knotIndex = span - degree + index;

        const denominator =
          knots[knotIndex + degree - level + 1] - knots[knotIndex];

        const alpha =
          Math.abs(denominator) < 0.000001
            ? 0
            : (parameter - knots[knotIndex]) / denominator;

        workingPoints[index] = {
          x:
            (1 - alpha) * workingPoints[index - 1].x +
            alpha * workingPoints[index].x,
          y:
            (1 - alpha) * workingPoints[index - 1].y +
            alpha * workingPoints[index].y,
        };
      }
    }

    return workingPoints[degree];
  }

  private positiveNumber(value: number | undefined, fallback: number): number {
    return Number.isFinite(value) && Number(value) > 0
      ? Number(value)
      : fallback;
  }

  private clampNumber(value: number, minimum: number, maximum: number): number {
    const finiteValue = Number.isFinite(value) ? Number(value) : minimum;

    return Math.min(Math.max(finiteValue, minimum), maximum);
  }

  private cleanText(value: string | undefined): string {
    const literalBackslash = "\u{e000}";
    const literalOpenBrace = "\u{e001}";
    const literalCloseBrace = "\u{e002}";

    return (value ?? "")
      .replace(/\\\\/g, literalBackslash)
      .replace(/\\\{/g, literalOpenBrace)
      .replace(/\\\}/g, literalCloseBrace)
      .replace(/\\U\+([0-9a-f]{4,6})/gi, (_match, hexadecimal: string) => {
        const codePoint = Number.parseInt(hexadecimal, 16);

        return Number.isFinite(codePoint) && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : "";
      })
      .replace(/%%[dD]/g, "°")
      .replace(/%%[pP]/g, "±")
      .replace(/%%[cC]/g, "Ø")
      .replace(/%%(\d{3})/g, (_match, decimal: string) =>
        String.fromCharCode(Number.parseInt(decimal, 10)),
      )
      .replace(/%%[uUoO]/g, "")
      .replace(/\\S([^;]*);/gi, (_match, stackedText: string) =>
        this.decodeStackedText(stackedText),
      )
      .replace(/\\P/g, "\n")
      .replace(/\\X/g, "\n")
      .replace(/\\~/g, "\u00a0")
      .replace(/\\(?:A|C|c|F|f|H|Q|T|W|p)[^;]*;/g, "")
      .replace(/\\[LlOoKk]/g, "")
      .replace(/[{}]/g, "")
      .replaceAll(literalOpenBrace, "{")
      .replaceAll(literalCloseBrace, "}")
      .replaceAll(literalBackslash, "\\")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .trim();
  }

  private decodeStackedText(value: string): string {
    const separatorIndex = value.search(/[\^#/]/);

    if (separatorIndex < 0) {
      return value;
    }

    const upper = value.slice(0, separatorIndex);
    const lower = value.slice(separatorIndex + 1);

    if (!upper) {
      return lower;
    }

    if (!lower) {
      return upper;
    }

    return `${upper}/${lower}`;
  }
}
