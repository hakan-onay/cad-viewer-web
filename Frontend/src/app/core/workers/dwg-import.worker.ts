/// <reference lib="webworker" />

import { Dwg_File_Type, LibreDwg } from "@mlightcad/libredwg-web";

import type {
  DwgImportProgress,
  DwgWorkerImportRequest,
  DwgWorkerRequest,
  DwgWorkerResponse,
} from "../models/cad-import";
import { normalizeDwgDatabase } from "../services/dwg-normalizer";
import { buildCadPreparedRenderScene } from "../services/cad-render-scene";

type LibreDwgInstance = Awaited<ReturnType<typeof LibreDwg.create>>;

let libreDwgPromise: Promise<LibreDwgInstance> | null = null;
let activeWasmBaseUrl = "";
const cancelledRequestIds = new Set<number>();
const WORKER_PREPARE_ENTITY_LIMIT = 20_000;

addEventListener("message", ({ data }: MessageEvent<DwgWorkerRequest>) => {
  if (data.kind === "cancel") {
    cancelledRequestIds.add(data.requestId);
    return;
  }

  void importDwg(data);
});

async function importDwg(request: DwgWorkerImportRequest): Promise<void> {
  let dataPointer = 0;
  let currentPhase: DwgImportProgress["phase"] = "worker-starting";

  try {
    currentPhase = "wasm-loading";
    progress(
      request.requestId,
      "wasm-loading",
      10,
      "LibreDWG motoru yükleniyor...",
    );
    const libreDwg = await getLibreDwg(request.wasmBaseUrl);
    assertNotCancelled(request.requestId);

    currentPhase = "dwg-reading";
    progress(
      request.requestId,
      "dwg-reading",
      32,
      "DWG ikili verisi okunuyor...",
    );
    const readPointer = libreDwg.dwg_read_data(
      request.fileContent,
      Dwg_File_Type.DWG,
    );

    if (
      typeof readPointer !== "number" ||
      !Number.isFinite(readPointer) ||
      readPointer <= 0
    ) {
      throw new Error(
        "LibreDWG dosyayı okuyamadı. Dosya bozuk, şifreli veya desteklenmeyen bir DWG sürümünde olabilir.",
      );
    }

    dataPointer = readPointer;

    assertNotCancelled(request.requestId);
    currentPhase = "database-converting";
    progress(
      request.requestId,
      "database-converting",
      58,
      "DWG veritabanı nesnelere dönüştürülüyor...",
    );
    const converted = libreDwg.convertEx(dataPointer);

    // Dönüştürme tamamlandığında ham Dwg_Data artık gerekli değildir. Bunu
    // normalizasyon sonuna kadar tutmak, büyük projelerde WASM verisi ile JS
    // çizim modelinin aynı anda bellekte kalmasına ve tarayıcının Worker'ı
    // sessizce sonlandırmasına yol açabiliyordu.
    libreDwg.dwg_free(dataPointer);
    dataPointer = 0;

    assertNotCancelled(request.requestId);
    currentPhase = "drawing-normalizing";
    progress(
      request.requestId,
      "drawing-normalizing",
      78,
      "Nesneler görüntüleme modeline hazırlanıyor...",
    );
    const result = normalizeDwgDatabase(converted.database, request.fileName, {
      libredwgUnknownEntityCount: converted.stats.unknownEntityCount,
    });

    if (
      !result.drawing.preparedRenderScene &&
      result.drawing.entities.length >= WORKER_PREPARE_ENTITY_LIMIT
    ) {
      progress(
        request.requestId,
        "drawing-normalizing",
        90,
        "Büyük çizim performans için kompaktlaştırılıyor...",
      );

      const totalEntityCount = result.drawing.entities.length;
      const preparedRenderScene = buildCadPreparedRenderScene(result.drawing);

      result.drawing.totalEntityCount = totalEntityCount;
      result.drawing.preparedRenderScene = preparedRenderScene;

      // Ana iş parçacığına yüz binlerce geometri nesnesi göndermeyiz. Metin,
      // nokta gibi bağımsız çizilmesi gereken ayrıntılar sahnede korunur.
      result.drawing.entities = preparedRenderScene.detailEntities;
    }

    assertNotCancelled(request.requestId);
    currentPhase = "completed";
    progress(request.requestId, "completed", 100, "DWG dosyası hazır.");
    post({
      kind: "success",
      requestId: request.requestId,
      result,
    });
  } catch (error: unknown) {
    if (error instanceof DwgImportCancelledError) {
      return;
    }

    const originalMessage =
      error instanceof Error
        ? error.message
        : "DWG dosyası işlenirken bilinmeyen bir hata oluştu.";

    post({
      kind: "error",
      requestId: request.requestId,
      message: `DWG ${phaseLabel(currentPhase)} aşamasında açılamadı: ${originalMessage}`,
      detail: error instanceof Error ? error.stack : undefined,
    });
  } finally {
    if (dataPointer > 0 && libreDwgPromise) {
      try {
        const libreDwg = await libreDwgPromise;
        libreDwg.dwg_free(dataPointer);
      } catch {
        // Asıl içe aktarma hatasını gölgelememek için bellek temizleme hatası yutulur.
      }
    }

    cancelledRequestIds.delete(request.requestId);
  }
}

function phaseLabel(phase: DwgImportProgress["phase"]): string {
  switch (phase) {
    case "wasm-loading":
      return "motor yükleme";
    case "dwg-reading":
      return "ikili veri okuma";
    case "database-converting":
      return "LibreDWG veritabanı dönüştürme";
    case "drawing-normalizing":
      return "çizim normalizasyonu";
    case "completed":
      return "tamamlama";
    default:
      return "Worker başlatma";
  }
}

function getLibreDwg(wasmBaseUrl: string): Promise<LibreDwgInstance> {
  // LibreDwg.create() dosya adından önce kendi "/" karakterini ekler.
  const normalizedUrl = wasmBaseUrl.replace(/\/+$/, "");

  if (!libreDwgPromise || activeWasmBaseUrl !== normalizedUrl) {
    activeWasmBaseUrl = normalizedUrl;
    libreDwgPromise = LibreDwg.create(normalizedUrl).catch((error: unknown) => {
      libreDwgPromise = null;
      activeWasmBaseUrl = "";
      throw new Error(
        `LibreDWG WebAssembly motoru yüklenemedi. public/wasm/libredwg-web.wasm dosyasını ve Worker CSP başlığını kontrol edin. ${
          error instanceof Error ? error.message : ""
        }`.trim(),
      );
    });
  }

  return libreDwgPromise;
}

function progress(
  requestId: number,
  phase: DwgImportProgress["phase"],
  percent: number,
  message: string,
): void {
  post({
    kind: "progress",
    requestId,
    progress: { phase, percent, message },
  });
}

function post(response: DwgWorkerResponse): void {
  postMessage(response);
}

function assertNotCancelled(requestId: number): void {
  if (cancelledRequestIds.has(requestId)) {
    throw new DwgImportCancelledError();
  }
}

class DwgImportCancelledError extends Error {
  constructor() {
    super("DWG içe aktarma işlemi iptal edildi.");
  }
}
