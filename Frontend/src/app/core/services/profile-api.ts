import { HttpClient } from "@angular/common/http";
import { inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";

import type { AuthenticatedCompany, IdentityResponse } from "../models/auth";
import { AuthService } from "./auth";

export interface UserProfileDraft {
  fullName: string;
  username: string;
  currentPassword: string;
}

export interface CompanyProfileDraft {
  name: string;
  address: string;
  phone: string;
  email: string;
  taxOffice: string;
  taxNumber: string;
}

@Injectable({ providedIn: "root" })
export class ProfileApiService {
  private static readonly CACHE_TTL_MS = 60_000;
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private loadTask: Promise<void> | null = null;
  private loadedAt = 0;

  readonly isOpen = signal(false);
  readonly isLoading = signal(false);
  readonly isSaving = signal<"user" | "company" | "password" | "logo" | null>(
    null,
  );
  readonly profile = signal<IdentityResponse | null>(null);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  async open(): Promise<void> {
    this.isOpen.set(true);
    await this.load(false);
  }

  close(): void {
    this.isOpen.set(false);
    this.errorMessage.set(null);
    this.successMessage.set(null);
  }

  async load(force = true): Promise<void> {
    if (!force && this.profile() && Date.now() - this.loadedAt < ProfileApiService.CACHE_TTL_MS) {
      return;
    }
    if (this.loadTask) return this.loadTask;

    this.loadTask = this.fetchProfile();
    try {
      await this.loadTask;
    } finally {
      this.loadTask = null;
    }
  }

  private async fetchProfile(): Promise<void> {
    this.isLoading.set(true);
    this.errorMessage.set(null);
    try {
      const profile = await firstValueFrom(
        this.http.get<IdentityResponse>("/api/profile"),
      );
      this.apply(profile);
      this.loadedAt = Date.now();
    } catch (error: unknown) {
      this.errorMessage.set(readApiError(error, "Profil bilgileri alınamadı."));
    } finally {
      this.isLoading.set(false);
    }
  }

  async updateUser(draft: UserProfileDraft): Promise<boolean> {
    return this.run("user", async () => {
      const profile = await firstValueFrom(
        this.http.patch<IdentityResponse>("/api/profile/user", draft),
      );
      this.apply(profile);
      this.successMessage.set("Hesap bilgileri güncellendi.");
    });
  }

  async updateCompany(draft: CompanyProfileDraft): Promise<boolean> {
    return this.run("company", async () => {
      const profile = await firstValueFrom(
        this.http.patch<IdentityResponse>("/api/profile/company", draft),
      );
      this.apply(profile);
      this.successMessage.set("Şirket ve iletişim bilgileri güncellendi.");
    });
  }

  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<boolean> {
    return this.run("password", async () => {
      await firstValueFrom(
        this.http.post("/api/profile/password", {
          currentPassword,
          newPassword,
        }),
      );
      this.successMessage.set(
        "Şifre değiştirildi. Güvenlik için yeniden giriş yapılacak.",
      );
    });
  }

  async uploadLogo(file: File): Promise<boolean> {
    if (
      file.type !== "image/png" ||
      file.size <= 0 ||
      file.size > 2 * 1024 * 1024
    ) {
      this.errorMessage.set(
        "Logo geçerli bir PNG olmalı ve 2 MB sınırını aşmamalı.",
      );
      return false;
    }
    return this.run("logo", async () => {
      const body = new FormData();
      body.append("logo", file, file.name);
      const company = await firstValueFrom(
        this.http.put<AuthenticatedCompany>("/api/profile/company/logo", body),
      );
      const user = this.auth.currentUser();
      if (user) this.apply({ user, company });
      this.successMessage.set(
        "PNG şirket logosu kaydedildi ve tekliflere eklendi.",
      );
    });
  }

  async removeLogo(): Promise<boolean> {
    return this.run("logo", async () => {
      await firstValueFrom(this.http.delete<void>("/api/profile/company/logo"));
      await this.load();
      this.successMessage.set("Şirket logosu kaldırıldı.");
    });
  }

  clearMessages(): void {
    this.errorMessage.set(null);
    this.successMessage.set(null);
  }

  private async run(
    operation: "user" | "company" | "password" | "logo",
    action: () => Promise<void>,
  ): Promise<boolean> {
    if (this.isSaving()) return false;
    this.isSaving.set(operation);
    this.clearMessages();
    try {
      await action();
      return true;
    } catch (error: unknown) {
      this.errorMessage.set(readApiError(error, "Değişiklik kaydedilemedi."));
      return false;
    } finally {
      this.isSaving.set(null);
    }
  }

  private apply(profile: IdentityResponse): void {
    this.profile.set(profile);
    this.loadedAt = Date.now();
    this.auth.syncIdentity(profile);
  }
}

function readApiError(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "error" in error) {
    const body = (error as { error?: unknown }).error;
    if (typeof body === "object" && body !== null && "detail" in body) {
      const detail = (body as { detail?: unknown }).detail;
      if (typeof detail === "string" && detail.trim()) return detail;
    }
    if (typeof body === "object" && body !== null && "message" in body) {
      const message = (body as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message;
    }
  }
  return fallback;
}
