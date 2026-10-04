import { HttpClient, HttpParams } from "@angular/common/http";

import { Injectable, computed, inject, signal } from "@angular/core";

import { firstValueFrom } from "rxjs";

import { AuthService } from "./auth";
import { CompanyContextService } from "./company-context";

import { AdminCompany } from "../models/admin-company.model";

import { AdminUser, AdminUserCredential } from "../models/admin-user.model";

export interface AdminCompanyLookup {
  id: string;
  name: string;
  email: string;
  active: boolean;
}

@Injectable({
  providedIn: "root",
})
export class AdminApiService {
  private static readonly LIST_CACHE_TTL_MS = 60_000;

  private readonly http = inject(HttpClient);

  private readonly auth = inject(AuthService);
  private readonly companyContext = inject(CompanyContextService);

  private initialization: Promise<void> | null = null;

  private hasLoadedLists = false;
  private listsLoadedAt = 0;

  private readonly companyReads = new Map<string, Promise<AdminCompany>>();

  private readonly userReads = new Map<string, Promise<AdminUser>>();

  private readonly companyLookupCache = new Map<
    string,
    {
      expiresAt: number;
      items: AdminCompanyLookup[];
    }
  >();

  readonly companies = signal<AdminCompany[]>([]);

  readonly users = signal<AdminUser[]>([]);

  readonly isLoading = signal(false);

  readonly isMutating = signal(false);

  readonly errorMessage = signal<string | null>(null);

  readonly companyCount = computed(() => this.companies().length);

  readonly activeCompanyCount = computed(
    () => this.companies().filter((company) => company.isActive).length,
  );

  readonly userCount = computed(() => this.users().length);

  readonly activeUserCount = computed(
    () => this.users().filter((user) => user.isActive).length,
  );

  companyById(id: string): AdminCompany | undefined {
    return this.companies().find((company) => company.id === id);
  }

  userById(id: string): AdminUser | undefined {
    return this.users().find((user) => user.id === id);
  }

  companyName(companyId: string): string {
    return this.companyById(companyId)?.name ?? "Şirket bulunamadı";
  }

  /**
   * Liste ekranlarının mevcut davranışı korunur.
   *
   * DÜZENLEME formları artık bu metodu çağırmıyor.
   */
  initialize(force = false): Promise<void> {
    /*
     * Aynı anda birden fazla admin ekranı initialize() çağırırsa
     * tek HTTP işi paylaşılır.
     */
    if (this.initialization) {
      return this.initialization;
    }

    const cacheIsFresh =
      this.hasLoadedLists &&
      Date.now() - this.listsLoadedAt < AdminApiService.LIST_CACHE_TTL_MS;

    /*
     * Admin ekranları arasında gezinirken şirket + kullanıcı listelerini
     * her seferinde yeniden indirme. Signal'lardaki mevcut veri anında kullanılır.
     */
    if (!force && cacheIsFresh) {
      return Promise.resolve();
    }

    this.initialization = this.load().finally(() => {
      this.initialization = null;
    });

    return this.initialization;
  }

  /**
   * Tek şirket.
   *
   * Önceden cache'e gelmişse HTTP çağrısı bile yapmaz.
   * Direkt edit route'unda ise yalnızca bir kayıt ister.
   */
  async getCompany(id: string): Promise<AdminCompany> {
    const cached = this.companyById(id);

    if (cached) {
      return this.hydrateCompanyLogo(cached);
    }

    if (
      this.auth.currentUser()?.role === "COMPANY_ADMIN" &&
      this.companyContext.profile().id === id
    ) {
      const managedCompany = this.authenticatedCompany();
      this.upsertCompany(managedCompany);
      return managedCompany;
    }

    const pending = this.companyReads.get(id);

    if (pending) {
      return pending;
    }

    const request = firstValueFrom(
      this.http.get<AdminCompanyApi>(`/api/admin/companies/${id}`),
    )
      .then((value) => {
        const mapped = mapCompany(value);

        this.upsertCompany(mapped);

        return mapped;
      })
      .catch((error) => {
        this.errorMessage.set(readError(error));

        throw error;
      })
      .finally(() => {
        this.companyReads.delete(id);
      });

    this.companyReads.set(id, request);

    return request;
  }

  /**
   * Tek kullanıcı.
   */
  async getUser(id: string): Promise<AdminUser> {
    const cached = this.userById(id);

    if (cached) {
      return cached;
    }

    const pending = this.userReads.get(id);

    if (pending) {
      return pending;
    }

    const request = firstValueFrom(
      this.http.get<AdminUserApi>(`/api/admin/users/${id}`),
    )
      .then((value) => {
        const mapped = mapUser(value);

        this.upsertUser(mapped);

        return mapped;
      })
      .catch((error) => {
        this.errorMessage.set(readError(error));

        throw error;
      })
      .finally(() => {
        this.userReads.delete(id);
      });

    this.userReads.set(id, request);

    return request;
  }

  /**
   * Kullanıcı formu şirket araması.
   *
   * Büyük AdminCompany payload'ı yerine:
   * id + name + email + active
   *
   * 60 saniyelik RAM cache aynı sorgunun
   * tekrar tekrar Supabase'e gitmesini önler.
   */
  async searchCompanies(
    query: string,
    requestedLimit = 8,
  ): Promise<AdminCompanyLookup[]> {
    const normalized = normalizeName(query);

    const limit = Math.max(1, Math.min(requestedLimit, 20));

    const cacheKey = `${normalized}|${limit}`;

    const cached = this.companyLookupCache.get(cacheKey);

    if (cached && cached.expiresAt > Date.now()) {
      return cached.items;
    }

    const params = new HttpParams()
      .set("q", query.trim())
      .set("limit", String(limit));

    try {
      const items = await firstValueFrom(
        this.http.get<AdminCompanyLookup[]>("/api/admin/companies/lookup", {
          params,
        }),
      );

      this.companyLookupCache.set(cacheKey, {
        items,
        expiresAt: Date.now() + 60_000,
      });

      return items;
    } catch (error) {
      this.errorMessage.set(readError(error));

      throw error;
    }
  }

  async addCompany(
    input: Omit<AdminCompany, "id" | "createdAt">,
  ): Promise<AdminCompany> {
    /*
     * Cache doluysa kullanıcıya hızlı feedback için
     * client-side kontrol yapılır.
     *
     * Asıl güvenilir unique kontrolü backend'dedir.
     */
    const normalizedName = normalizeName(input.name);

    if (
      this.companies().some(
        (company) => normalizeName(company.name) === normalizedName,
      )
    ) {
      const error = new Error(
        "Bu şirket adıyla kayıtlı başka bir şirket bulunuyor.",
      );

      this.errorMessage.set(error.message);

      throw error;
    }

    const saved = mapCompany(
      await this.request(() =>
        firstValueFrom(
          this.http.post<AdminCompanyApi>(
            "/api/admin/companies",
            companyPayload(input),
          ),
        ),
      ),
    );

    this.upsertCompany(saved, true);

    this.clearCompanyLookupCache();

    return saved;
  }

  async updateCompany(
    id: string,
    input: Omit<AdminCompany, "id" | "createdAt">,
  ): Promise<void> {
    const normalizedName = normalizeName(input.name);

    if (
      this.companies().some(
        (company) =>
          company.id !== id && normalizeName(company.name) === normalizedName,
      )
    ) {
      const error = new Error(
        "Bu şirket adıyla kayıtlı başka bir şirket bulunuyor.",
      );

      this.errorMessage.set(error.message);

      throw error;
    }

    const saved = mapCompany(
      await this.request(() =>
        firstValueFrom(
          this.http.put<AdminCompanyApi>(
            `/api/admin/companies/${id}`,
            companyPayload(input),
          ),
        ),
      ),
    );

    this.upsertCompany(saved);

    this.clearCompanyLookupCache();
  }

  async toggleCompany(id: string): Promise<void> {
    let company = this.companyById(id);

    if (!company) {
      company = await this.getCompany(id);
    }

    const saved = mapCompany(
      await this.request(() =>
        firstValueFrom(
          this.http.patch<AdminCompanyApi>(
            `/api/admin/companies/${id}/status`,
            {
              active: !company!.isActive,
            },
          ),
        ),
      ),
    );

    this.upsertCompany(saved);

    this.clearCompanyLookupCache();
  }

  async deleteCompany(id: string): Promise<void> {
    await this.request(() =>
      firstValueFrom(this.http.delete<void>(`/api/admin/companies/${id}`)),
    );

    this.companies.update((items) =>
      items.map((item) =>
        item.id === id
          ? {
              ...item,
              isActive: false,
            }
          : item,
      ),
    );

    this.clearCompanyLookupCache();
  }

  async addUser(
    input: Omit<AdminUser, "id" | "createdAt" | "mustChangePassword"> & {
      temporaryPassword?: string;
    },
  ): Promise<AdminUserCredential> {
    this.ensureUniqueUsername(input.username);

    const result = await this.request(() =>
      firstValueFrom(
        this.http.post<AdminUserCredentialApi>(
          "/api/admin/users",
          userPayload(input),
        ),
      ),
    );

    const saved = mapUser(result.user);

    this.upsertUser(saved, true);

    return {
      user: saved,
      temporaryPassword: result.temporaryPassword,
    };
  }

  async updateUser(
    id: string,
    input: Omit<AdminUser, "id" | "createdAt" | "mustChangePassword"> & {
      temporaryPassword?: string;
    },
  ): Promise<void> {
    this.ensureUniqueUsername(input.username, id);

    const saved = mapUser(
      await this.request(() =>
        firstValueFrom(
          this.http.put<AdminUserApi>(
            `/api/admin/users/${id}`,
            userPayload(input),
          ),
        ),
      ),
    );

    this.upsertUser(saved);
  }

  async toggleUser(id: string): Promise<void> {
    let user = this.userById(id);

    if (!user) {
      user = await this.getUser(id);
    }

    const saved = mapUser(
      await this.request(() =>
        firstValueFrom(
          this.http.patch<AdminUserApi>(`/api/admin/users/${id}/status`, {
            active: !user!.isActive,
          }),
        ),
      ),
    );

    this.upsertUser(saved);
  }

  async deleteUser(id: string): Promise<void> {
    await this.request(() =>
      firstValueFrom(this.http.delete<void>(`/api/admin/users/${id}`)),
    );

    this.users.update((items) => items.filter((item) => item.id !== id));
  }

  async resetTemporaryPassword(
    id: string,
    temporaryPassword?: string,
  ): Promise<AdminUserCredential> {
    const result = await this.request(() =>
      firstValueFrom(
        this.http.put<AdminUserCredentialApi>(
          `/api/admin/users/${id}/temporary-password`,
          {
            temporaryPassword: temporaryPassword ?? "",
          },
        ),
      ),
    );

    const saved = mapUser(result.user);

    this.upsertUser(saved);

    return {
      user: saved,
      temporaryPassword: result.temporaryPassword,
    };
  }

  private ensureUniqueUsername(username: string, excludedId?: string): void {
    const normalized = username.trim().toLocaleLowerCase("tr-TR");

    if (
      this.users().some(
        (user) =>
          user.id !== excludedId &&
          user.username.trim().toLocaleLowerCase("tr-TR") === normalized,
      )
    ) {
      const error = new Error("Bu kullanıcı adı zaten kullanılıyor.");

      this.errorMessage.set(error.message);

      throw error;
    }
  }

  /**
   * Liste sayfalarının mevcut davranışını korur.
   *
   * Edit formları artık bunu çağırmadığı için
   * "Düzenle" tıklamasında iki büyük GET çalışmaz.
   */
  private async load(): Promise<void> {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    try {
      const usersRequest = firstValueFrom(
        this.http.get<AdminUserApi[]>("/api/admin/users"),
      );

      const companies =
        this.auth.currentUser()?.role === "SUPERUSER"
          ? await firstValueFrom(
              this.http.get<AdminCompanyApi[]>("/api/admin/companies"),
            )
          : [this.authenticatedCompanyApi()];

      const users = await usersRequest;

      const mappedCompanies = companies.map(mapCompany);
      this.companies.set(mappedCompanies);

      this.users.set(users.map(mapUser));

      this.hasLoadedLists = true;
      this.listsLoadedAt = Date.now();
    } catch (error: unknown) {
      this.hasLoadedLists = false;
      this.errorMessage.set(readError(error));

      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  private async request<T>(operation: () => Promise<T>): Promise<T> {
    if (this.isMutating()) {
      throw new Error("Başka bir işlem devam ediyor.");
    }

    this.isMutating.set(true);
    this.errorMessage.set(null);

    try {
      return await operation();
    } catch (error) {
      this.errorMessage.set(readError(error));

      throw error;
    } finally {
      this.isMutating.set(false);
    }
  }

  private upsertCompany(company: AdminCompany, prependIfMissing = false): void {
    this.companies.update((items) => {
      const exists = items.some((item) => item.id === company.id);

      if (!exists) {
        return prependIfMissing ? [company, ...items] : [...items, company];
      }

      return items.map((item) => (item.id === company.id ? company : item));
    });
  }

  private upsertUser(user: AdminUser, prependIfMissing = false): void {
    this.users.update((items) => {
      const exists = items.some((item) => item.id === user.id);

      if (!exists) {
        return prependIfMissing ? [user, ...items] : [...items, user];
      }

      return items.map((item) => (item.id === user.id ? user : item));
    });
  }

  private clearCompanyLookupCache(): void {
    this.companyLookupCache.clear();
  }

  private authenticatedCompanyApi(): AdminCompanyApi {
    const company = this.companyContext.profile();
    return {
      id: company.id,
      name: company.name,
      taxNumber: company.taxNumber ?? "",
      taxOffice: company.taxOffice ?? "",
      phone: company.phone,
      email: company.email,
      address: company.address,
      logoUrl: company.logoUrl ?? null,
      active: true,
      createdAt: "",
    };
  }

  private authenticatedCompany(): AdminCompany {
    return mapCompany(this.authenticatedCompanyApi());
  }

  private async hydrateCompanyLogo(
    company: AdminCompany,
  ): Promise<AdminCompany> {
    if (!company.logoUrl?.startsWith("/api/")) return company;
    try {
      const blob = await firstValueFrom(
        this.http.get(company.logoUrl, { responseType: "blob" }),
      );
      const hydrated = { ...company, logoUrl: await blobToDataUrl(blob) };
      this.upsertCompany(hydrated);
      return hydrated;
    } catch {
      return company;
    }
  }
}

interface AdminCompanyApi extends Omit<AdminCompany, "isActive"> {
  active: boolean;
}

interface AdminUserApi extends Omit<AdminUser, "isActive"> {
  active: boolean;
  lastLoginAt?: string | null;
}

interface AdminUserCredentialApi {
  user: AdminUserApi;
  temporaryPassword: string;
}

function mapCompany(value: AdminCompanyApi): AdminCompany {
  return {
    ...value,
    isActive: value.active,
  };
}

function mapUser(value: AdminUserApi): AdminUser {
  return {
    ...value,
    isActive: value.active,
  };
}

function companyPayload(input: Omit<AdminCompany, "id" | "createdAt">) {
  return {
    name: input.name,

    taxNumber: input.taxNumber,

    taxOffice: input.taxOffice,

    phone: input.phone,

    email: input.email,

    address: input.address,

    active: input.isActive,

    /*
     * null -> backend mevcut logoyu korur.
     */
    logoDataUrl: input.logoUrl,
  };
}

function userPayload(
  input: Omit<AdminUser, "id" | "createdAt" | "mustChangePassword"> & {
    temporaryPassword?: string;
  },
) {
  return {
    firstName: input.firstName,

    lastName: input.lastName,

    username: input.username,

    phone: input.phone,

    companyId: input.companyId,

    role: input.role,

    temporaryPassword: input.temporaryPassword ?? "",

    active: input.isActive,
  };
}

function readError(error: unknown): string {
  const detail = (
    error as {
      error?: {
        detail?: unknown;
      };
    }
  )?.error?.detail;

  return typeof detail === "string" ? detail : "Yönetim işlemi tamamlanamadı.";
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Logo okunamadı."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(blob);
  });
}

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}
