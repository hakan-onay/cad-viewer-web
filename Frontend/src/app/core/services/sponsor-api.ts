import { HttpClient } from "@angular/common/http";
import { inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { SponsorLogo } from "../models/offer.model";

@Injectable({ providedIn: "root" })
export class SponsorApiService {
  private static readonly CACHE_TTL_MS = 60_000;
  private readonly http = inject(HttpClient);
  private loadTask: Promise<void> | null = null;
  private loadedAt = 0;
  readonly sponsors = signal<SponsorLogo[]>([]);
  readonly isBusy = signal(false);
  readonly errorMessage = signal<string | null>(null);

  async load(force = false): Promise<void> {
    if (!force && this.sponsors().length > 0 && Date.now() - this.loadedAt < SponsorApiService.CACHE_TTL_MS) {
      return;
    }
    if (this.loadTask) return this.loadTask;
    this.loadTask = this.fetchSponsors();
    try {
      await this.loadTask;
    } finally {
      this.loadTask = null;
    }
  }

  private async fetchSponsors(): Promise<void> {
    try {
      const values = await firstValueFrom(
        this.http.get<SponsorLogo[]>("/api/sponsors"),
      );
      this.sponsors.set(values);
      this.loadedAt = Date.now();
      void Promise.all(values.map((item) => this.resolveImage(item)));
    } catch (error) {
      this.errorMessage.set(readError(error));
    }
  }

  async upload(file: File, displayName = ""): Promise<boolean> {
    this.isBusy.set(true);
    this.errorMessage.set(null);
    const form = new FormData();
    form.append("file", file);
    if (displayName.trim()) form.append("displayName", displayName.trim());
    try {
      const saved = await firstValueFrom(this.http.post<SponsorLogo>("/api/sponsors", form));
      this.sponsors.update((items) => [...items, saved].sort((a, b) => a.sortOrder - b.sortOrder));
      this.loadedAt = Date.now();
      void this.resolveImage(saved);
      return true;
    } catch (error) {
      this.errorMessage.set(readError(error));
      return false;
    } finally {
      this.isBusy.set(false);
    }
  }

  async remove(id: string): Promise<void> {
    this.isBusy.set(true);
    this.errorMessage.set(null);
    try {
      await firstValueFrom(this.http.delete<void>(`/api/sponsors/${id}`));
      this.sponsors.update((items) => items.filter((item) => item.id !== id));
      this.loadedAt = Date.now();
    } catch (error) {
      this.errorMessage.set(readError(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  private async resolveImage(item: SponsorLogo): Promise<void> {
    try {
      const blob = await firstValueFrom(
        this.http.get(item.imageUrl, { responseType: "blob" }),
      );
      const dataUrl = await blobToDataUrl(blob);
      this.sponsors.update((items) =>
        items.map((value) =>
          value.id === item.id ? { ...value, dataUrl } : value,
        ),
      );
    } catch {
      /* Tek bir bozuk logo diğerlerini engellemez. */
    }
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
function readError(error: unknown): string {
  const detail = (error as { error?: { detail?: unknown } })?.error?.detail;
  return typeof detail === "string"
    ? detail
    : "Sponsor logosu işlemi tamamlanamadı.";
}
