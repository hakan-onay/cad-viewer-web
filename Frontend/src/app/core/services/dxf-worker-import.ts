import { inject, Injectable } from "@angular/core";

import type { CadImportSummary, DwgImportProgress } from "../models/cad-import";
import type { CadDrawing } from "../models/cad-drawing";
import { DxfImportService } from "./dxf-import";

type DxfWorkerMessage =
  | { type: "progress"; percent: number; message: string }
  | {
      type: "result";
      result: {
        drawing: CadDrawing;
        summary: {
          entityCount: number;
          layerNames: string[];
          entityTypes: Record<string, number>;
        };
      };
    }
  | { type: "error"; message: string };

@Injectable({ providedIn: "root" })
export class DxfWorkerImportService {
  private readonly directImporter = inject(DxfImportService);

  importDrawing(
    source: string,
    fileName: string,
    progress: (value: DwgImportProgress) => void,
  ): Promise<{ drawing: CadDrawing; summary: CadImportSummary }> {
    if (typeof Worker === "undefined") {
      return Promise.resolve(
        this.normalizeResult(
          this.directImporter.importDrawing(source, fileName),
        ),
      );
    }

    return new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL("../workers/dxf-import.worker", import.meta.url),
        {
          type: "module",
        },
      );
      const timeout = globalThis.setTimeout(() => {
        worker.terminate();
        reject(new Error("DXF işlemi zaman aşımına uğradı."));
      }, 180_000);

      worker.onmessage = ({ data }: MessageEvent<DxfWorkerMessage>) => {
        if (data.type === "progress") {
          progress({
            phase: "drawing-normalizing",
            percent: data.percent,
            message: data.message,
          });
          return;
        }
        globalThis.clearTimeout(timeout);
        worker.terminate();
        if (data.type === "error") reject(new Error(data.message));
        else resolve(this.normalizeResult(data.result));
      };
      worker.onerror = () => {
        globalThis.clearTimeout(timeout);
        worker.terminate();
        reject(new Error("DXF Worker başlatılamadı."));
      };
      worker.postMessage({ source, fileName });
    });
  }

  private normalizeResult(result: {
    drawing: CadDrawing;
    summary: {
      entityCount: number;
      layerNames: string[];
      entityTypes: Record<string, number>;
    };
  }): { drawing: CadDrawing; summary: CadImportSummary } {
    return {
      drawing: result.drawing,
      summary: {
        format: "dxf",
        entityCount:
          result.drawing.totalEntityCount ?? result.drawing.entities.length,
        sourceEntityCount: result.summary.entityCount,
        layerNames: result.summary.layerNames,
        entityTypes: result.summary.entityTypes,
        unsupportedEntityCount: result.drawing.unsupportedEntityCount,
        unsupportedEntityTypes: {},
        warnings:
          result.drawing.unsupportedEntityCount > 0
            ? [
                `${result.drawing.unsupportedEntityCount} DXF nesnesinin görsel karşılığı bulunamadı.`,
              ]
            : [],
      },
    };
  }
}
