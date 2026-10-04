import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnDestroy,
  signal,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";

import { CadFileService } from "../../core/services/cad-file";
import { CadStateService } from "../../core/services/cad-state";
import { CompanyContextService } from "../../core/services/company-context";
import { MaterialEstimateService } from "../../core/services/material-estimate";
import { MeasurementHistoryService } from "../../core/services/measurement-history";
import { ProjectCacheService } from "../../core/services/project-cache";
import { PublicShareApiService } from "../../core/services/public-share-api";
import { CadViewport } from "../cad-viewport/cad-viewport";
import { LayerPanel } from "../layer-panel/layer-panel";
import { PropertiesPanel } from "../properties-panel/properties-panel";
import { Statusbar } from "../../layout/statusbar/statusbar";

@Component({
  selector: "app-public-share",
  imports: [LayerPanel, CadViewport, PropertiesPanel, Statusbar],
  providers: [
    CadFileService,
    CadStateService,
    CompanyContextService,
    MaterialEstimateService,
    MeasurementHistoryService,
  ],
  templateUrl: "./public-share.html",
  styleUrl: "./public-share.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicShare implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(PublicShareApiService);
  private readonly cache = inject(ProjectCacheService);
  readonly cadFile = inject(CadFileService);
  readonly cadState = inject(CadStateService);
  private readonly measurements = inject(MeasurementHistoryService);
  private readonly materials = inject(MaterialEstimateService);
  private readonly company = inject(CompanyContextService);

  readonly isLoading = signal(true);
  readonly errorMessage = signal<string | null>(null);
  readonly projectName = signal("Paylaşılan CAD projesi");
  readonly companyName = signal("");

  constructor() {
    void this.load();
  }

  ngOnDestroy(): void {
    this.cadFile.clearFile();
    this.measurements.clearMeasurements();
    this.materials.resetTemplate();
    this.company.clearAuthenticatedCompany();
  }

  private async load(): Promise<void> {
    const token = this.route.snapshot.paramMap.get("token") ?? "";
    if (!token) {
      this.errorMessage.set("Paylaşım bağlantısı geçersiz.");
      this.isLoading.set(false);
      return;
    }

    this.cadState.prepareViewRestore();
    try {
      const response = await this.api.open(token);
      this.projectName.set(response.project.name);
      this.companyName.set(response.companyName);
      this.company.hydrateFromAuthenticatedUser({
        companyId: `public-${response.project.id}`,
        companyName: response.companyName,
      });

      let blob = await this.cache.read(response.project.sha256);
      if (!blob) {
        blob = await this.api.downloadFile(token);
        await this.cache.write(response.project.sha256, blob);
      }
      const file = new File([blob], response.project.originalFilename, {
        type:
          response.project.format === "dwg"
            ? "image/vnd.dwg"
            : "application/dxf",
      });
      if (!(await this.cadFile.selectFile(file))) {
        throw new Error(
          this.cadFile.errorMessage() ?? "Paylaşılan CAD dosyası açılamadı.",
        );
      }

      const state = response.state;
      // Paylaşılan bağlantı farklı ekran boyutlarında açılabilir. Sahibinin kayıtlı
      // kamera konumunu taşımak çizimi ekran dışında bırakabildiği için inceleme
      // görünümü her zaman bütün çizime sığmış olarak başlar.
      this.cadState.setZoom(1);
      this.cadState.setPan(0, 0);
      this.cadState.setActiveTool("pan");
      this.cadState.restoreLayerVisibility(state.layerVisibility);
      this.cadState.setLayersCollapsed(state.layersCollapsed);
      this.measurements.hydrateMeasurements(state.measurements);
      this.materials.hydratePersistenceSnapshot(
        state.materialEstimate,
        state.materialPanelWidth,
      );
    } catch (error: unknown) {
      this.errorMessage.set(readShareError(error));
    } finally {
      this.cadState.completeViewRestore();
      this.isLoading.set(false);
    }
  }
}

function readShareError(error: unknown): string {
  if (typeof error === "object" && error !== null && "error" in error) {
    const body = (error as { error?: unknown }).error;
    if (typeof body === "object" && body !== null && "detail" in body) {
      const detail = (body as { detail?: unknown }).detail;
      if (typeof detail === "string" && detail.trim()) return detail;
    }
  }
  return error instanceof Error
    ? error.message
    : "Bu paylaşım bağlantısı geçersiz, kapatılmış veya süresi dolmuş.";
}
