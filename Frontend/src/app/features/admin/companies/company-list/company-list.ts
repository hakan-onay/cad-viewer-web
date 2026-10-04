import {
  Component,
  computed,
  effect,
  inject,
  OnDestroy,
  signal,
} from "@angular/core";
import { RouterLink } from "@angular/router";
import { AuthenticatedImageDirective } from "../../../../core/directives/authenticated-image.directive";
import { AdminApiService } from "../../../../core/services/admin-mock.service";
import { AppNavigation } from "../../../../layout/app-navigation/app-navigation";

type ToastType = "success" | "error" | "warning" | "info";

interface CompanyListToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

@Component({
  selector: "app-company-list",
  standalone: true,
  imports: [RouterLink, AppNavigation, AuthenticatedImageDirective],
  templateUrl: "./company-list.html",
  styleUrl: "./company-list.scss",
})
export class CompanyList implements OnDestroy {
  readonly admin = inject(AdminApiService);

  readonly pendingCompanyId = signal<string | null>(null);

  readonly pendingCompany = computed(() => {
    const id = this.pendingCompanyId();
    return id ? (this.admin.companyById(id) ?? null) : null;
  });

  readonly toast = signal<CompanyListToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  constructor() {
    /*
     * Admin servisindeki hata mesajlarını şirket listesinde de uygulamanın
     * ortak 5 saniyelik toast sisteminde göster.
     */
    effect(() => {
      const message = this.admin.errorMessage();

      if (!message) {
        return;
      }

      this.showToast("error", message);

      queueMicrotask(() => {
        if (this.admin.errorMessage() === message) {
          this.admin.errorMessage.set(null);
        }
      });
    });
  }

  ngOnDestroy(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  requestToggleCompany(id: string): void {
    if (this.admin.isMutating()) {
      return;
    }

    const company = this.admin.companyById(id);

    if (!company) {
      this.showToast(
        "error",
        "Şirket bilgisi bulunamadı. Listeyi yenileyip tekrar deneyin.",
      );
      return;
    }

    this.pendingCompanyId.set(id);
  }

  cancelToggleCompany(): void {
    if (this.admin.isMutating()) {
      return;
    }

    this.pendingCompanyId.set(null);
  }

  async confirmToggleCompany(): Promise<void> {
    const company = this.pendingCompany();

    if (!company || this.admin.isMutating()) {
      return;
    }

    const wasActive = company.isActive;

    try {
      await this.admin.toggleCompany(company.id);

      this.pendingCompanyId.set(null);

      this.showToast(
        "success",
        wasActive
          ? `${company.name} pasif duruma alındı.`
          : `${company.name} aktif duruma alındı.`,
        wasActive ? "Şirket pasifleştirildi" : "Şirket aktifleştirildi",
      );
    } catch (error: unknown) {
      /*
       * AdminApiService errorMessage yayınlıyorsa constructor effect'i toast'ı
       * gösterecek. Servis mesaj üretmediyse güvenli bir fallback göster.
       */
      if (!this.admin.errorMessage()) {
        this.showToast(
          "error",
          error instanceof Error
            ? error.message
            : "Şirket durumu güncellenemedi.",
        );
      }
    }
  }

  showToast(
    type: ToastType,
    message: string,
    title = this.defaultToastTitle(type),
  ): void {
    const cleanTitle = title.trim();
    const cleanMessage = message.trim();

    if (!cleanTitle && !cleanMessage) {
      return;
    }

    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set({
      id: ++this.toastSequence,
      type,
      title: cleanTitle,
      message: cleanMessage,
    });

    this.toastTimer = window.setTimeout(() => {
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

  private defaultToastTitle(type: ToastType): string {
    switch (type) {
      case "success":
        return "İşlem tamamlandı";
      case "warning":
        return "Dikkat";
      case "error":
        return "İşlem başarısız";
      default:
        return "Bilgi";
    }
  }
}
