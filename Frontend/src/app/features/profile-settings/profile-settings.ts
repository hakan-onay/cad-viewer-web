import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  HostListener,
  inject,
  OnDestroy,
  signal,
} from "@angular/core";

import { CompanyContextService } from "../../core/services/company-context";
import {
  ProfileApiService,
  type CompanyProfileDraft,
  type UserProfileDraft,
} from "../../core/services/profile-api";
import { ProjectSessionService } from "../../core/services/project-session";
import { SponsorApiService } from "../../core/services/sponsor-api";

type AccountField = "fullName" | "username" | "currentPassword";
type CompanyField =
  "name" | "phone" | "email" | "address" | "taxOffice" | "taxNumber";
type PasswordField = "currentPassword" | "newPassword" | "newPasswordAgain";

type ToastType = "success" | "error" | "warning" | "info";

interface ProfileToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

@Component({
  selector: "app-profile-settings",
  imports: [],
  templateUrl: "./profile-settings.html",
  styleUrl: "./profile-settings.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileSettings implements OnDestroy {
  readonly api = inject(ProfileApiService);
  readonly companyContext = inject(CompanyContextService);
  readonly sponsors = inject(SponsorApiService);

  private readonly session = inject(ProjectSessionService);

  readonly activeSection = signal<"account" | "company" | "security">(
    "account",
  );

  readonly accountSubmitAttempted = signal(false);
  readonly companySubmitAttempted = signal(false);
  readonly passwordSubmitAttempted = signal(false);

  readonly toast = signal<ProfileToast | null>(null);

  readonly pendingSponsorId = signal<string | null>(null);

  readonly pendingSponsor = computed(() => {
    const id = this.pendingSponsorId();

    if (!id) return null;

    return this.sponsors.sponsors().find((sponsor) => sponsor.id === id) ?? null;
  });

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  readonly canManageCompany = computed(
    () => this.api.profile()?.user.role === "COMPANY_ADMIN",
  );

  readonly userDraft = signal<UserProfileDraft>({
    fullName: "",
    username: "",
    currentPassword: "",
  });

  readonly companyDraft = signal<CompanyProfileDraft>({
    name: "",
    address: "",
    phone: "",
    email: "",
    taxOffice: "",
    taxNumber: "",
  });

  readonly currentPassword = signal("");
  readonly newPassword = signal("");
  readonly newPasswordAgain = signal("");

  constructor() {
    void this.sponsors.load();

    effect(() => {
      const profile = this.api.profile();
      if (!profile) return;

      this.userDraft.set({
        fullName: profile.user.fullName,
        username: profile.user.username,
        currentPassword: "",
      });

      this.companyDraft.set({
        name: profile.company.name,
        address: profile.company.address ?? "",
        phone: this.formatTurkishPhone(profile.company.phone ?? "", true),
        email: profile.company.email ?? "",
        taxOffice: profile.company.taxOffice ?? "",
        taxNumber: profile.company.taxNumber ?? "",
      });
    });

    /*
     * Offer Editor ile aynı toast mantığı:
     * servis mesajları tek toast state'ine düşer, yeni mesaj eski timer'ı sıfırlar
     * ve toast 5 saniye sonra otomatik kapanır.
     */
    effect(() => {
      const errorMessage = this.api.errorMessage();

      if (errorMessage) {
        this.showToast("error", errorMessage);
      }
    });

    effect(() => {
      const successMessage = this.api.successMessage();

      if (successMessage) {
        this.showToast("success", successMessage);
      }
    });
  }

  ngOnDestroy(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  @HostListener("window:keydown.escape")
  closeWithEscape(): void {
    if (this.pendingSponsorId()) {
      this.cancelRemoveSponsor();
      return;
    }

    if (this.api.isOpen()) this.close();
  }

  setSection(section: "account" | "company" | "security"): void {
    this.activeSection.set(section);
    this.closeToast();

    if (section !== "account") {
      this.accountSubmitAttempted.set(false);
    }

    if (section !== "company") {
      this.companySubmitAttempted.set(false);
    }

    if (section !== "security") {
      this.passwordSubmitAttempted.set(false);
    }
  }

  close(): void {
    this.pendingSponsorId.set(null);
    this.closeToast();
    this.accountSubmitAttempted.set(false);
    this.companySubmitAttempted.set(false);
    this.passwordSubmitAttempted.set(false);
    this.api.close();
  }

  updateUser(field: keyof UserProfileDraft, event: Event): void {
    const value = (event.target as HTMLInputElement).value;

    this.userDraft.update((draft) => ({
      ...draft,
      [field]: value,
    }));
  }

  updateCompany(field: keyof CompanyProfileDraft, event: Event): void {
    const input = event.target as HTMLInputElement | HTMLTextAreaElement;
    let value = input.value;

    if (field === "phone") {
      value = this.formatTurkishPhone(value, true);
      input.value = value;
    }

    if (field === "taxNumber") {
      value = value.replace(/\D/g, "").slice(0, 11);
      input.value = value;
    }

    this.companyDraft.update((draft) => ({
      ...draft,
      [field]: value,
    }));
  }

  accountError(field: AccountField): string | null {
    const draft = this.userDraft();

    switch (field) {
      case "fullName": {
        const value = draft.fullName.trim();

        if (!value) return "Ad soyad boş bırakılamaz.";
        if (value.length < 3) return "Ad soyad en az 3 karakter olmalıdır.";

        return null;
      }

      case "username": {
        const value = draft.username.trim().toLowerCase();

        if (!value) return "Kullanıcı adı boş bırakılamaz.";
        if (!/^[a-z0-9](?:[a-z0-9._-]{1,62}[a-z0-9])$/.test(value)) {
          return "3-64 karakter; harf, rakam, nokta, tire veya alt çizgi kullanın.";
        }

        return null;
      }

      case "currentPassword": {
        if (!this.hasUsernameChanged()) return null;

        if (!draft.currentPassword.trim()) {
          return "Kullanıcı adı değişikliği için mevcut şifrenizi girin.";
        }

        return null;
      }
    }
  }

  hasAccountErrors(): boolean {
    return (
      this.accountError("fullName") !== null ||
      this.accountError("username") !== null ||
      this.accountError("currentPassword") !== null
    );
  }

  companyError(field: CompanyField): string | null {
    const draft = this.companyDraft();

    switch (field) {
      case "name": {
        const value = draft.name.trim();

        if (!value) return "Şirket adı boş bırakılamaz.";
        if (value.length < 2) return "Şirket adı en az 2 karakter olmalıdır.";

        return null;
      }

      case "phone": {
        const nationalDigits = this.turkishNationalDigits(draft.phone);

        if (!nationalDigits) return "Telefon numarası boş bırakılamaz.";
        if (nationalDigits.length !== 10) {
          return "Telefon numarası +90 XXX XXX XX XX formatında 10 haneli olmalıdır.";
        }

        return null;
      }

      case "email": {
        const value = draft.email.trim();

        if (!value) return "Şirket e-postası boş bırakılamaz.";
        if (!this.isValidEmail(value)) {
          return "Geçerli bir şirket e-postası girin.";
        }

        return null;
      }

      case "address": {
        const value = draft.address.trim();

        if (!value) return "Adres boş bırakılamaz.";
        if (value.length < 5) return "Adresi biraz daha ayrıntılı girin.";

        return null;
      }

      case "taxOffice": {
        // Opsiyonel alan. Boş bırakılması kayıt işlemini engellemez.
        return null;
      }

      case "taxNumber": {
        const digits = draft.taxNumber.replace(/\D/g, "");

        // Opsiyonel alan; ancak kullanıcı bir değer girdiyse hane kontrolü yapılır.
        if (!digits) return null;
        if (digits.length !== 10 && digits.length !== 11) {
          return "Vergi numarası girilecekse 10 veya 11 haneli olmalıdır.";
        }

        return null;
      }
    }
  }

  hasCompanyErrors(): boolean {
    return (
      this.companyError("name") !== null ||
      this.companyError("phone") !== null ||
      this.companyError("email") !== null ||
      this.companyError("address") !== null ||
      this.companyError("taxOffice") !== null ||
      this.companyError("taxNumber") !== null
    );
  }

  passwordError(field: PasswordField): string | null {
    switch (field) {
      case "currentPassword":
        if (!this.currentPassword()) return "Mevcut şifrenizi girin.";
        return null;

      case "newPassword": {
        const password = this.newPassword();

        if (!password) return "Yeni şifre boş bırakılamaz.";
        if (password.length < 12) {
          return "Yeni şifre en az 12 karakter olmalıdır.";
        }
        if (!/[a-z]/.test(password)) {
          return "En az bir küçük harf kullanın.";
        }
        if (!/[A-Z]/.test(password)) {
          return "En az bir büyük harf kullanın.";
        }
        if (!/\d/.test(password)) {
          return "En az bir rakam kullanın.";
        }
        if (!/[^A-Za-z0-9]/.test(password)) {
          return "En az bir özel karakter kullanın.";
        }
        if (password === this.currentPassword()) {
          return "Yeni şifre mevcut şifrenizle aynı olamaz.";
        }

        return null;
      }

      case "newPasswordAgain":
        if (!this.newPasswordAgain()) {
          return "Yeni şifreyi tekrar girin.";
        }

        if (this.newPassword() !== this.newPasswordAgain()) {
          return "Yeni şifreler birbiriyle eşleşmiyor.";
        }

        return null;
    }
  }

  hasPasswordErrors(): boolean {
    return (
      this.passwordError("currentPassword") !== null ||
      this.passwordError("newPassword") !== null ||
      this.passwordError("newPasswordAgain") !== null
    );
  }

  /* =========================================================
     TOAST / UYARI
     Offer Editor ile aynı state + timer mantığı.
     ========================================================= */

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
      this.api.clearMessages();
    }, 5000);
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

  closeToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set(null);
    this.api.clearMessages();
  }

  async saveUser(): Promise<void> {
    this.accountSubmitAttempted.set(true);
    this.api.clearMessages();

    if (this.hasAccountErrors()) {
      this.api.errorMessage.set(
        "Hesap bilgileri kaydedilemedi. Kırmızı işaretli alanları kontrol edin.",
      );
      this.focusFirstInvalid();
      return;
    }

    const nextUsername = this.userDraft().username.trim().toLowerCase();
    const usernameChanged = nextUsername !== this.api.profile()?.user.username;

    if (usernameChanged && this.session.isDirty()) {
      this.api.errorMessage.set(
        "Kullanıcı adını değiştirmeden önce açık projedeki değişiklikleri kaydedin veya geri alın.",
      );
      return;
    }

    const updated = await this.api.updateUser({
      ...this.userDraft(),
      fullName: this.userDraft().fullName.trim(),
      username: nextUsername,
    });

    if (updated) {
      this.accountSubmitAttempted.set(false);

      this.userDraft.update((draft) => ({
        ...draft,
        currentPassword: "",
      }));

      if (usernameChanged) {
        this.api.close();
        await this.session.requestLogout();
      }
    }
  }

  async saveCompany(): Promise<void> {
    this.companySubmitAttempted.set(true);
    this.api.clearMessages();

    if (!this.canManageCompany()) {
      this.api.errorMessage.set(
        "Şirket bilgilerini yalnızca şirket yöneticisi değiştirebilir.",
      );
      return;
    }

    if (this.hasCompanyErrors()) {
      this.api.errorMessage.set(
        "Şirket bilgileri kaydedilemedi. Kırmızı işaretli alanları tamamlayın.",
      );
      this.focusFirstInvalid();
      return;
    }

    const draft = this.companyDraft();

    await this.api.updateCompany({
      name: draft.name.trim(),
      address: draft.address.trim(),
      phone: this.formatTurkishPhone(draft.phone).trim(),
      email: draft.email.trim(),
      taxOffice: draft.taxOffice.trim(),
      taxNumber: draft.taxNumber.replace(/\D/g, ""),
    });

    if (!this.api.errorMessage()) {
      this.companySubmitAttempted.set(false);
    }
  }

  async savePassword(): Promise<void> {
    this.passwordSubmitAttempted.set(true);
    this.api.clearMessages();

    if (this.hasPasswordErrors()) {
      this.api.errorMessage.set(
        "Şifre değiştirilemedi. Kırmızı işaretli alanları kontrol edin.",
      );
      this.focusFirstInvalid();
      return;
    }

    if (this.session.isDirty()) {
      this.api.errorMessage.set(
        "Parola değiştirmeden önce açık projedeki değişiklikleri kaydedin veya geri alın.",
      );
      return;
    }

    if (
      !(await this.api.changePassword(
        this.currentPassword(),
        this.newPassword(),
      ))
    ) {
      return;
    }

    this.currentPassword.set("");
    this.newPassword.set("");
    this.newPasswordAgain.set("");
    this.passwordSubmitAttempted.set(false);

    this.api.close();
    await this.session.requestLogout();
  }

  async onLogoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    if (!file) return;

    const validationError = this.validatePng(file);

    if (validationError) {
      this.api.errorMessage.set(validationError);
      input.value = "";
      return;
    }

    await this.api.uploadLogo(file);
    input.value = "";
  }

  async onSponsorSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);

    if (files.length === 0) return;

    this.api.clearMessages();
    let uploadedCount = 0;

    for (const file of files) {
      const validationError = this.validatePng(file);

      if (validationError) {
        this.api.errorMessage.set(`${file.name}: ${validationError}`);
        break;
      }

      if (!(await this.sponsors.upload(file))) {
        this.api.errorMessage.set(
          this.sponsors.errorMessage() || "Sponsor logosu yüklenemedi.",
        );
        break;
      }

      uploadedCount += 1;
    }

    if (uploadedCount > 0 && !this.api.errorMessage()) {
      this.api.successMessage.set(
        uploadedCount === 1
          ? "Sponsor logosu eklendi."
          : `${uploadedCount} sponsor logosu eklendi.`,
      );
    }

    input.value = "";
  }

  requestRemoveSponsor(id: string): void {
    if (this.sponsors.isBusy()) {
      return;
    }

    const sponsorExists = this.sponsors
      .sponsors()
      .some((sponsor) => sponsor.id === id);

    if (!sponsorExists) {
      this.showToast(
        "error",
        "Sponsor logosu bulunamadı. Listeyi yenileyip tekrar deneyin.",
      );
      return;
    }

    this.closeToast();
    this.pendingSponsorId.set(id);
  }

  cancelRemoveSponsor(): void {
    if (this.sponsors.isBusy()) {
      return;
    }

    this.pendingSponsorId.set(null);
  }

  async confirmRemoveSponsor(): Promise<void> {
    const sponsor = this.pendingSponsor();

    if (!sponsor || this.sponsors.isBusy()) {
      return;
    }

    this.api.clearMessages();
    await this.sponsors.remove(sponsor.id);

    const sponsorError = this.sponsors.errorMessage();

    if (sponsorError) {
      this.api.errorMessage.set(sponsorError);
      return;
    }

    this.pendingSponsorId.set(null);
    this.api.successMessage.set("Sponsor logosu kaldırıldı.");
  }

  ensurePhonePrefix(event: Event): void {
    const input = event.target as HTMLInputElement;

    if (!input.value.trim()) {
      const value = "+90 ";
      input.value = value;

      this.companyDraft.update((draft) => ({
        ...draft,
        phone: value,
      }));
    }
  }

  private turkishNationalDigits(value: string): string {
    let digits = value.replace(/\D/g, "");

    if (digits.startsWith("0090")) {
      digits = digits.slice(4);
    } else if (digits.startsWith("90")) {
      digits = digits.slice(2);
    } else if (digits.startsWith("0")) {
      digits = digits.slice(1);
    }

    return digits.slice(0, 10);
  }

  private formatTurkishPhone(value: string, forcePrefix = false): string {
    const digits = this.turkishNationalDigits(value);

    if (!digits) return forcePrefix ? "+90 " : "";

    const groups = [
      digits.slice(0, 3),
      digits.slice(3, 6),
      digits.slice(6, 8),
      digits.slice(8, 10),
    ].filter(Boolean);

    return `+90 ${groups.join(" ")}`;
  }

  sponsorDisplayName(displayName: string): string {
    const cleaned = displayName
      .replace(/\.png$/i, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    return cleaned || "Sponsor";
  }

  initials(): string {
    return (this.companyDraft().name || "Şirket")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toLocaleUpperCase("tr-TR"))
      .join("");
  }

  closeOnBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.close();
    }
  }

  private hasUsernameChanged(): boolean {
    const currentUsername =
      this.api.profile()?.user.username.trim().toLowerCase() ?? "";

    const draftUsername = this.userDraft().username.trim().toLowerCase();

    return currentUsername !== draftUsername;
  }

  private isValidEmail(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  private validatePng(file: File): string | null {
    const fileName = file.name.toLocaleLowerCase("tr-TR");
    const isPng = file.type === "image/png" || fileName.endsWith(".png");

    if (!isPng) {
      return "Yalnızca PNG dosyası yükleyebilirsiniz.";
    }

    if (file.size > 2 * 1024 * 1024) {
      return "PNG dosyası en fazla 2 MB olabilir.";
    }

    return null;
  }

  private focusFirstInvalid(): void {
    window.setTimeout(() => {
      const invalidElement = document.querySelector<HTMLElement>(
        ".profile-content .field-invalid input, .profile-content .field-invalid textarea",
      );

      if (!invalidElement) return;

      invalidElement.focus();
      invalidElement.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }
}
