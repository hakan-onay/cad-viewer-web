import { HttpClient } from "@angular/common/http";
import { inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";

import type { MaterialUnit } from "../models/material-estimate";

export type MaterialCatalogScope = "COMPANY" | "SYSTEM";

export interface MaterialSuggestion {
  id: string;
  name: string;
  defaultUnit: MaterialUnit;
  usageCount: number;
  scope: MaterialCatalogScope;
}

interface AdminMaterialPage {
  content: MaterialSuggestion[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

interface SearchCacheEntry {
  expiresAt: number;
  values: MaterialSuggestion[];
}

@Injectable({ providedIn: "root" })
export class MaterialCatalogService {
  readonly minimumSearchLength = 2;

  private static readonly SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
  private static readonly SEARCH_CACHE_LIMIT = 120;

  private readonly http = inject(HttpClient);
  private readonly searchCache = new Map<string, SearchCacheEntry>();
  private requestVersion = 0;
  private adminRequestVersion = 0;

  readonly suggestions = signal<MaterialSuggestion[]>([]);
  readonly companyMaterials = signal<MaterialSuggestion[]>([]);
  readonly adminSystemMaterials = signal<MaterialSuggestion[]>([]);

  readonly isLoading = signal(false);
  readonly isManaging = signal(false);
  readonly isAdminSystemLoading = signal(false);
  readonly isSaving = signal(false);
  readonly errorMessage = signal<string | null>(null);

  readonly adminSystemPage = signal(0);
  readonly adminSystemPageSize = signal(100);
  readonly adminSystemTotalElements = signal(0);
  readonly adminSystemTotalPages = signal(0);
  readonly adminSystemQuery = signal("");

  /** CAD / Teklif autocomplete. Tekrarlanan aramalar 5 dk RAM cache'den döner. */
  async search(query: string): Promise<void> {
    const normalized = normalizeSearch(query);
    const version = ++this.requestVersion;

    this.errorMessage.set(null);

    if (normalized.length < this.minimumSearchLength) {
      this.suggestions.set([]);
      this.isLoading.set(false);
      return;
    }

    const cached = this.searchCache.get(normalized);
    const now = Date.now();

    if (cached && cached.expiresAt > now) {
      this.suggestions.set(cached.values);
      this.isLoading.set(false);
      this.errorMessage.set(null);
      return;
    }

    if (cached) {
      this.searchCache.delete(normalized);
    }

    this.isLoading.set(true);

    try {
      const values = await firstValueFrom(
        this.http.get<MaterialSuggestion[]>("/api/material-catalog", {
          params: { q: normalized },
        }),
      );

      if (version !== this.requestVersion) return;

      this.rememberSearch(normalized, values);
      this.suggestions.set(values);
      this.errorMessage.set(null);
    } catch (error) {
      if (version === this.requestVersion) {
        this.suggestions.set([]);
        this.errorMessage.set(apiError(error));
      }
    } finally {
      if (version === this.requestVersion) {
        this.isLoading.set(false);
      }
    }
  }

  async loadCompanyMaterials(): Promise<void> {
    if (this.isManaging()) return;

    this.isManaging.set(true);
    this.errorMessage.set(null);

    try {
      const values = await firstValueFrom(
        this.http.get<MaterialSuggestion[]>("/api/material-catalog/manage"),
      );
      this.companyMaterials.set(values);
    } catch (error) {
      this.companyMaterials.set([]);
      this.errorMessage.set(apiError(error));
    } finally {
      this.isManaging.set(false);
    }
  }

  async add(name: string, defaultUnit: MaterialUnit): Promise<MaterialSuggestion | null> {
    const trimmedName = name.trim();
    if (!trimmedName || this.isSaving()) return null;
    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      const saved = await firstValueFrom(
        this.http.post<MaterialSuggestion>("/api/material-catalog", {
          name: trimmedName,
          defaultUnit,
        }),
      );

      this.companyMaterials.update((items) =>
        upsertSorted(items, saved),
      );
      this.invalidateSearchCache();
      return saved;
    } catch (error) {
      this.errorMessage.set(apiError(error));
      return null;
    } finally {
      this.isSaving.set(false);
    }
  }

  async update(id: string, name: string, defaultUnit: MaterialUnit): Promise<MaterialSuggestion | null> {
    if (this.isSaving()) return null;
    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      const saved = await firstValueFrom(
        this.http.put<MaterialSuggestion>(`/api/material-catalog/${id}`, {
          name,
          defaultUnit,
        }),
      );

      this.companyMaterials.update((items) =>
        upsertSorted(items, saved),
      );
      this.invalidateSearchCache();
      return saved;
    } catch (error) {
      this.errorMessage.set(apiError(error));
      return null;
    } finally {
      this.isSaving.set(false);
    }
  }

  async remove(id: string): Promise<boolean> {
    if (this.isSaving()) return false;
    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      await firstValueFrom(
        this.http.delete<void>(`/api/material-catalog/${id}`),
      );
      this.companyMaterials.update((items) => items.filter((item) => item.id !== id));
      this.invalidateSearchCache();
      return true;
    } catch (error) {
      this.errorMessage.set(apiError(error));
      return false;
    } finally {
      this.isSaving.set(false);
    }
  }

  /** SuperUser ortak katalog ekranı: server-side sayfalama. */
  async loadAdminSystemMaterials(
    page = this.adminSystemPage(),
    query = this.adminSystemQuery(),
  ): Promise<void> {
    const version = ++this.adminRequestVersion;

    this.isAdminSystemLoading.set(true);
    this.errorMessage.set(null);

    try {
      const result = await firstValueFrom(
        this.http.get<AdminMaterialPage>("/api/admin/material-catalog", {
          params: {
            page,
            size: this.adminSystemPageSize(),
            q: query.trim(),
          },
        }),
      );

      if (version !== this.adminRequestVersion) return;

      this.adminSystemMaterials.set(result.content);
      this.adminSystemPage.set(result.page);
      this.adminSystemPageSize.set(result.size);
      this.adminSystemTotalElements.set(result.totalElements);
      this.adminSystemTotalPages.set(result.totalPages);
      this.adminSystemQuery.set(query.trim());
    } catch (error) {
      if (version === this.adminRequestVersion) {
        this.adminSystemMaterials.set([]);
        this.errorMessage.set(apiError(error));
      }
    } finally {
      if (version === this.adminRequestVersion) {
        this.isAdminSystemLoading.set(false);
      }
    }
  }

  async addSystem(name: string, defaultUnit: MaterialUnit): Promise<MaterialSuggestion | null> {
    if (this.isSaving()) return null;
    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      const saved = await firstValueFrom(
        this.http.post<MaterialSuggestion>("/api/admin/material-catalog", {
          name,
          defaultUnit,
        }),
      );
      this.invalidateSearchCache();
      return saved;
    } catch (error) {
      this.errorMessage.set(apiError(error));
      return null;
    } finally {
      this.isSaving.set(false);
    }
  }

  async updateSystem(id: string, name: string, defaultUnit: MaterialUnit): Promise<MaterialSuggestion | null> {
    if (this.isSaving()) return null;
    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      const saved = await firstValueFrom(
        this.http.put<MaterialSuggestion>(`/api/admin/material-catalog/${id}`, {
          name,
          defaultUnit,
        }),
      );

      this.adminSystemMaterials.update((items) => upsertSorted(items, saved));
      this.invalidateSearchCache();
      return saved;
    } catch (error) {
      this.errorMessage.set(apiError(error));
      return null;
    } finally {
      this.isSaving.set(false);
    }
  }

  async removeSystem(id: string): Promise<boolean> {
    if (this.isSaving()) return false;
    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      await firstValueFrom(
        this.http.delete<void>(`/api/admin/material-catalog/${id}`),
      );

      this.adminSystemMaterials.update((items) => items.filter((item) => item.id !== id));
      this.adminSystemTotalElements.update((value) => Math.max(0, value - 1));
      this.invalidateSearchCache();
      return true;
    } catch (error) {
      this.errorMessage.set(apiError(error));
      return false;
    } finally {
      this.isSaving.set(false);
    }
  }

  clear(): void {
    ++this.requestVersion;
    this.suggestions.set([]);
    this.isLoading.set(false);
  }

  private rememberSearch(query: string, values: MaterialSuggestion[]): void {
    if (this.searchCache.size >= MaterialCatalogService.SEARCH_CACHE_LIMIT) {
      const oldestKey = this.searchCache.keys().next().value as string | undefined;
      if (oldestKey) this.searchCache.delete(oldestKey);
    }

    this.searchCache.set(query, {
      expiresAt: Date.now() + MaterialCatalogService.SEARCH_CACHE_TTL_MS,
      values,
    });
  }

  private invalidateSearchCache(): void {
    this.searchCache.clear();
  }
}

function normalizeSearch(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}

function upsertSorted(
  items: MaterialSuggestion[],
  saved: MaterialSuggestion,
): MaterialSuggestion[] {
  return [
    ...items.filter((item) => item.id !== saved.id),
    saved,
  ].sort((a, b) => a.name.localeCompare(b.name, "tr-TR"));
}

function apiError(error: unknown): string {
  const detail = (error as { error?: { detail?: unknown } })?.error?.detail;

  return typeof detail === "string"
    ? detail
    : "Malzeme kataloğu işlemi tamamlanamadı.";
}
