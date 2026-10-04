import { HttpClient } from "@angular/common/http";
import { computed, inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";

export interface ProjectShareResponse {
  id: string;
  token: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface ProjectShareListItem {
  id: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
}

@Injectable({ providedIn: "root" })
export class ProjectShareService {
  private readonly http = inject(HttpClient);
  private projectId: string | null = null;

  readonly isOpen = signal(false);
  readonly isBusy = signal(false);
  readonly isLoadingLinks = signal(false);
  readonly expiresInDays = signal(30);
  readonly shareUrl = signal<string | null>(null);
  readonly currentShareId = signal<string | null>(null);
  readonly expiresAt = signal<string | null>(null);
  readonly links = signal<ProjectShareListItem[]>([]);
  readonly activeLinkCount = computed(
    () => this.links().filter((link) => link.status === "ACTIVE").length,
  );
  readonly errorMessage = signal<string | null>(null);
  readonly copyMessage = signal<string | null>(null);

  open(projectId: string): void {
    this.projectId = projectId;
    this.isOpen.set(true);
    this.shareUrl.set(null);
    this.currentShareId.set(null);
    this.expiresAt.set(null);
    this.links.set([]);
    this.errorMessage.set(null);
    this.copyMessage.set(null);
    void this.loadLinks();
  }

  close(): void {
    this.isOpen.set(false);
    this.errorMessage.set(null);
    this.copyMessage.set(null);
  }

  async create(): Promise<void> {
    if (!this.projectId || this.isBusy()) return;
    this.isBusy.set(true);
    this.errorMessage.set(null);
    this.copyMessage.set(null);
    try {
      const share = await firstValueFrom(
        this.http.post<ProjectShareResponse>(
          `/api/projects/${this.projectId}/share`,
          {
            expiresInDays: this.expiresInDays(),
          },
        ),
      );
      const url = new URL(
        `/paylasim/${encodeURIComponent(share.token)}`,
        globalThis.location.origin,
      );
      this.shareUrl.set(url.toString());
      this.currentShareId.set(share.id);
      this.expiresAt.set(share.expiresAt);
      await this.copy();
      await this.loadLinks();
    } catch (error: unknown) {
      this.errorMessage.set(
        readError(error, "Paylaşım bağlantısı oluşturulamadı."),
      );
    } finally {
      this.isBusy.set(false);
    }
  }

  async copy(): Promise<void> {
    const url = this.shareUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.copyMessage.set("Bağlantı panoya kopyalandı.");
    } catch {
      this.copyMessage.set("Bağlantıyı seçip kopyalayabilirsiniz.");
    }
  }

  async loadLinks(): Promise<void> {
    if (!this.projectId || this.isLoadingLinks()) return;
    this.isLoadingLinks.set(true);
    try {
      this.links.set(
        await firstValueFrom(
          this.http.get<ProjectShareListItem[]>(
            `/api/projects/${this.projectId}/share`,
          ),
        ),
      );
    } catch (error: unknown) {
      this.errorMessage.set(
        readError(error, "Paylaşım bağlantıları alınamadı."),
      );
    } finally {
      this.isLoadingLinks.set(false);
    }
  }

  async revoke(shareId: string): Promise<void> {
    if (!this.projectId || this.isBusy()) return;
    this.isBusy.set(true);
    this.errorMessage.set(null);
    try {
      await firstValueFrom(
        this.http.delete<void>(
          `/api/projects/${this.projectId}/share/${shareId}`,
        ),
      );
      if (this.currentShareId() === shareId) {
        this.shareUrl.set(null);
        this.currentShareId.set(null);
        this.expiresAt.set(null);
      }
      this.copyMessage.set("Seçilen paylaşım bağlantısı kapatıldı.");
      await this.loadLinks();
    } catch (error: unknown) {
      this.errorMessage.set(
        readError(error, "Paylaşım bağlantısı kapatılamadı."),
      );
    } finally {
      this.isBusy.set(false);
    }
  }

  async revokeAll(): Promise<void> {
    if (!this.projectId || this.isBusy()) return;
    this.isBusy.set(true);
    this.errorMessage.set(null);
    try {
      await firstValueFrom(
        this.http.delete<void>(`/api/projects/${this.projectId}/share`),
      );
      this.shareUrl.set(null);
      this.currentShareId.set(null);
      this.expiresAt.set(null);
      this.copyMessage.set("Tüm etkin paylaşım bağlantıları kapatıldı.");
      await this.loadLinks();
    } catch (error: unknown) {
      this.errorMessage.set(
        readError(error, "Paylaşım bağlantısı kapatılamadı."),
      );
    } finally {
      this.isBusy.set(false);
    }
  }
}

function readError(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "error" in error) {
    const body = (error as { error?: unknown }).error;
    if (typeof body === "object" && body !== null && "detail" in body) {
      const detail = (body as { detail?: unknown }).detail;
      if (typeof detail === "string" && detail.trim()) return detail;
    }
  }
  return fallback;
}
