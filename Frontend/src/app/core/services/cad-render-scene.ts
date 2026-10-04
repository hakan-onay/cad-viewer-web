import type {
  CadArcEntity,
  CadBounds,
  CadDrawing,
  CadDrawingEntity,
  CadPreparedFillBatch,
  CadPreparedRenderScene,
  CadPreparedStrokeBatch,
  CadPoint,
  CadSplineEntity,
} from "../models/cad-drawing";

interface MutableStrokeBatch extends Omit<CadPreparedStrokeBatch, "path"> {
  commands: string[];
  characterCount: number;
}

interface MutableFillBatch extends Omit<CadPreparedFillBatch, "path"> {
  commands: string[];
  characterCount: number;
}

const MAX_BATCH_ENTITIES = 6_000;
const MAX_BATCH_CHARACTERS = 320_000;
const CANVAS_BACKGROUND_COLOR = "#07101e";
const SPATIAL_DIVISIONS = 14;

/**
 * Büyük sahneyi Worker içinde kompakt SVG path gruplarına çevirir. Fonksiyon
 * Angular'a ve DOM'a bağlı değildir; bu sayede yüz binlerce geometri nesnesi
 * ana iş parçacığına structured-clone ile taşınmadan önce serbest bırakılabilir.
 */
export class CadRenderSceneBuilder {
  private readonly strokeGroups = new Map<string, MutableStrokeBatch[]>();
  private readonly fillGroups = new Map<string, MutableFillBatch[]>();
  private readonly maskGroups = new Map<string, MutableFillBatch[]>();
  private readonly detailEntities: CadDrawingEntity[] = [];
  private batchedEntityCount = 0;
  private entityCount = 0;

  constructor(private readonly spatialCellSize = Number.POSITIVE_INFINITY) {}

  add(entity: CadDrawingEntity): void {
    this.entityCount += 1;

    if (entity.type === "hatch" && entity.isWipeout) {
      const mask = fillEntityPath(entity);

      if (mask) {
        const maskEntity: CadDrawingEntity = {
          ...entity,
          color: CANVAS_BACKGROUND_COLOR,
        };
        const key = [
          entity.layerName,
          CANVAS_BACKGROUND_COLOR,
          mask.fillRule,
          spatialBatchKey(entityBounds(entity), this.spatialCellSize),
        ].join("\u0000");
        appendFillBatch(
          this.maskGroups,
          key,
          maskEntity,
          mask,
          entityBounds(entity),
        );
        this.batchedEntityCount += 1;
        return;
      }
    }

    const strokePath = cadEntityStrokePath(entity);

    if (strokePath) {
      const strokeWidth = resolveStrokeWidth(entity);
      const dashArray = resolveDashArray(entity);
      const key = [
        entity.layerName,
        entity.color,
        formatNumber(strokeWidth),
        dashArray ?? "",
        spatialBatchKey(entityBounds(entity), this.spatialCellSize),
      ].join("\u0000");

      appendStrokeBatch(
        this.strokeGroups,
        key,
        entity,
        strokePath,
        strokeWidth,
        dashArray,
        entityBounds(entity),
      );
      this.batchedEntityCount += 1;
      return;
    }

    const fill = fillEntityPath(entity);

    if (fill) {
      const patternKey = fill.pattern
        ? `${fill.pattern.name}\u0000${formatNumber(fill.pattern.angle)}\u0000${formatNumber(
            fill.pattern.scale,
          )}`
        : "";
      const key = [
        entity.layerName,
        entity.color,
        fill.fillRule,
        patternKey,
        spatialBatchKey(entityBounds(entity), this.spatialCellSize),
      ].join("\u0000");

      appendFillBatch(this.fillGroups, key, entity, fill, entityBounds(entity));
      this.batchedEntityCount += 1;
      return;
    }

    this.detailEntities.push(entity);
  }

  finish(sourceEntityCount = this.entityCount): CadPreparedRenderScene {
    return {
      strokeBatches: [...this.strokeGroups.values()].flatMap((batches) =>
        batches.map<CadPreparedStrokeBatch>(
          ({ commands, characterCount: _count, ...batch }) => ({
            ...batch,
            path: commands.join(" "),
          }),
        ),
      ),
      fillBatches: [...this.fillGroups.values()].flatMap((batches) =>
        batches.map<CadPreparedFillBatch>(
          ({ commands, characterCount: _count, ...batch }) => ({
            ...batch,
            path: commands.join(" "),
          }),
        ),
      ),
      maskBatches: [...this.maskGroups.values()].flatMap((batches) =>
        batches.map<CadPreparedFillBatch>(
          ({ commands, characterCount: _count, ...batch }) => ({
            ...batch,
            path: commands.join(" "),
          }),
        ),
      ),
      detailEntities: this.detailEntities,
      batchedEntityCount: this.batchedEntityCount,
      sourceEntityCount,
    };
  }
}

export function buildCadPreparedRenderScene(
  drawing: CadDrawing,
): CadPreparedRenderScene {
  const builder = new CadRenderSceneBuilder(
    resolveSpatialCellSize(drawing.bounds),
  );

  for (const entity of drawing.entities) {
    builder.add(entity);
  }

  return builder.finish(drawing.totalEntityCount ?? drawing.entities.length);
}

export function resolveSpatialCellSize(bounds: CadBounds): number {
  const longestSide = Math.max(bounds.width, bounds.height, 1);
  return longestSide / SPATIAL_DIVISIONS;
}

function spatialBatchKey(
  bounds: CadBounds | undefined,
  cellSize: number,
): string {
  if (!bounds || !Number.isFinite(cellSize) || cellSize <= 0) return "all";

  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return `${Math.floor(centerX / cellSize)}:${Math.floor(centerY / cellSize)}`;
}

function appendStrokeBatch(
  groups: Map<string, MutableStrokeBatch[]>,
  key: string,
  entity: CadDrawingEntity,
  path: string,
  strokeWidth: number,
  dashArray: string | null,
  bounds: CadBounds | undefined,
): void {
  const candidates = groups.get(key) ?? [];
  let batch = candidates[candidates.length - 1];

  if (
    !batch ||
    batch.entityCount >= MAX_BATCH_ENTITIES ||
    batch.characterCount + path.length > MAX_BATCH_CHARACTERS
  ) {
    batch = {
      id: `cad-stroke-${groups.size}-${candidates.length}`,
      layerName: entity.layerName,
      color: entity.color,
      strokeWidth,
      dashArray,
      commands: [],
      characterCount: 0,
      entityCount: 0,
      bounds,
    };
    candidates.push(batch);
    groups.set(key, candidates);
  }

  batch.bounds = expandBounds(batch.bounds, bounds);

  batch.commands.push(path);
  batch.characterCount += path.length + 1;
  batch.entityCount += 1;
}

function appendFillBatch(
  groups: Map<string, MutableFillBatch[]>,
  key: string,
  entity: CadDrawingEntity,
  fill: {
    path: string;
    fillRule: "nonzero" | "evenodd";
    pattern?: CadPreparedFillBatch["pattern"];
  },
  bounds: CadBounds | undefined,
): void {
  const candidates = groups.get(key) ?? [];
  let batch = candidates[candidates.length - 1];

  if (
    !batch ||
    batch.entityCount >= MAX_BATCH_ENTITIES ||
    batch.characterCount + fill.path.length > MAX_BATCH_CHARACTERS
  ) {
    batch = {
      id: `cad-fill-${groups.size}-${candidates.length}`,
      layerName: entity.layerName,
      color: entity.color,
      fillRule: fill.fillRule,
      ...(fill.pattern ? { pattern: fill.pattern } : {}),
      commands: [],
      characterCount: 0,
      entityCount: 0,
      bounds,
    };
    candidates.push(batch);
    groups.set(key, candidates);
  }

  batch.bounds = expandBounds(batch.bounds, bounds);

  batch.commands.push(fill.path);
  batch.characterCount += fill.path.length + 1;
  batch.entityCount += 1;
}

export function cadEntityStrokePath(entity: CadDrawingEntity): string | null {
  switch (entity.type) {
    case "line":
      return `M${pointCommand(entity.start)}L${pointCommand(entity.end)}`;

    case "polyline":
      return entity.widthPolygons?.length
        ? null
        : pointChainPath(entity.points, entity.closed);

    case "circle": {
      const left = entity.center.x - entity.radius;
      const right = entity.center.x + entity.radius;
      const radius = formatNumber(entity.radius);
      const y = formatNumber(entity.center.y);

      return `M${formatNumber(left)},${y}A${radius},${radius},0,1,0,${formatNumber(
        right,
      )},${y}A${radius},${radius},0,1,0,${formatNumber(left)},${y}`;
    }

    case "arc":
      return arcPath(entity);

    case "ellipse":
      return pointChainPath(entity.points, entity.closed);

    case "spline":
      return splinePath(entity);

    default:
      return null;
  }
}

function splinePath(entity: CadSplineEntity): string | null {
  if (isCubicBezier(entity)) {
    const [start, firstControl, secondControl, end] = entity.controlPoints;
    return (
      `M${pointCommand(start)}C${pointCommand(firstControl)},` +
      `${pointCommand(secondControl)},${pointCommand(end)}${entity.closed ? "Z" : ""}`
    );
  }

  return pointChainPath(entity.points, entity.closed);
}

function isCubicBezier(entity: CadSplineEntity): boolean {
  if (entity.degree !== 3 || entity.controlPoints.length !== 4) {
    return false;
  }

  if (
    entity.weights.length > 0 &&
    entity.weights.some((weight) => Math.abs(weight - entity.weights[0]) > 1e-9)
  ) {
    return false;
  }

  if (entity.knots.length === 0) {
    return true;
  }

  if (entity.knots.length < 8) {
    return false;
  }

  const first = entity.knots[0];
  const last = entity.knots[entity.knots.length - 1];
  return (
    last > first &&
    entity.knots.slice(0, 4).every((value) => Math.abs(value - first) < 1e-9) &&
    entity.knots.slice(-4).every((value) => Math.abs(value - last) < 1e-9)
  );
}

function fillEntityPath(entity: CadDrawingEntity): {
  path: string;
  fillRule: "nonzero" | "evenodd";
  pattern?: CadPreparedFillBatch["pattern"];
} | null {
  if (entity.type === "polyline" && entity.widthPolygons?.length) {
    const path = entity.widthPolygons
      .filter((polygon) => polygon.length >= 3)
      .map((polygon) => pointChainPath(ensureCounterClockwise(polygon), true))
      .filter((value): value is string => value !== null)
      .join("");

    return path ? { path, fillRule: "nonzero" } : null;
  }

  if (entity.type !== "hatch") {
    return null;
  }

  const path = entity.loops
    .filter((loop) => loop.points.length >= 3)
    .map((loop) => pointChainPath(loop.points, true))
    .filter((value): value is string => value !== null)
    .join("");

  if (!path) {
    return null;
  }

  return {
    path,
    fillRule: "evenodd",
    ...(entity.solidFill
      ? {}
      : {
          pattern: {
            name: entity.patternName,
            angle: entity.patternAngle,
            scale: entity.patternScale,
          },
        }),
  };
}

function pointChainPath(
  points: readonly CadPoint[],
  closed: boolean,
): string | null {
  if (points.length < 2) {
    return null;
  }

  let path = `M${pointCommand(points[0])}`;

  for (let index = 1; index < points.length; index += 1) {
    path += `L${pointCommand(points[index])}`;
  }

  return closed ? `${path}Z` : path;
}

function arcPath(entity: CadArcEntity): string {
  const startX = entity.center.x + entity.radius * Math.cos(entity.startAngle);
  const startY = entity.center.y + entity.radius * Math.sin(entity.startAngle);
  const endX = entity.center.x + entity.radius * Math.cos(entity.endAngle);
  const endY = entity.center.y + entity.radius * Math.sin(entity.endAngle);
  let sweep = entity.endAngle - entity.startAngle;

  while (sweep <= 0) sweep += Math.PI * 2;

  const radius = formatNumber(entity.radius);

  return `M${formatNumber(startX)},${formatNumber(startY)}A${radius},${radius},0,${
    sweep > Math.PI ? 1 : 0
  },1,${formatNumber(endX)},${formatNumber(endY)}`;
}

function resolveStrokeWidth(entity: CadDrawingEntity): number {
  const lineWeight = Number.isFinite(entity.lineStyle.lineWeight)
    ? Math.max(entity.lineStyle.lineWeight, 0)
    : 0.25;

  return Math.min(Math.max(1 + lineWeight * 2.5, 1), 7);
}

function resolveDashArray(entity: CadDrawingEntity): string | null {
  if (entity.lineStyle.pattern.length === 0) {
    return null;
  }

  const displayScale = Math.min(
    Math.max(Math.abs(entity.lineStyle.scale) * 8, 0.5),
    64,
  );

  return entity.lineStyle.pattern
    .map((element) => {
      if (Math.abs(element) < 0.000001) return "0.01";

      return formatNumber(
        Math.min(
          Math.max(Math.abs(element) * displayScale, element < 0 ? 1 : 0.25),
          96,
        ),
      );
    })
    .join(" ");
}

function pointCommand(point: CadPoint): string {
  return `${formatNumber(point.x)},${formatNumber(point.y)}`;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }

  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function ensureCounterClockwise(
  points: readonly CadPoint[],
): readonly CadPoint[] {
  let doubledArea = 0;

  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    doubledArea += current.x * next.y - next.x * current.y;
  }

  return doubledArea < 0 ? [...points].reverse() : points;
}

function entityBounds(entity: CadDrawingEntity): CadBounds | undefined {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const includePoint = (point: CadPoint): void => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  };

  const includePoints = (points: readonly CadPoint[]): void => {
    for (const point of points) includePoint(point);
  };

  switch (entity.type) {
    case "line":
      includePoint(entity.start);
      includePoint(entity.end);
      break;
    case "polyline":
      includePoints(entity.points);
      for (const polygon of entity.widthPolygons ?? []) includePoints(polygon);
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
    case "ellipse":
      includePoints(entity.points);
      break;
    case "spline":
      includePoints(entity.points);
      includePoints(entity.controlPoints);
      break;
    case "hatch":
      for (const loop of entity.loops) includePoints(loop.points);
      break;
    default:
      return undefined;
  }

  return Number.isFinite(minX)
    ? { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
    : undefined;
}

function expandBounds(
  target: CadBounds | undefined,
  source: CadBounds | undefined,
): CadBounds | undefined {
  if (!source) return target;

  if (!target) {
    return { ...source };
  }

  target.minX = Math.min(target.minX, source.minX);
  target.minY = Math.min(target.minY, source.minY);
  target.maxX = Math.max(target.maxX, source.maxX);
  target.maxY = Math.max(target.maxY, source.maxY);
  target.width = target.maxX - target.minX;
  target.height = target.maxY - target.minY;
  return target;
}
