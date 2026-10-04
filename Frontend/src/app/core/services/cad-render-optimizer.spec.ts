import { describe, expect, it } from "vitest";

import type { CadDrawing, CadDrawingEntity } from "../models/cad-drawing";
import { CadRenderOptimizerService } from "./cad-render-optimizer";

const lineStyle = {
  name: "CONTINUOUS",
  pattern: [] as number[],
  scale: 1,
  lineWeight: 0.25,
};

function drawingWith(entities: CadDrawingEntity[]): CadDrawing {
  return {
    fileName: "performans.dwg",
    entities,
    layers: [
      {
        name: "0",
        color: "#ffffff",
        visible: true,
        entityCount: entities.length,
      },
    ],
    bounds: {
      minX: 0,
      minY: 0,
      maxX: 100_000,
      maxY: 1_000,
      width: 100_000,
      height: 1_000,
    },
    unsupportedEntityCount: 0,
  };
}

describe("CadRenderOptimizerService", () => {
  it("çok sayıdaki aynı stilli çizgiyi az sayıda path grubuna birleştirmeli", () => {
    const entities: CadDrawingEntity[] = Array.from(
      { length: 10_000 },
      (_, index) => ({
        id: `L-${index}`,
        type: "line",
        layerName: "0",
        color: "#ffffff",
        lineStyle,
        start: { x: index * 10, y: 0 },
        end: { x: index * 10 + 5, y: 10 },
      }),
    );
    const scene = new CadRenderOptimizerService().buildScene(
      drawingWith(entities),
    );

    expect(scene.batchedEntityCount).toBe(10_000);
    expect(scene.detailEntities).toHaveLength(0);
    expect(scene.batches.length).toBeLessThan(20);
    expect(
      scene.batches.reduce((total, batch) => total + batch.entityCount, 0),
    ).toBe(10_000);
  });

  it("metin ve noktayı ayrıntıda tutup geniş polyline yüzünü toplu çizime almalı", () => {
    const entities: CadDrawingEntity[] = [
      {
        id: "T-1",
        type: "text",
        layerName: "0",
        color: "#ffffff",
        lineStyle,
        position: { x: 0, y: 0 },
        text: "DETAY",
        height: 2.5,
        rotation: 0,
      },
      {
        id: "P-1",
        type: "point",
        layerName: "0",
        color: "#ffffff",
        lineStyle,
        position: { x: 10, y: 10 },
      },
      {
        id: "W-1",
        type: "polyline",
        layerName: "0",
        color: "#ffffff",
        lineStyle,
        points: [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
        ],
        closed: false,
        widthPolygons: [
          [
            { x: 0, y: -1 },
            { x: 20, y: -1 },
            { x: 20, y: 1 },
            { x: 0, y: 1 },
          ],
        ],
      },
    ];
    const scene = new CadRenderOptimizerService().buildScene(
      drawingWith(entities),
    );

    expect(scene.detailEntities.map((entity) => entity.id)).toEqual([
      "T-1",
      "P-1",
    ]);
    expect(scene.fillBatches).toHaveLength(1);
    expect(scene.fillBatches[0].entityCount).toBe(1);
    expect(scene.batchedEntityCount).toBe(1);
  });

  it("Worker tarafından hazırlanmış sahneyi yeniden yüz binlerce nesne oluşturmadan kullanmalı", () => {
    const drawing = drawingWith([]);
    drawing.totalEntityCount = 80_000;
    drawing.preparedRenderScene = {
      strokeBatches: [
        {
          id: "prepared-1",
          layerName: "0",
          color: "#ffffff",
          strokeWidth: 1,
          dashArray: null,
          path: "M0,0L10,10",
          entityCount: 80_000,
        },
      ],
      fillBatches: [],
      maskBatches: [],
      detailEntities: [],
      batchedEntityCount: 80_000,
      sourceEntityCount: 80_000,
    };

    const scene = new CadRenderOptimizerService().buildScene(drawing);

    expect(scene.batches).toBe(drawing.preparedRenderScene.strokeBatches);
    expect(scene.sourceEntityCount).toBe(80_000);
    expect(scene.detailEntities).toHaveLength(0);
  });

  it("toplu çizimde en yakın nesneyi katman görünürlüğüne göre bulmalı", () => {
    const entities: CadDrawingEntity[] = [
      {
        id: "NEAR",
        type: "line",
        layerName: "VISIBLE",
        color: "#ffffff",
        lineStyle,
        start: { x: 0, y: 0 },
        end: { x: 100, y: 0 },
      },
      {
        id: "HIDDEN",
        type: "line",
        layerName: "HIDDEN",
        color: "#ffffff",
        lineStyle,
        start: { x: 0, y: 2 },
        end: { x: 100, y: 2 },
      },
    ];
    const service = new CadRenderOptimizerService();
    const scene = service.buildScene(drawingWith(entities));

    expect(
      service.findNearestEntity(scene, { x: 50, y: 1.8 }, 5, () => true)?.id,
    ).toBe("HIDDEN");
    expect(
      service.findNearestEntity(
        scene,
        { x: 50, y: 1.8 },
        5,
        (layer) => layer !== "HIDDEN",
      )?.id,
    ).toBe("NEAR");
  });

  it("kübik splineı çok sayıda çizgi yerine tek SVG Bézier komutuna çevirmeli", () => {
    const entity: CadDrawingEntity = {
      id: "S-1",
      type: "spline",
      layerName: "0",
      color: "#ffffff",
      lineStyle,
      degree: 3,
      controlPoints: [
        { x: 0, y: 0 },
        { x: 20, y: 40 },
        { x: 80, y: 40 },
        { x: 100, y: 0 },
      ],
      knots: [0, 0, 0, 0, 1, 1, 1, 1],
      weights: [],
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 40 },
        { x: 80, y: 40 },
        { x: 100, y: 0 },
      ],
      closed: false,
    };
    const service = new CadRenderOptimizerService();
    const scene = service.buildScene(drawingWith([entity]));

    expect(scene.batches[0].path).toContain("C");
    expect(scene.batches[0].path).not.toContain("L");
    expect(scene.batches[0].bounds).toEqual({
      minX: 0,
      minY: 0,
      maxX: 100,
      maxY: 40,
      width: 100,
      height: 40,
    });
  });

  it("WIPEOUT geometrisini çizgilerin üstündeki ayrı maske grubuna almalı", () => {
    const entity: CadDrawingEntity = {
      id: "MASK-1",
      type: "hatch",
      layerName: "MASKS",
      color: "#ffffff",
      lineStyle,
      patternName: "SOLID",
      solidFill: true,
      associative: false,
      style: 0,
      patternAngle: 0,
      patternScale: 1,
      loops: [
        {
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 50 },
            { x: 0, y: 50 },
          ],
          external: true,
          outermost: true,
        },
      ],
      isWipeout: true,
    };

    const scene = new CadRenderOptimizerService().buildScene(
      drawingWith([entity]),
    );

    expect(scene.fillBatches).toHaveLength(0);
    expect(scene.maskBatches).toHaveLength(1);
    expect(scene.maskBatches[0].color).toBe("#07101e");
  });

  it("ayrıntıları her karede taramak yerine görünür uzamsal hücreden getirmeli", () => {
    const entities: CadDrawingEntity[] = [
      {
        id: "POINT-NEAR",
        type: "point",
        layerName: "0",
        color: "#ffffff",
        lineStyle,
        position: { x: 100, y: 100 },
      },
      {
        id: "POINT-FAR",
        type: "point",
        layerName: "0",
        color: "#ffffff",
        lineStyle,
        position: { x: 90_000, y: 100 },
      },
    ];
    const service = new CadRenderOptimizerService();
    const scene = service.buildScene(drawingWith(entities));

    expect(
      service
        .findVisibleDetailEntities(
          scene,
          { minX: 0, minY: 0, maxX: 1_000, maxY: 1_000 },
          () => true,
        )
        .map((entity) => entity.id),
    ).toEqual(["POINT-NEAR"]);
  });
});
