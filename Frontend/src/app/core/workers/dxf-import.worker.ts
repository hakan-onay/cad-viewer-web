/// <reference lib="webworker" />

import {
  CadRenderSceneBuilder,
  resolveSpatialCellSize,
} from "../services/cad-render-scene";
import { DxfImportService } from "../services/dxf-import";

interface DxfWorkerRequest {
  source: string;
  fileName: string;
}

const WORKER_COMPACTION_LIMIT = 2_500;

addEventListener("message", ({ data }: MessageEvent<DxfWorkerRequest>) => {
  try {
    postMessage({
      type: "progress",
      percent: 35,
      message: "DXF nesneleri ayrıştırılıyor…",
    });
    const result = new DxfImportService().importDrawing(
      data.source,
      data.fileName,
    );
    const total = result.drawing.entities.length;

    if (total >= WORKER_COMPACTION_LIMIT) {
      postMessage({
        type: "progress",
        percent: 78,
        message: "Büyük DXF sahnesi sıkıştırılıyor…",
      });
      const builder = new CadRenderSceneBuilder(
        resolveSpatialCellSize(result.drawing.bounds),
      );
      result.drawing.entities.forEach((entity) => builder.add(entity));
      const preparedRenderScene = builder.finish(total);
      result.drawing = {
        ...result.drawing,
        entities: preparedRenderScene.detailEntities,
        totalEntityCount: total,
        preparedRenderScene,
      };
    }

    postMessage({ type: "result", result });
  } catch (error: unknown) {
    postMessage({
      type: "error",
      message:
        error instanceof Error
          ? error.message
          : "DXF Worker işlemi başarısız oldu.",
    });
  }
});
