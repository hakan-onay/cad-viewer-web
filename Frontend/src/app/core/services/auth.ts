import { computed, inject, Injectable, signal } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";

import type {
  AuthResponse,
  AuthenticatedUser,
  IdentityResponse,
  LoginPayload,
} from "../models/auth";
import { CompanyContextService } from "./company-context";

@Injectable({ providedIn: "root" })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly companyContext = inject(CompanyContextService);
  private readonly accessTokenState = signal<string | null>(null);
  private readonly expiresAtState = signal<number>(0);
  private initialization: Promise<boolean> | null = null;
  private refreshInFlight: Promise<boolean> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private logoLoadVersion = 0;

  readonly currentUser = signal<AuthenticatedUser | null>(null);
  readonly isBusy = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly accessToken = this.accessTokenState.asReadonly();
  readonly isAuthenticated = computed(
    () => this.accessTokenState() !== null && this.currentUser() !== null,
  );

  /**
   * Hesap geçici şifreyle açıldı mı? Backend bu bayrak açıkken şifre
   * değiştirme dışındaki tüm uçları 403 PASSWORD_CHANGE_REQUIRED ile
   * kapatır; guard'lar da kullanıcıyı /sifre-degistir ekranına kilitler.
   */
  readonly mustChangePassword = computed(
    () => this.currentUser()?.mustChangePassword === true,
  );

  initialize(): Promise<boolean> {
    if (this.isAuthenticated()) return Promise.resolve(true);
    if (!this.initialization) {
      this.initialization = this.refresh().finally(() => {
        this.initialization = null;
      });
    }
    return this.initialization;
  }

  async login(payload: LoginPayload): Promise<boolean> {
    return this.authenticate("/api/auth/login", payload);
  }

  async refresh(): Promise<boolean> {
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.performRefresh().finally(() => {
        this.refreshInFlight = null;
      });
    }
    return this.refreshInFlight;
  }

  private async performRefresh(): Promise<boolean> {
    try {
      await this.ensureCsrfCookie();
      const response = await firstValueFrom(
        this.http.post<AuthResponse>(
          "/api/auth/refresh",
          {},
          { withCredentials: true },
        ),
      );
      this.applySession(response);
      return true;
    } catch {
      this.clearSession();
      return false;
    }
  }

  async logout(): Promise<void> {
    try {
      await this.ensureCsrfCookie();
      await firstValueFrom(
        this.http.post<void>("/api/auth/logout", {}, { withCredentials: true }),
      );
    } catch {
      // Sunucuya ulaşılamasa da istemci oturumu güvenli biçimde kapatılır.
    } finally {
      this.clearSession();
    }
  }

  clearError(): void {
    this.errorMessage.set(null);
  }

  /**
   * Kullanıcı kendi şifresini belirledikten sonra çağrılır. Sunucu bayrağı
   * zaten kapattı; burada istemci kopyasını da eşitleyerek guard'ların
   * kullanıcıyı tekrar şifre ekranına atmasını engelliyoruz.
   */
  markPasswordChanged(): void {
    const user = this.currentUser();
    if (user) this.currentUser.set({ ...user, mustChangePassword: false });
  }

  /**
   * Rolüne ve şifre durumuna göre giriş sonrası varsayılan adres.
   */
  homeUrl(): string {
    if (this.mustChangePassword()) return "/sifre-degistir";
    return this.currentUser()?.role === "SUPERUSER" ? "/admin" : "/dashboard";
  }

  syncIdentity(response: IdentityResponse): void {
    this.currentUser.set(response.user);
    this.companyContext.hydrateFromAuthenticatedUser({
      companyId: response.company.id,
      companyName: response.company.name,
      address: response.company.address,
      phone: response.company.phone,
      email: response.company.email,
      taxOffice: response.company.taxOffice ?? undefined,
      taxNumber: response.company.taxNumber ?? undefined,
      logoUrl: null,
    });
    void this.loadCompanyLogo(response.company.logoUrl ?? null);
  }

  private async authenticate(
    url: "/api/auth/login",
    payload: LoginPayload,
  ): Promise<boolean> {
    this.isBusy.set(true);
    this.errorMessage.set(null);

    try {
      await this.ensureCsrfCookie();
      const response = await firstValueFrom(
        this.http.post<AuthResponse>(url, payload, { withCredentials: true }),
      );
      this.applySession(response);
      return true;
    } catch (error: unknown) {
      this.clearSession();
      this.errorMessage.set(readApiError(error));
      return false;
    } finally {
      this.isBusy.set(false);
    }
  }

  private async ensureCsrfCookie(): Promise<void> {
    await firstValueFrom(
      this.http.get("/api/auth/csrf", { withCredentials: true }),
    );
  }

  private applySession(response: AuthResponse): void {
    const expiresAt = Date.parse(response.accessTokenExpiresAt);
    this.accessTokenState.set(response.accessToken);
    this.expiresAtState.set(
      Number.isFinite(expiresAt) ? expiresAt : Date.now() + 600_000,
    );
    this.syncIdentity(response);
    this.scheduleRefresh();
  }

  private async loadCompanyLogo(logoUrl: string | null): Promise<void> {
    const loadVersion = ++this.logoLoadVersion;
    if (!logoUrl) {
      this.companyContext.setLogoUrl(null);
      return;
    }
    if (logoUrl.startsWith("data:image/png;base64,")) {
      this.companyContext.setLogoUrl(logoUrl);
      return;
    }
    if (!logoUrl.startsWith("/api/")) {
      this.companyContext.setLogoUrl(logoUrl);
      return;
    }
    try {
      const blob = await firstValueFrom(
        this.http.get(logoUrl, { responseType: "blob" }),
      );
      const dataUrl = await blobToDataUrl(blob);
      if (loadVersion === this.logoLoadVersion)
        this.companyContext.setLogoUrl(dataUrl);
    } catch {
      if (loadVersion === this.logoLoadVersion)
        this.companyContext.setLogoUrl(null);
    }
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    const delay = Math.max(10_000, this.expiresAtState() - Date.now() - 60_000);
    this.refreshTimer = setTimeout(() => void this.refresh(), delay);
  }

  private clearSession(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    this.accessTokenState.set(null);
    this.expiresAtState.set(0);
    this.currentUser.set(null);
    this.logoLoadVersion += 1;
    this.companyContext.clearAuthenticatedCompany();
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Logo okunamadı."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(blob);
  });
}

function readApiError(error: unknown): string {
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
  return "İşlem tamamlanamadı. Bilgileri ve bağlantıyı kontrol edin.";
}
