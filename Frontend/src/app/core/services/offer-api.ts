import { HttpClient } from "@angular/common/http";
import { inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";

/**
 * Backend GET /api/offers response.
 *
 * Status sistemi projeden kaldırıldığı için burada status alanı yoktur.
 */
export interface OfferSummary {
  id: string;
  offerNumber: string;
  subject: string;
  related: string;
  sourceProjectId: string | null;
  sourceProjectName: string | null;
  grandTotal: number;
  itemCount: number;
  createdBy: string;
  createdAt?: string;
  updatedAt: string;
}

/**
 * Backend GET/POST/PUT /api/offers response.
 *
 * materialEstimate tipi burada bilinçli olarak `any` tutuluyor.
 * Böylece mevcut MaterialEstimateService snapshot tipiyle doğrudan
 * uyumlu kalıyor ve projedeki model dosyalarına yeni bağımlılık eklenmiyor.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface OfferDetail {
  id: string;
  offerNumber: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  materialEstimate: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sponsors?: any[];
  sourceProjectId: string | null;
  sourceRevisionNumber: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface OfferSavePayload {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  materialEstimate: any;
  sponsorIds: string[];
  sourceProjectId: string | null;
  sourceRevisionNumber: number | null;
}

@Injectable({
  providedIn: "root",
})
export class OfferApiService {

  private static readonly CACHE_TTL_MS = 15_000;

  private readonly http = inject(HttpClient);
  private hasLoadedOffers = false;
  private lastLoadedAt = 0;
  private loadTask: Promise<void> | null = null;

  readonly offers = signal<OfferSummary[]>([]);
  readonly isLoading = signal(false);
  readonly isSaving = signal(false);
  readonly errorMessage = signal<string | null>(null);

  async load(force = false): Promise<void> {
    const cacheIsFresh =
      this.hasLoadedOffers &&
      Date.now() - this.lastLoadedAt < OfferApiService.CACHE_TTL_MS;

    if (!force && cacheIsFresh) {
      return;
    }

    if (this.loadTask) {
      await this.loadTask;
      return;
    }

    this.loadTask = this.fetchOffers();

    try {
      await this.loadTask;
    } finally {
      this.loadTask = null;
    }
  }

  /**
   * CAD paneli gibi yalnızca mevcut teklifi bulmak isteyen yerler için.
   * Liste daha önce geldiyse ikinci bir HTTP isteği atmaz.
   */
  async ensureLoaded(): Promise<void> {
    if (this.hasLoadedOffers) return;
    await this.load();
  }

  private async fetchOffers(): Promise<void> {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    try {
      const values = await firstValueFrom(
        this.http.get<OfferSummary[]>("/api/offers"),
      );

      this.offers.set(values);
      this.hasLoadedOffers = true;
      this.lastLoadedAt = Date.now();
    } catch (error) {
      // Daha önce başarıyla yüklenmiş bir liste varsa geçici ağ hatasında
      // ekrandaki veriyi silmeyiz. İlk yükleme başarısızsa liste zaten boştur.
      if (!this.hasLoadedOffers) {
        this.offers.set([]);
      }

      this.hasLoadedOffers = false;
      this.lastLoadedAt = 0;
      this.errorMessage.set(apiError(error, "Teklifler yüklenemedi."));
    } finally {
      this.isLoading.set(false);
    }
  }

  async get(
    id: string,
  ): Promise<OfferDetail> {

    this.errorMessage.set(null);

    try {
      return await firstValueFrom(
        this.http.get<OfferDetail>(
          `/api/offers/${id}`,
        ),
      );
    } catch (error) {
      this.errorMessage.set(
        apiError(
          error,
          "Teklif yüklenemedi.",
        ),
      );

      throw error;
    }
  }

  /**
   * Liste ekranında adres bilgisini toplamak için kullanılan
   * sessiz detay çağrısı. Tek bir detay yüklenemezse global hata
   * mesajını bozmaz.
   */
  async getQuiet(
    id: string,
  ): Promise<OfferDetail | null> {
    try {
      return await firstValueFrom(
        this.http.get<OfferDetail>(
          `/api/offers/${id}`,
        ),
      );
    } catch {
      return null;
    }
  }

  async save(
    payload: OfferSavePayload,
    id: string | null = null,
  ): Promise<OfferDetail | null> {

    if (this.isSaving()) {
      return null;
    }

    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      const request = id
        ? this.http.put<OfferDetail>(
            `/api/offers/${id}`,
            payload,
          )
        : this.http.post<OfferDetail>(
            "/api/offers",
            payload,
          );

      const saved = await firstValueFrom(
        request,
      );

      /*
       * Kaydetme butonunu /api/offers GET çağrısına bağlamıyoruz.
       * Teklifler ekranı açıldığında load() zaten güncel listeyi getirir.
       */
      // Kaydetme sonrası bir sonraki liste isteği cache'e takılmadan
      // sunucudan güncel veriyi alsın.
      this.hasLoadedOffers = false;
      this.lastLoadedAt = 0;
      return saved;
    } catch (error) {
      this.errorMessage.set(
        apiError(
          error,
          id
            ? "Teklif değişiklikleri kaydedilemedi."
            : "Teklif kaydedilemedi.",
        ),
      );

      return null;
    } finally {
      this.isSaving.set(false);
    }
  }

  /**
   * Teklifi fiziksel olarak siler.
   *
   * Backend tenant kontrolünü CurrentUser üzerinden yapar.
   * Başarılı olduğunda listeyi tekrar GET beklemeden signal üzerinden
   * anında günceller.
   */
  async remove(
    id: string,
  ): Promise<boolean> {

    if (this.isSaving()) {
      return false;
    }

    this.isSaving.set(true);
    this.errorMessage.set(null);

    try {
      await firstValueFrom(
        this.http.delete<void>(
          `/api/offers/${id}`,
        ),
      );

      this.offers.update(
        (items) =>
          items.filter(
            (item) => item.id !== id,
          ),
      );

      // Signal zaten güncel olduğu için silme sonrası gereksiz GET atmayız.
      // Var olan cache'in yaşını da bu başarılı işlemle yenileriz.
      if (this.hasLoadedOffers) {
        this.lastLoadedAt = Date.now();
      }

      return true;
    } catch (error) {
      this.errorMessage.set(
        apiError(
          error,
          "Teklif silinemedi.",
        ),
      );

      return false;
    } finally {
      this.isSaving.set(false);
    }
  }
}

function apiError(
  error: unknown,
  fallback: string,
): string {

  const detail = (
    error as {
      error?: {
        detail?: unknown;
      };
    }
  )?.error?.detail;

  return typeof detail === "string"
    ? detail
    : fallback;
}
