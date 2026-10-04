import type { DwgImportResult, DwgWorkerResponse } from "../models/cad-import";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DwgImportService } from "./dwg-import";

type WorkerEventType = "message" | "error" | "messageerror";
type WorkerListener = EventListenerOrEventListenerObject;

class FakeWorker {
  static instances: FakeWorker[] = [];

  readonly listeners = new Map<WorkerEventType, Set<WorkerListener>>();
  readonly terminate = vi.fn();
  readonly postMessage = vi.fn();

  constructor() {
    FakeWorker.instances.push(this);
  }

  addEventListener(type: WorkerEventType, listener: WorkerListener): void {
    const listeners = this.listeners.get(type) ?? new Set<WorkerListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: WorkerEventType, listener: WorkerListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emitMessage(data: DwgWorkerResponse): void {
    this.emit("message", new MessageEvent("message", { data }));
  }

  emitError(): void {
    this.emit("error", new ErrorEvent("error"));
  }

  private emit(type: WorkerEventType, event: Event): void {
    for (const listener of this.listeners.get(type) ?? []) {
      if (typeof listener === "function") {
        listener(event);
      } else {
        listener.handleEvent(event);
      }
    }
  }
}

describe("DwgImportService", () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("başarılı içe aktarmadan sonra yüksek bellekli Workerı kapatmalı", async () => {
    const service = new DwgImportService();
    const promise = service.importDrawing(new ArrayBuffer(16), "plan.dwg");
    const worker = FakeWorker.instances[0];
    const result = {
      drawing: {},
      summary: {},
    } as DwgImportResult;

    worker.emitMessage({ kind: "success", requestId: 1, result });

    await expect(promise).resolves.toBe(result);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("sonraki DWG için temiz ve yeni bir Worker oluşturmalı", async () => {
    const service = new DwgImportService();
    const firstPromise = service.importDrawing(new ArrayBuffer(8), "bir.dwg");
    const firstWorker = FakeWorker.instances[0];

    firstWorker.emitMessage({
      kind: "error",
      requestId: 1,
      message: "Deneme hatası",
    });
    await expect(firstPromise).rejects.toThrow("Deneme hatası");

    const secondPromise = service.importDrawing(new ArrayBuffer(8), "iki.dwg");

    expect(FakeWorker.instances).toHaveLength(2);
    expect(FakeWorker.instances[1]).not.toBe(firstWorker);
    service.ngOnDestroy();
    await expect(secondPromise).rejects.toThrow(
      "DWG içe aktarma servisi kapatıldı.",
    );
  });

  it("ayrıntısız Worker çöküşünde dosya ve son işlem aşamasını göstermeli", async () => {
    const service = new DwgImportService();
    const promise = service.importDrawing(
      new ArrayBuffer(2 * 1024 * 1024),
      "tesisat.dwg",
    );
    const worker = FakeWorker.instances[0];

    worker.emitMessage({
      kind: "progress",
      requestId: 1,
      progress: {
        phase: "database-converting",
        percent: 58,
        message: "Dönüştürülüyor...",
      },
    });
    worker.emitError();

    await expect(promise).rejects.toThrow(
      /tesisat\.dwg.*2\.0 MB.*DWG veritabanını dönüştürme/s,
    );
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
