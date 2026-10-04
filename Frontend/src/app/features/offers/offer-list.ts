import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  computed,
  inject,
  signal,
} from "@angular/core";
import { RouterLink } from "@angular/router";

import { OfferApiService } from "../../core/services/offer-api";
import { CompanyContextService } from "../../core/services/company-context";
import { AppNavigation } from "../../layout/app-navigation/app-navigation";

/* =========================================================
   DELETE TARGET
   ========================================================= */

interface DeleteTarget {
  id: string;
  offerNumber: string;
  subject: string;
}

/* =========================================================
   TOAST
   Teklif Hazırla ekranındaki sistemle aynı model
   ========================================================= */

type ToastType = "success" | "warning" | "error" | "info";

interface AppToast {
  type: ToastType;
  title: string;
  message: string;
}

@Component({
  selector: "app-offer-list",

  imports: [RouterLink, AppNavigation],

  templateUrl: "./offer-list.html",
  styleUrl: "./offer-list.scss",

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OfferList {
  /* =======================================================
     SERVICES
     ======================================================= */

  readonly api = inject(OfferApiService);

  readonly company = inject(CompanyContextService);

  private readonly destroyRef = inject(DestroyRef);

  /* =======================================================
     DELETE
     ======================================================= */

  readonly deleteTarget = signal<DeleteTarget | null>(null);

  /* =======================================================
     TOAST
     ======================================================= */

  readonly toast = signal<AppToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  /* =======================================================
     SEARCH
     ======================================================= */

  /**
   * Liste numarası veya adres ile arama.
   */
  readonly searchTerm = signal("");

  /**
   * GET /api/offers özetinde adres alanı olmadığı için
   * liste yüklendikten sonra detay endpointlerinden
   * adresleri sessizce topluyoruz.
   */
  readonly addressByOfferId = signal<Record<string, string>>({});

  /* =======================================================
     COMPUTED
     ======================================================= */

  readonly visibleOffers = computed(() => {
    const query = normalizeSearch(this.searchTerm());

    const offers = this.api.offers();

    if (!query) {
      return offers;
    }

    const addresses = this.addressByOfferId();

    return offers.filter((offer) => {
      const offerNumber = normalizeSearch(offer.offerNumber);

      const address = normalizeSearch(addresses[offer.id] ?? "");

      return offerNumber.includes(query) || address.includes(query);
    });
  });

  readonly totalValue = computed(() =>
    this.api.offers().reduce((sum, offer) => sum + (offer.grandTotal ?? 0), 0),
  );

  readonly cadOfferCount = computed(
    () => this.api.offers().filter((offer) => !!offer.sourceProjectId).length,
  );

  /* =======================================================
     CONSTRUCTOR
     ======================================================= */

  constructor() {
    /*
     * Component kapatıldığında açık toast timer'ı
     * bellekte kalmasın.
     */
    this.destroyRef.onDestroy(() => {
      if (this.toastTimer) {
        clearTimeout(this.toastTimer);

        this.toastTimer = null;
      }
    });

    void this.initialize();
  }

  /* =======================================================
     INITIALIZE
     ======================================================= */

  private async initialize(): Promise<void> {
    /*
     * Önce varsa eski hata mesajını temizle.
     */
    this.api.errorMessage.set(null);

    await this.api.load();

    /*
     * Teklif listesi yüklenirken hata oluştuysa
     * standart toast göster.
     */
    if (this.api.errorMessage()) {
      this.showToast(
        "error",
        "Teklifler yüklenemedi",
        this.api.errorMessage() ??
          "Teklif listesi yüklenirken bir hata oluştu.",
      );

      return;
    }

    const offers = this.api.offers();

    /*
     * Teklif özet endpointinde adres olmadığı için
     * detay endpointlerinden adresleri sessizce getir.
     */
    const addressEntries = await Promise.all(
      offers.map(async (offer) => {
        try {
          const detail = await this.api.getQuiet(offer.id);

          const address = detail?.materialEstimate?.header?.address;

          return [
            offer.id,

            typeof address === "string" ? address : "",
          ] as const;
        } catch {
          /*
           * Bir teklifin adresi alınamazsa
           * tüm listeyi bozma.
           */
          return [offer.id, ""] as const;
        }
      }),
    );

    this.addressByOfferId.set(Object.fromEntries(addressEntries));
  }

  /* =======================================================
     SEARCH
     ======================================================= */

  updateSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
  }

  clearSearch(): void {
    this.searchTerm.set("");
  }

  offerAddress(id: string): string {
    return this.addressByOfferId()[id] ?? "";
  }

  /* =======================================================
     DELETE REQUEST
     ======================================================= */

  requestDelete(id: string, offerNumber: string, subject: string): void {
    if (this.api.isSaving()) {
      return;
    }

    /*
     * Önce ekrandaki eski uyarıları temizle.
     */
    this.api.errorMessage.set(null);

    this.closeToast();

    this.deleteTarget.set({
      id,
      offerNumber,
      subject,
    });
  }

  /* =======================================================
     DELETE CANCEL
     ======================================================= */

  cancelDelete(): void {
    if (this.api.isSaving()) {
      return;
    }

    this.deleteTarget.set(null);
  }

  /* =======================================================
     DELETE CONFIRM
     ======================================================= */

  async confirmDelete(): Promise<void> {
    const target = this.deleteTarget();

    if (!target || this.api.isSaving()) {
      return;
    }

    /*
     * Önce eski API hatasını temizle.
     */
    this.api.errorMessage.set(null);

    const removed = await this.api.remove(target.id);

    /*
     * Silme başarısız.
     */
    if (!removed) {
      const message =
        this.api.errorMessage() ??
        `${target.offerNumber} numaralı liste silinemedi.`;

      this.showToast("error", "Liste silinemedi", message);

      return;
    }

    /*
     * Silinen teklifin adres cache'ini de temizle.
     */
    this.addressByOfferId.update((values) => {
      const next = {
        ...values,
      };

      delete next[target.id];

      return next;
    });

    /*
     * Modalı kapat.
     */
    this.deleteTarget.set(null);

    /*
     * API servisinde kalmış eski hata varsa temizle.
     */
    this.api.errorMessage.set(null);

    /*
     * Sağ altta başarı toastı.
     */
    this.showToast(
      "success",
      "Liste silindi",
      `${target.offerNumber} numaralı liste başarıyla silindi.`,
    );
  }

  /* =======================================================
     TOAST
     ======================================================= */

  private showToast(type: ToastType, title: string, message: string): void {
    /*
     * Önce önceki timer'ı iptal et.
     */
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);

      this.toastTimer = null;
    }

    /*
     * Yeni toastı göster.
     */
    this.toast.set({
      type,
      title,
      message,
    });

    /*
     * Teklif Hazırla ekranındakiyle aynı şekilde
     * 5 saniye sonra otomatik kapat.
     */
    this.toastTimer = setTimeout(() => {
      this.toast.set(null);

      this.toastTimer = null;
    }, 5000);
  }

  closeToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);

      this.toastTimer = null;
    }

    this.toast.set(null);
  }

  /* =======================================================
     ESCAPE
     ======================================================= */

  @HostListener("document:keydown.escape")
  closeDeleteWithEscape(): void {
    /*
     * Önce açık silme modalını kapat.
     */
    if (this.deleteTarget() && !this.api.isSaving()) {
      this.deleteTarget.set(null);

      return;
    }

    /*
     * Modal yoksa açık toastı kapat.
     */
    if (this.toast()) {
      this.closeToast();
    }
  }

  /* =======================================================
     FORMAT CURRENCY
     ======================================================= */

  formatCurrency(value: number): string {
    return (value ?? 0).toLocaleString("tr-TR", {
      style: "currency",
      currency: "TRY",
    });
  }

  /* =======================================================
     FORMAT DATE
     ======================================================= */

  formatDate(value: string): string {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Tarih yok";
    }

    return new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "medium",
    }).format(date);
  }
}

/* =========================================================
   SEARCH NORMALIZER
   ========================================================= */

function normalizeSearch(value: string): string {
  return value.trim().toLocaleLowerCase("tr-TR").replace(/\s+/g, " ");
}
