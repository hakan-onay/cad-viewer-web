import { Injectable } from "@angular/core";

const DATABASE_NAME = "cad-viewer-secure-cache";
const STORE_NAME = "cad-files";
const DATABASE_VERSION = 1;

@Injectable({ providedIn: "root" })
export class ProjectCacheService {
  private readonly memoryFallback = new Map<string, Blob>();

  async read(sha256: string): Promise<Blob | null> {
    if (!globalThis.indexedDB) return this.memoryFallback.get(sha256) ?? null;
    const database = await this.openDatabase();
    return new Promise<Blob | null>((resolve, reject) => {
      const request = database
        .transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME)
        .get(sha256);
      request.onsuccess = () =>
        resolve(request.result instanceof Blob ? request.result : null);
      request.onerror = () => reject(request.error);
    });
  }

  async write(sha256: string, blob: Blob): Promise<void> {
    if (!globalThis.indexedDB) {
      this.memoryFallback.set(sha256, blob);
      return;
    }
    const database = await this.openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(blob, sha256);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  private openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
}
