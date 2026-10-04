import { Injectable, OnDestroy } from "@angular/core";

import type {
  DwgImportProgress,
  DwgImportResult,
  DwgWorkerRequest,
  DwgWorkerResponse,
} from "../models/cad-import";

interface PendingImport {
  resolve: (result: DwgImportResult) => void;
  reject: (reason: Error) => void;
  onProgress?: (progress: DwgImportProgress) => void;
  timeoutId: ReturnType<typeof setTimeout>;
  fileName: string;
  fileSizeBytes: number;
  lastProgress: DwgImportProgress;
}

const IMPORT_TIMEOUT_MS = 5 * 60 * 1000;

@Injectable({
  providedIn: "root",
})
export class DwgImportService implements OnDestroy {
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private readonly pendingImports = new Map<number, PendingImport>();

  importDrawing(
    fileContent: ArrayBuffer,
    fileName: string,
    onProgress?: (progress: DwgImportProgress) => void,
  ): Promise<DwgImportResult> {
    if (fileContent.byteLength === 0) {
      return Promise.reject(new Error("Seçilen DWG dosyası boş."));
    }

    if (typeof Worker === "undefined") {
      return Promise.reject(
        new Error(
          "Bu tarayıcı Web Worker desteklemediği için DWG dosyası açılamıyor.",
        ),
      );
    }

    if (this.pendingImports.size > 0) {
      return Promise.reject(
        new Error(
          "Başka bir DWG dosyası hâlen işleniyor. İşlem tamamlandıktan sonra tekrar deneyin.",
        ),
      );
    }

    const worker = this.getWorker();
    const requestId = this.nextRequestId++;
    const wasmBaseUrl = this.resolveWasmBaseUrl();

    const startingProgress: DwgImportProgress = {
      phase: "worker-starting",
      percent: 2,
      message: "DWG çalışma iş parçacığı başlatılıyor...",
    };
    onProgress?.(startingProgress);

    return new Promise<DwgImportResult>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.cancel(requestId);
        reject(
          new Error(
            "DWG içe aktarma zaman aşımına uğradı. Dosya çok büyük veya desteklenmeyen nesneler içeriyor olabilir.",
          ),
        );
      }, IMPORT_TIMEOUT_MS);

      this.pendingImports.set(requestId, {
        resolve,
        reject,
        onProgress,
        timeoutId,
        fileName,
        fileSizeBytes: fileContent.byteLength,
        lastProgress: startingProgress,
      });

      const request: DwgWorkerRequest = {
        kind: "import",
        requestId,
        fileName,
        fileContent,
        wasmBaseUrl,
      };

      worker.postMessage(request, [fileContent]);
    });
  }

  cancel(requestId: number): void {
    const pending = this.pendingImports.get(requestId);

    if (!pending) {
      return;
    }

    clearTimeout(pending.timeoutId);
    this.pendingImports.delete(requestId);

    // LibreDWG'nin senkronik C/WASM çağrıları çalışırken Worker yeni bir
    // `cancel` mesajı okuyamaz. İşlemi gerçekten durdurup büyümüş WASM
    // belleğini bırakmanın güvenli yolu tek kullanımlık Worker'ı kapatmaktır.
    this.disposeWorker();
  }

  ngOnDestroy(): void {
    this.rejectAll(new Error("DWG içe aktarma servisi kapatıldı."));
    this.worker?.terminate();
    this.worker = null;
  }

  private getWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL("../workers/dwg-import.worker", import.meta.url),
        {
          type: "module",
          name: "cad-dwg-import",
        },
      );
      this.worker.addEventListener("message", this.onWorkerMessage);
      this.worker.addEventListener("error", this.onWorkerError);
      this.worker.addEventListener("messageerror", this.onWorkerMessageError);
    }

    return this.worker;
  }

  private readonly onWorkerMessage = ({
    data,
  }: MessageEvent<DwgWorkerResponse>): void => {
    const pending = this.pendingImports.get(data.requestId);

    if (!pending) {
      return;
    }

    if (data.kind === "progress") {
      pending.lastProgress = data.progress;
      pending.onProgress?.(data.progress);
      return;
    }

    clearTimeout(pending.timeoutId);
    this.pendingImports.delete(data.requestId);

    if (data.kind === "success") {
      pending.resolve(data.result);
      this.disposeWorkerIfIdle();
      return;
    }

    console.error("[CAD Viewer · DWG Worker]", data.detail ?? data.message);
    pending.reject(new Error(data.message));
    this.disposeWorkerIfIdle();
  };

  private readonly onWorkerError = (event: ErrorEvent): void => {
    const runtimeMessage =
      event.error instanceof Error ? event.error.message : event.message;

    this.handleWorkerFailure(
      new Error(
        runtimeMessage
          ? `DWG çalışma iş parçacığı durdu: ${runtimeMessage}`
          : this.describeAbruptWorkerExit(),
      ),
    );
  };

  private readonly onWorkerMessageError = (): void => {
    this.handleWorkerFailure(
      new Error("DWG çalışma iş parçacığından geçersiz bir sonuç alındı."),
    );
  };

  private handleWorkerFailure(error: Error): void {
    this.rejectAll(error);
    this.disposeWorker();
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pendingImports.values()) {
      clearTimeout(pending.timeoutId);
      pending.reject(error);
    }

    this.pendingImports.clear();
  }

  private disposeWorkerIfIdle(): void {
    if (this.pendingImports.size === 0) {
      this.disposeWorker();
    }
  }

  private disposeWorker(): void {
    if (!this.worker) {
      return;
    }

    this.worker.removeEventListener("message", this.onWorkerMessage);
    this.worker.removeEventListener("error", this.onWorkerError);
    this.worker.removeEventListener("messageerror", this.onWorkerMessageError);
    this.worker.terminate();
    this.worker = null;
  }

  private describeAbruptWorkerExit(): string {
    const pending = this.pendingImports.values().next().value as
      PendingImport | undefined;

    if (!pending) {
      return "DWG çalışma iş parçacığı beklenmedik biçimde durdu.";
    }

    const phase = this.phaseLabel(pending.lastProgress.phase);
    const fileSize = this.formatFileSize(pending.fileSizeBytes);

    return (
      `“${pending.fileName}” (${fileSize}) işlenirken DWG motoru ${phase} aşamasında ` +
      "tarayıcı tarafından durduruldu. Geçici CAD belleği temizlendi; dosyayı yeniden açmayı deneyin."
    );
  }

  private phaseLabel(phase: DwgImportProgress["phase"]): string {
    switch (phase) {
      case "wasm-loading":
        return "LibreDWG motorunu yükleme";
      case "dwg-reading":
        return "DWG ikili verisini okuma";
      case "database-converting":
        return "DWG veritabanını dönüştürme";
      case "drawing-normalizing":
        return "çizimi hazırlama";
      case "completed":
        return "tamamlama";
      default:
        return "Worker başlatma";
    }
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

  private resolveWasmBaseUrl(): string {
    const baseUrl =
      typeof document !== "undefined"
        ? document.baseURI
        : typeof location !== "undefined"
          ? location.href
          : "/";

    return new URL("wasm/", baseUrl).href;
  }
}
