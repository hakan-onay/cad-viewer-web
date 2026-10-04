import { computed, inject, Injectable, signal } from "@angular/core";

import type { CadDrawing } from "../models/cad-drawing";
import type {
  CadImportSummary,
  CadSourceFormat,
  DwgImportProgress,
} from "../models/cad-import";
import { CadStateService } from "./cad-state";
import { DwgImportService } from "./dwg-import";
import { DxfImportService, type DxfImportSummary } from "./dxf-import";
import { DxfWorkerImportService } from "./dxf-worker-import";

const MAX_FILE_SIZE_BYTES = 250 * 1024 * 1024;
const DXF_WORKER_FILE_LIMIT = 96 * 1024;

@Injectable({
  providedIn: "root",
})
export class CadFileService {
  private readonly dxfImport = inject(DxfImportService);
  private readonly dxfWorkerImport = inject(DxfWorkerImportService);
  private readonly dwgImport = inject(DwgImportService);
  private readonly cadState = inject(CadStateService);

  private operationVersion = 0;

  readonly selectedFile = signal<File | null>(null);
  readonly importSummary = signal<CadImportSummary | null>(null);
  readonly drawing = signal<CadDrawing | null>(null);
  readonly errorMessage = signal<string | null>(null);
  readonly isLoading = signal(false);
  readonly importProgress = signal<DwgImportProgress | null>(null);
  readonly sourceFormat = signal<CadSourceFormat | null>(null);

  /** Eski bileşenleri kırmamak için korunmuş geriye dönük uyumluluk alanı. */
  readonly dxfSummary = computed<DxfImportSummary | null>(() => {
    const summary = this.importSummary();

    return summary
      ? {
          entityCount: summary.sourceEntityCount,
          layerNames: summary.layerNames,
          entityTypes: summary.entityTypes,
        }
      : null;
  });

  readonly selectedFileName = computed(
    () => this.selectedFile()?.name ?? "Dosya seçilmedi",
  );

  readonly selectedFileSize = computed(() => {
    const file = this.selectedFile();
    return file ? this.formatFileSize(file.size) : "";
  });

  readonly selectedFileFormat = computed(
    () => this.sourceFormat()?.toUpperCase() ?? "",
  );

  readonly importProgressPercent = computed(
    () => this.importProgress()?.percent ?? 0,
  );

  readonly importProgressMessage = computed(
    () =>
      this.importProgress()?.message ??
      (this.isLoading() ? "Dosya okunuyor..." : ""),
  );

  readonly importWarningsText = computed(
    () => this.importSummary()?.warnings.join("\n") ?? "",
  );

  readonly hasOpenFile = computed(
    () => this.selectedFile() !== null && this.drawing() !== null,
  );

  async selectFile(file: File): Promise<boolean> {
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";

    if (extension !== "dxf" && extension !== "dwg") {
      this.errorMessage.set(
        "Bu uygulama yalnızca .dwg ve .dxf CAD dosyalarını açabilir.",
      );
      return false;
    }

    if (file.size === 0) {
      this.errorMessage.set("Seçilen dosya boş.");
      return false;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      this.errorMessage.set(
        `Dosya ${this.formatFileSize(file.size)}. Tarayıcı belleğini korumak için üst sınır 250 MB'dir.`,
      );
      return false;
    }

    const format = extension as CadSourceFormat;
    const currentOperation = ++this.operationVersion;

    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.importProgress.set({
      phase: "worker-starting",
      percent: format === "dwg" ? 1 : 15,
      message:
        format === "dwg"
          ? "DWG içe aktarma hazırlanıyor..."
          : "DXF dosyası okunuyor...",
    });

    try {
      const result =
        format === "dwg"
          ? await this.importDwg(file, currentOperation)
          : await this.importDxf(file);

      if (currentOperation !== this.operationVersion) {
        return false;
      }

      // Başarı kesinleşene kadar eski çizimi koruruz; bundan sonra tek seferde değiştiririz.
      this.selectedFile.set(file);
      this.sourceFormat.set(format);
      this.importSummary.set(result.summary);
      this.drawing.set(result.drawing);
      this.cadState.loadDrawingLayers(result.drawing.layers);
      this.importProgress.set({
        phase: "completed",
        percent: 100,
        message: `${format.toUpperCase()} dosyası hazır.`,
      });

      return true;
    } catch (error: unknown) {
      if (currentOperation !== this.operationVersion) {
        return false;
      }

      this.errorMessage.set(
        error instanceof Error
          ? error.message
          : `${format.toUpperCase()} dosyası okunurken bilinmeyen bir hata oluştu.`,
      );
      this.importProgress.set(null);

      return false;
    } finally {
      if (currentOperation === this.operationVersion) {
        this.isLoading.set(false);
      }
    }
  }

  /** Mevcut app-shell hata bildiriminin kapatma düğmesiyle geriye uyumludur. */
  clearError(): void {
    this.errorMessage.set(null);
  }

  clearFile(): void {
    this.operationVersion += 1;
    this.selectedFile.set(null);
    this.sourceFormat.set(null);
    this.importSummary.set(null);
    this.drawing.set(null);
    this.errorMessage.set(null);
    this.importProgress.set(null);
    this.isLoading.set(false);
    this.cadState.resetToDemoDrawing();
  }

  private async importDwg(
    file: File,
    operationVersion: number,
  ): Promise<{ drawing: CadDrawing; summary: CadImportSummary }> {
    const fileContent = await file.arrayBuffer();

    return this.dwgImport.importDrawing(fileContent, file.name, (progress) => {
      if (operationVersion === this.operationVersion) {
        this.importProgress.set(progress);
      }
    });
  }

  private async importDxf(
    file: File,
  ): Promise<{ drawing: CadDrawing; summary: CadImportSummary }> {
    const source = await file.text();

    if (file.size >= DXF_WORKER_FILE_LIMIT) {
      return this.dxfWorkerImport.importDrawing(
        source,
        file.name,
        (progress) => {
          this.importProgress.set(progress);
        },
      );
    }

    const result = this.dxfImport.importDrawing(source, file.name);

    return {
      drawing: result.drawing,
      summary: {
        format: "dxf",
        entityCount: result.drawing.entities.length,
        sourceEntityCount: result.summary.entityCount,
        layerNames: result.summary.layerNames,
        entityTypes: result.summary.entityTypes,
        unsupportedEntityCount: result.drawing.unsupportedEntityCount,
        unsupportedEntityTypes: {},
        warnings:
          result.drawing.unsupportedEntityCount > 0
            ? [
                `${result.drawing.unsupportedEntityCount} DXF nesnesi desteklenmedi.`,
              ]
            : [],
      },
    };
  }

  private formatFileSize(sizeInBytes: number): string {
    if (sizeInBytes < 1024) {
      return `${sizeInBytes} B`;
    }

    if (sizeInBytes < 1024 * 1024) {
      return `${(sizeInBytes / 1024).toFixed(1)} KB`;
    }

    return `${(sizeInBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
