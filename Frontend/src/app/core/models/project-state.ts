import type {
  MaterialEstimateHeader,
  MaterialEstimateItem,
} from "./material-estimate";
import type { MeasurementKind } from "../services/measurement-history";
import type { ViewerTool } from "../services/cad-state";

export interface ProjectSummary {
  id: string;
  name: string;
  originalFilename: string;
  format: "dwg" | "dxf";
  fileSize: number;
  sha256: string;
  revisionNumber: number;
  lastOpenedAt: string;
  updatedAt: string;
}

export interface PersistedMeasurement {
  id: string;
  kind: MeasurementKind;
  name: string;
  value: string;
  secondaryValue: string | null;
  points: ReadonlyArray<{ x: number; y: number }>;
  createdAt: number;
}

export interface PersistedMaterialEstimate {
  header: MaterialEstimateHeader;
  items: MaterialEstimateItem[];
}

export interface ProjectState {
  expectedRevisionNumber: number | null;
  schemaVersion: number;
  zoom: number;
  panX: number;
  panY: number;
  activeTool: ViewerTool;
  layerVisibility: Record<string, boolean>;
  measurements: PersistedMeasurement[];
  materialEstimate: PersistedMaterialEstimate;
  materialPanelWidth: number;
  layersCollapsed: boolean;
}

export interface ProjectStateResponse extends Omit<
  ProjectState,
  "expectedRevisionNumber"
> {
  revisionNumber: number;
}

export interface ProjectOpenResponse {
  project: ProjectSummary;
  state: ProjectStateResponse;
}

export interface PublicProjectOpenResponse extends ProjectOpenResponse {
  companyName: string;
}

export interface ProjectSaveResponse {
  projectId: string;
  revisionNumber: number;
  savedAt: string;
}

export interface PageResponse<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}
