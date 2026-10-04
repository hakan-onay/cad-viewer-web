import { Injectable } from "@angular/core";

import type {
  CadArcEntity,
  CadBounds,
  CadDrawing,
  CadDrawingEntity,
  CadPreparedFillBatch,
  CadPreparedStrokeBatch,
  CadPoint,
} from "../models/cad-drawing";
import {
  buildCadPreparedRenderScene,
  cadEntityStrokePath,
} from "./cad-render-scene";

export type CadStrokeBatch = CadPreparedStrokeBatch;

interface IndexedEntity {
  entity: CadDrawingEntity;
  bounds: CadBounds;
  order: number;
}

interface CadHitIndex {
  cellSize: number;
  cells: ReadonlyMap<string, readonly IndexedEntity[]>;
  globalEntries: readonly IndexedEntity[];
}

export interface CadOptimizedScene {
  batches: readonly CadStrokeBatch[];
  fillBatches: readonly CadPreparedFillBatch[];
  maskBatches: readonly CadPreparedFillBatch[];
  detailEntities: readonly CadDrawingEntity[];
  batchedEntityCount: number;
  sourceEntityCount: number;
  hitIndex: CadHitIndex;
  detailIndex: CadHitIndex;
}

interface MutableBatch {
  id: string;
  layerName: string;
  color: string;
  strokeWidth: number;
  dashArray: string | null;
  commands: string[];
  characterCount: number;
  entityCount: number;
}

const MAX_BATCH_ENTITIES = 4_000;
const MAX_BATCH_CHARACTERS = 240_000;
const MAX_INDEX_CELLS_PER_ENTITY = 144;
const MIN_INDEX_DIVISIONS = 32;
const MAX_INDEX_DIVISIONS = 160;
const EPSILON = 1e-9;

/**
 * Büyük CAD dosyalarındaki binlerce SVG öğesini, görsel niteliği değiştirmeden
 * az sayıda SVG path öğesine birleştirir. Metin, hatch, nokta ve geniş
 * polyline gibi özel çizim gerektiren öğeler bağımsız kalır.
 */
@Injectable({ providedIn: "root" })
export class CadRenderOptimizerService {
  private readonly sceneCache = new WeakMap<CadDrawing, CadOptimizedScene>();

  buildScene(drawing: CadDrawing): CadOptimizedScene {
    const cached = this.sceneCache.get(drawing);

    if (cached) {
      return cached;
    }

    const prepared =
      drawing.preparedRenderScene ?? buildCadPreparedRenderScene(drawing);
    const indexedEntities: IndexedEntity[] = [];

    // Worker hazırlanmış sahnede yüz binlerce kaynak nesne bilinçli olarak
    // bırakılmaz. Küçük/orta çizimlerde seçim için tam hit index korunur.
    if (!drawing.preparedRenderScene) {
      for (const [order, entity] of drawing.entities.entries()) {
        if (this.batchablePath(entity)) {
          const bounds = entityBounds(entity);

          if (bounds) {
            indexedEntities.push({ entity, bounds, order });
          }
        }
      }
    }

    const detailEntries = prepared.detailEntities.flatMap((entity, order) => {
      const bounds = entityBounds(entity);
      return bounds ? [{ entity, bounds, order }] : [];
    });

    const scene: CadOptimizedScene = {
      batches: prepared.strokeBatches,
      fillBatches: prepared.fillBatches,
      maskBatches: prepared.maskBatches ?? [],
      detailEntities: prepared.detailEntities,
      batchedEntityCount: prepared.batchedEntityCount,
      sourceEntityCount: prepared.sourceEntityCount,
      hitIndex: buildHitIndex(indexedEntities, drawing.bounds),
      detailIndex: buildHitIndex(detailEntries, drawing.bounds),
    };

    this.sceneCache.set(drawing, scene);

    return scene;
  }

  entityPath(entity: CadDrawingEntity): string | null {
    return this.batchablePath(entity);
  }

  findNearestEntity(
    scene: CadOptimizedScene,
    point: CadPoint,
    tolerance: number,
    isLayerVisible: (layerName: string) => boolean,
  ): CadDrawingEntity | null {
    const safeTolerance = Math.max(Math.abs(tolerance), EPSILON);
    const index = scene.hitIndex;
    const minimumColumn = Math.floor(
      (point.x - safeTolerance) / index.cellSize,
    );
    const maximumColumn = Math.floor(
      (point.x + safeTolerance) / index.cellSize,
    );
    const minimumRow = Math.floor((point.y - safeTolerance) / index.cellSize);
    const maximumRow = Math.floor((point.y + safeTolerance) / index.cellSize);
    const visited = new Set<CadDrawingEntity>();
    let nearest: CadDrawingEntity | null = null;
    let nearestDistance = safeTolerance;

    const inspect = (entry: IndexedEntity): void => {
      if (
        visited.has(entry.entity) ||
        !isLayerVisible(entry.entity.layerName)
      ) {
        return;
      }

      visited.add(entry.entity);

      if (!boundsIntersectPoint(entry.bounds, point, safeTolerance)) {
        return;
      }

      const distance = distanceToEntity(point, entry.entity);

      if (distance <= nearestDistance) {
        nearestDistance = distance;
        nearest = entry.entity;
      }
    };

    for (let column = minimumColumn; column <= maximumColumn; column += 1) {
      for (let row = minimumRow; row <= maximumRow; row += 1) {
        index.cells.get(cellKey(column, row))?.forEach(inspect);
      }
    }

    index.globalEntries.forEach(inspect);

    return nearest;
  }

  findVisibleDetailEntities(
    scene: CadOptimizedScene,
    visibleBounds: Pick<CadBounds, "minX" | "minY" | "maxX" | "maxY">,
    isLayerVisible: (layerName: string) => boolean,
  ): readonly CadDrawingEntity[] {
    const index = scene.detailIndex;
    const minimumColumn = Math.floor(visibleBounds.minX / index.cellSize);
    const maximumColumn = Math.floor(visibleBounds.maxX / index.cellSize);
    const minimumRow = Math.floor(visibleBounds.minY / index.cellSize);
    const maximumRow = Math.floor(visibleBounds.maxY / index.cellSize);
    const visited = new Set<CadDrawingEntity>();
    const visible: IndexedEntity[] = [];

    const inspect = (entry: IndexedEntity): void => {
      if (visited.has(entry.entity) || !isLayerVisible(entry.entity.layerName))
        return;
      visited.add(entry.entity);
      if (boundsIntersectBounds(entry.bounds, visibleBounds))
        visible.push(entry);
    };

    for (let column = minimumColumn; column <= maximumColumn; column += 1) {
      for (let row = minimumRow; row <= maximumRow; row += 1) {
        index.cells.get(cellKey(column, row))?.forEach(inspect);
      }
    }

    index.globalEntries.forEach(inspect);
    visible.sort((first, second) => first.order - second.order);
    return visible.map((entry) => entry.entity);
  }

  private batchablePath(entity: CadDrawingEntity): string | null {
    return cadEntityStrokePath(entity);
  }
}

function entityBounds(entity: CadDrawingEntity): CadBounds | null {
  switch (entity.type) {
    case "line":
      return boundsFromPoints([entity.start, entity.end]);
    case "polyline":
      return boundsFromPoints(entity.points);
    case "circle":
    case "arc":
      return createBounds(
        entity.center.x - entity.radius,
        entity.center.y - entity.radius,
        entity.center.x + entity.radius,
        entity.center.y + entity.radius,
      );
    case "ellipse":
      return boundsFromPoints(entity.points);
    case "spline":
      return boundsFromPointGroups(entity.points, entity.controlPoints);
    case "point":
      return createBounds(
        entity.position.x,
        entity.position.y,
        entity.position.x,
        entity.position.y,
      );
    case "text": {
      const lineCount = Math.max(entity.lines?.length ?? 1, 1);
      const width = Math.max(
        entity.actualWidth ?? 0,
        entity.referenceWidth ?? 0,
        entity.text.length * entity.height * (entity.widthFactor ?? 1) * 0.7,
      );
      const height = Math.max(
        entity.actualHeight ?? 0,
        entity.height * lineCount * (entity.lineSpacingFactor ?? 1.2),
      );
      const radius = Math.max(Math.hypot(width, height), entity.height);
      return createBounds(
        entity.position.x - radius,
        entity.position.y - radius,
        entity.position.x + radius,
        entity.position.y + radius,
      );
    }
    case "hatch":
      return boundsFromPointGroups(...entity.loops.map((loop) => loop.points));
    default:
      return null;
  }
}

function boundsFromPointGroups(
  ...groups: readonly (readonly CadPoint[])[]
): CadBounds | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const points of groups) {
    for (const point of points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }

  return Number.isFinite(minX) ? createBounds(minX, minY, maxX, maxY) : null;
}

function boundsFromPoints(points: readonly CadPoint[]): CadBounds | null {
  return boundsFromPointGroups(points);
}

function createBounds(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): CadBounds {
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(maxX - minX, 0),
    height: Math.max(maxY - minY, 0),
  };
}

function buildHitIndex(
  entries: readonly IndexedEntity[],
  drawingBounds: CadBounds,
): CadHitIndex {
  const longestSide = Math.max(drawingBounds.width, drawingBounds.height, 1);
  const divisions = Math.min(
    Math.max(
      Math.round(Math.sqrt(Math.max(entries.length, 1))),
      MIN_INDEX_DIVISIONS,
    ),
    MAX_INDEX_DIVISIONS,
  );
  const cellSize = Math.max(longestSide / divisions, EPSILON);
  const cells = new Map<string, IndexedEntity[]>();
  const globalEntries: IndexedEntity[] = [];

  for (const entry of entries) {
    const minColumn = Math.floor(entry.bounds.minX / cellSize);
    const maxColumn = Math.floor(entry.bounds.maxX / cellSize);
    const minRow = Math.floor(entry.bounds.minY / cellSize);
    const maxRow = Math.floor(entry.bounds.maxY / cellSize);
    const cellCount = (maxColumn - minColumn + 1) * (maxRow - minRow + 1);

    if (cellCount > MAX_INDEX_CELLS_PER_ENTITY) {
      globalEntries.push(entry);
      continue;
    }

    for (let column = minColumn; column <= maxColumn; column += 1) {
      for (let row = minRow; row <= maxRow; row += 1) {
        const key = cellKey(column, row);
        const bucket = cells.get(key) ?? [];
        bucket.push(entry);
        cells.set(key, bucket);
      }
    }
  }

  return { cellSize, cells, globalEntries };
}

function cellKey(column: number, row: number): string {
  return `${column}:${row}`;
}

function boundsIntersectPoint(
  bounds: CadBounds,
  point: CadPoint,
  tolerance: number,
): boolean {
  return (
    point.x >= bounds.minX - tolerance &&
    point.x <= bounds.maxX + tolerance &&
    point.y >= bounds.minY - tolerance &&
    point.y <= bounds.maxY + tolerance
  );
}

function boundsIntersectBounds(
  first: Pick<CadBounds, "minX" | "minY" | "maxX" | "maxY">,
  second: Pick<CadBounds, "minX" | "minY" | "maxX" | "maxY">,
): boolean {
  return !(
    first.maxX < second.minX ||
    first.minX > second.maxX ||
    first.maxY < second.minY ||
    first.minY > second.maxY
  );
}

function distanceToEntity(point: CadPoint, entity: CadDrawingEntity): number {
  switch (entity.type) {
    case "line":
      return distanceToSegment(point, entity.start, entity.end);
    case "polyline":
      return distanceToPointChain(point, entity.points, entity.closed);
    case "circle":
      return Math.abs(
        Math.hypot(point.x - entity.center.x, point.y - entity.center.y) -
          entity.radius,
      );
    case "arc":
      return distanceToArc(point, entity);
    case "ellipse":
    case "spline":
      return distanceToPointChain(point, entity.points, entity.closed);
    default:
      return Number.POSITIVE_INFINITY;
  }
}

function distanceToPointChain(
  point: CadPoint,
  points: readonly CadPoint[],
  closed: boolean,
): number {
  if (points.length === 0) return Number.POSITIVE_INFINITY;
  if (points.length === 1)
    return Math.hypot(point.x - points[0].x, point.y - points[0].y);
  let distance = Number.POSITIVE_INFINITY;

  for (let index = 1; index < points.length; index += 1) {
    distance = Math.min(
      distance,
      distanceToSegment(point, points[index - 1], points[index]),
    );
  }

  if (closed) {
    distance = Math.min(
      distance,
      distanceToSegment(point, points[points.length - 1], points[0]),
    );
  }

  return distance;
}

function distanceToSegment(
  point: CadPoint,
  start: CadPoint,
  end: CadPoint,
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared < EPSILON)
    return Math.hypot(point.x - start.x, point.y - start.y);

  const ratio = Math.min(
    Math.max(
      ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared,
      0,
    ),
    1,
  );

  return Math.hypot(
    point.x - (start.x + dx * ratio),
    point.y - (start.y + dy * ratio),
  );
}

function distanceToArc(point: CadPoint, entity: CadArcEntity): number {
  const pointAngle = normalizeAngle(
    Math.atan2(point.y - entity.center.y, point.x - entity.center.x),
  );
  const startAngle = normalizeAngle(entity.startAngle);
  let sweep = entity.endAngle - entity.startAngle;

  while (sweep <= 0) sweep += Math.PI * 2;

  const relativeAngle = normalizeAngle(pointAngle - startAngle);

  if (relativeAngle <= sweep + EPSILON) {
    return Math.abs(
      Math.hypot(point.x - entity.center.x, point.y - entity.center.y) -
        entity.radius,
    );
  }

  const start = {
    x: entity.center.x + entity.radius * Math.cos(entity.startAngle),
    y: entity.center.y + entity.radius * Math.sin(entity.startAngle),
  };
  const end = {
    x: entity.center.x + entity.radius * Math.cos(entity.endAngle),
    y: entity.center.y + entity.radius * Math.sin(entity.endAngle),
  };

  return Math.min(
    Math.hypot(point.x - start.x, point.y - start.y),
    Math.hypot(point.x - end.x, point.y - end.y),
  );
}

function normalizeAngle(value: number): number {
  const fullTurn = Math.PI * 2;
  return ((value % fullTurn) + fullTurn) % fullTurn;
}
