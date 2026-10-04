import type { CadDrawing } from "./cad-drawing";

export type CadSourceFormat = "dxf" | "dwg";

export interface CadImportSummary {
  format: CadSourceFormat;
  entityCount: number;
  sourceEntityCount: number;
  layerNames: string[];
  entityTypes: Record<string, number>;
  unsupportedEntityCount: number;
  unsupportedEntityTypes: Record<string, number>;
  warnings: string[];
  sourceVersion?: string;
}

export type DwgImportPhase =
  | "worker-starting"
  | "wasm-loading"
  | "dwg-reading"
  | "database-converting"
  | "drawing-normalizing"
  | "completed";

export interface DwgImportProgress {
  phase: DwgImportPhase;
  percent: number;
  message: string;
}

export interface DwgImportResult {
  drawing: CadDrawing;
  summary: CadImportSummary;
}

export interface DwgWorkerImportRequest {
  kind: "import";
  requestId: number;
  fileName: string;
  fileContent: ArrayBuffer;
  wasmBaseUrl: string;
}

export interface DwgWorkerCancelRequest {
  kind: "cancel";
  requestId: number;
}

export type DwgWorkerRequest = DwgWorkerImportRequest | DwgWorkerCancelRequest;

export interface DwgWorkerProgressResponse {
  kind: "progress";
  requestId: number;
  progress: DwgImportProgress;
}

export interface DwgWorkerSuccessResponse {
  kind: "success";
  requestId: number;
  result: DwgImportResult;
}

export interface DwgWorkerErrorResponse {
  kind: "error";
  requestId: number;
  message: string;
  detail?: string;
}

export type DwgWorkerResponse =
  DwgWorkerProgressResponse | DwgWorkerSuccessResponse | DwgWorkerErrorResponse;
