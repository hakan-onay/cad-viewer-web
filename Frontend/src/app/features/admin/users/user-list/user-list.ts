import {
  Component,
  computed,
  effect,
  inject,
  OnDestroy,
  signal,
} from "@angular/core";

import { ActivatedRoute, Router, RouterLink } from "@angular/router";

import { AuthenticatedImageDirective } from "../../../../core/directives/authenticated-image.directive";
import { AdminApiService } from "../../../../core/services/admin-mock.service";
import { AuthService } from "../../../../core/services/auth";
import { AppNavigation } from "../../../../layout/app-navigation/app-navigation";

import type { AdminCompany } from "../../../../core/models/admin-company.model";

type ToastType = "success" | "error" | "warning" | "info";

interface UserListToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

@Component({
  selector: "app-user-list",
  standalone: true,
  imports: [RouterLink, AuthenticatedImageDirective, AppNavigation],
  templateUrl: "./user-list.html",
  styleUrl: "./user-list.scss",
})
export class UserList implements OnDestroy {
  readonly admin = inject(AdminApiService);
  readonly auth = inject(AuthService);

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly selectedCompanyId = signal(
    this.route.snapshot.queryParamMap.get("companyId") ?? "",
  );

  readonly companySearch = signal("");

  readonly filteredCompanies = computed(() => {
    const search = this.companySearch().trim().toLocaleLowerCase("tr-TR");
    const companies = this.admin.companies();

    if (!search) {
      return companies;
    }

    return companies.filter((company) => {
      const name = company.name.toLocaleLowerCase("tr-TR");
      const email = (company.email ?? "").toLocaleLowerCase("tr-TR");
      const phone = (company.phone ?? "").toLocaleLowerCase("tr-TR");

      return (
        name.includes(search) ||
        email.includes(search) ||
        phone.includes(search)
      );
    });
  });

  readonly passwordUserId = signal<string | null>(null);
  readonly temporaryPassword = signal("");

  /**
   * Sunucunun ürettiği/kabul ettiği şifre.
   * Güvenlik nedeniyle yalnızca bu ekranda görüntülenir.
   */
  readonly issuedFor = signal<string | null>(null);
  readonly issuedPassword = signal("");
  readonly copied = signal(false);

  readonly pendingStatusUserId = signal<string | null>(null);
  readonly pendingDeleteUserId = signal<string | null>(null);

  readonly pendingStatusUser = computed(() => {
    const id = this.pendingStatusUserId();
    return id ? this.admin.userById(id) ?? null : null;
  });

  readonly pendingDeleteUser = computed(() => {
    const id = this.pendingDeleteUserId();
    return id ? this.admin.userById(id) ?? null : null;
  });

  readonly toast = signal<UserListToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  readonly selectedCompany = computed<AdminCompany | null>(() => {
    const companyId = this.selectedCompanyId();

    if (!companyId) {
      return null;
    }

    return (
      this.admin.companies().find((company) => company.id === companyId) ?? null
    );
  });

  readonly companyUsers = computed(() => {
    const companyId = this.selectedCompany()?.id;

    return companyId
      ? this.admin.users().filter((user) => user.companyId === companyId)
      : [];
  });

  readonly activeCount = computed(
    () => this.companyUsers().filter((user) => user.isActive).length,
  );

  constructor() {
    /*
     * Admin servisindeki hata mesajlarını diğer ekranlarla aynı
     * 5 saniyelik toast sistemine taşır.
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

    effect(() => {
      const company = this.admin.companies()[0];
      if (
        this.auth.currentUser()?.role === "COMPANY_ADMIN" &&
        company &&
        !this.selectedCompanyId()
      ) {
        this.selectedCompanyId.set(company.id);
      }
    });
  }

  ngOnDestroy(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  searchCompany(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.companySearch.set(value);
  }

  selectCompanyById(companyId: string): void {
    if (!companyId) {
      return;
    }

    this.selectedCompanyId.set(companyId);

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        companyId,
      },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
  }

  companyLogo(company: AdminCompany): string | null {
    const data = company as unknown as {
      logoUrl?: string | null;
      logo?: string | null;
      logoPath?: string | null;
      companyLogoUrl?: string | null;
      sponsorLogoUrl?: string | null;
    };

    return (
      data.logoUrl ||
      data.companyLogoUrl ||
      data.logo ||
      data.logoPath ||
      data.sponsorLogoUrl ||
      null
    );
  }

  roleLabel(role: string): string {
    return role === "COMPANY_ADMIN" ? "Şirket Yöneticisi" : "Şirket Çalışanı";
  }

  isSuperuser(): boolean {
    return this.auth.currentUser()?.role === "SUPERUSER";
  }

  userDisplayName(id: string): string {
    const user = this.admin.userById(id);

    if (!user) {
      return "Kullanıcı";
    }

    return `${user.firstName} ${user.lastName}`.trim() || "Kullanıcı";
  }

  requestToggleUser(id: string): void {
    if (this.admin.isMutating()) {
      return;
    }

    const user = this.admin.userById(id);

    if (!user) {
      this.showToast(
        "error",
        "Kullanıcı bilgisi bulunamadı. Listeyi yenileyip tekrar deneyin.",
      );
      return;
    }

    this.pendingDeleteUserId.set(null);
    this.pendingStatusUserId.set(id);
  }

  cancelToggleUser(): void {
    if (this.admin.isMutating()) {
      return;
    }

    this.pendingStatusUserId.set(null);
  }

  async confirmToggleUser(): Promise<void> {
    const user = this.pendingStatusUser();

    if (!user || this.admin.isMutating()) {
      return;
    }

    const wasActive = user.isActive;
    const name = `${user.firstName} ${user.lastName}`.trim();

    try {
      await this.admin.toggleUser(user.id);

      this.pendingStatusUserId.set(null);

      this.showToast(
        "success",
        wasActive
          ? `${name} pasif duruma alındı.`
          : `${name} aktif duruma alındı.`,
        wasActive ? "Kullanıcı pasifleştirildi" : "Kullanıcı aktifleştirildi",
      );
    } catch (error: unknown) {
      if (!this.admin.errorMessage()) {
        this.showToast(
          "error",
          error instanceof Error
            ? error.message
            : "Kullanıcı durumu güncellenemedi.",
        );
      }
    }
  }

  requestDeleteUser(id: string): void {
    if (this.admin.isMutating()) {
      return;
    }

    const user = this.admin.userById(id);

    if (!user) {
      this.showToast(
        "error",
        "Kullanıcı bilgisi bulunamadı. Listeyi yenileyip tekrar deneyin.",
      );
      return;
    }

    this.pendingStatusUserId.set(null);
    this.pendingDeleteUserId.set(id);
  }

  cancelDeleteUser(): void {
    if (this.admin.isMutating()) {
      return;
    }

    this.pendingDeleteUserId.set(null);
  }

  async confirmDeleteUser(): Promise<void> {
    const user = this.pendingDeleteUser();

    if (!user || this.admin.isMutating()) {
      return;
    }

    const name = `${user.firstName} ${user.lastName}`.trim();

    try {
      await this.admin.deleteUser(user.id);

      this.pendingDeleteUserId.set(null);

      if (this.passwordUserId() === user.id) {
        this.closePasswordReset();
      }

      if (this.issuedFor() === user.id) {
        this.dismissIssued();
      }

      this.showToast(
        "success",
        `${name} şirket kullanıcılarından çıkarıldı.`,
        "Kullanıcı kaldırıldı",
      );
    } catch (error: unknown) {
      if (!this.admin.errorMessage()) {
        this.showToast(
          "error",
          error instanceof Error
            ? error.message
            : "Kullanıcı kaldırılamadı.",
        );
      }
    }
  }

  openPasswordReset(id: string): void {
    this.passwordUserId.set(id);
    this.temporaryPassword.set("");
    this.dismissIssued();
  }

  closePasswordReset(): void {
    this.passwordUserId.set(null);
    this.temporaryPassword.set("");
  }

  /**
   * Boş bırakılırsa sunucu üretir;
   * yazılırsa en az 12 karakter ve güçlü olmalı.
   */
  get canAssign(): boolean {
    const value = this.temporaryPassword();

    return (
      !this.admin.isMutating() &&
      (value.length === 0 ||
        (value.length >= 12 &&
          value.length <= 128 &&
          /[a-z]/.test(value) &&
          /[A-Z]/.test(value) &&
          /\d/.test(value) &&
          /[^A-Za-z0-9]/.test(value)))
    );
  }

  async resetTemporaryPassword(id: string): Promise<void> {
    if (!this.canAssign) {
      this.showToast(
        "warning",
        "Geçici şifre boş bırakılmalı veya en az 12 karakter olup büyük/küçük harf, rakam ve özel karakter içermelidir.",
        "Şifreyi kontrol edin",
      );
      return;
    }

    try {
      const result = await this.admin.resetTemporaryPassword(
        id,
        this.temporaryPassword(),
      );

      this.closePasswordReset();

      this.issuedFor.set(id);
      this.issuedPassword.set(result.temporaryPassword);
      this.copied.set(false);

      this.showToast(
        "success",
        `${this.userDisplayName(id)} için geçici şifre oluşturuldu.`,
        "Geçici şifre hazır",
      );
    } catch (error: unknown) {
      if (!this.admin.errorMessage()) {
        this.showToast(
          "error",
          error instanceof Error
            ? error.message
            : "Geçici şifre oluşturulamadı.",
        );
      }
    }
  }

  issuedUserName(): string {
    return this.userDisplayName(this.issuedFor() ?? "");
  }

  async copyIssued(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.issuedPassword());

      this.copied.set(true);

      this.showToast(
        "success",
        "Geçici şifre panoya kopyalandı.",
        "Şifre kopyalandı",
      );
    } catch {
      this.copied.set(false);

      this.showToast(
        "warning",
        "Tarayıcı pano erişimine izin vermedi. Şifreyi elle seçip kopyalayabilirsiniz.",
        "Kopyalama yapılamadı",
      );
    }
  }

  dismissIssued(): void {
    this.issuedFor.set(null);
    this.issuedPassword.set("");
    this.copied.set(false);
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
