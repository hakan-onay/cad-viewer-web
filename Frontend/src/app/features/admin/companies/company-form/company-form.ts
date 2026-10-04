import { Component, inject, signal } from "@angular/core";

import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";

import { ActivatedRoute, Router, RouterLink } from "@angular/router";

import { AdminApiService } from "../../../../core/services/admin-mock.service";

@Component({
  selector: "app-company-form",

  standalone: true,

  imports: [ReactiveFormsModule, RouterLink],

  templateUrl: "./company-form.html",

  styleUrl: "./company-form.scss",
})
export class CompanyForm {
  private readonly fb = inject(FormBuilder);

  private readonly route = inject(ActivatedRoute);

  private readonly router = inject(Router);

  readonly admin = inject(AdminApiService);

  readonly companyId = this.route.snapshot.paramMap.get("id");

  readonly isEditMode = !!this.companyId;

  readonly submitAttempted = signal(false);

  readonly logoPreview = signal<string | null>(null);

  readonly logoError = signal("");

  readonly logoChanged = signal(false);

  readonly form = this.fb.nonNullable.group({
    name: ["", [Validators.required, Validators.minLength(2)]],

    /*
     * Vergi numarası zorunlu değil.
     *
     * Fakat girilirse tam 10 rakam
     * olmak zorunda.
     */
    taxNumber: ["", [Validators.pattern(/^\d{10}$/)]],

    taxOffice: [""],

    /*
     * Telefon:
     *
     * +90 XXX XXX XX XX
     *
     * +90 sonrasında tam 10 rakam.
     * İlk rakam için 5 şartı YOK.
     */
    phone: [
      "",
      [
        Validators.required,
        Validators.pattern(/^\+90 \d{3} \d{3} \d{2} \d{2}$/),
      ],
    ],

    email: ["", [Validators.required, Validators.email]],

    address: [""],

    isActive: [true],
  });

  constructor() {
    void this.initialize();
  }

  private async initialize(): Promise<void> {
    if (!this.companyId) {
      return;
    }

    const company = await this.admin.getCompany(this.companyId);

    this.form.patchValue({
      name: company.name,

      taxNumber: this.normalizeTaxNumber(company.taxNumber),

      taxOffice: company.taxOffice,

      phone: this.formatStoredPhone(company.phone),

      email: company.email,

      address: company.address,

      isActive: company.isActive,
    });

    this.logoPreview.set(company.logoUrl);

    this.logoChanged.set(false);

    this.logoError.set("");
  }

  /*
   * =========================================================
   * TELEFON
   * =========================================================
   */

  /**
   * Telefon alanına tıklanınca boşsa
   * otomatik +90 başlatır.
   */
  onPhoneFocus(): void {
    const control = this.form.controls.phone;

    if (!control.value || !control.value.startsWith("+90")) {
      control.setValue("+90 ", {
        emitEvent: false,
      });
    }
  }

  /**
   * Telefon girişini:
   *
   * +90 XXX XXX XX XX
   *
   * formatına dönüştürür.
   */
  onPhoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;

    let digits = input.value.replace(/\D/g, "");

    /*
     * Inputta +90 bulunduğunda
     * rakamsal karşılığı 90 olur.
     *
     * Ülke kodunu kullanıcı numarasından
     * ayırıyoruz.
     */
    if (digits.startsWith("90")) {
      digits = digits.slice(2);
    }

    /*
     * Kullanıcı:
     *
     * 03121234567
     *
     * gibi Türkiye içi format yapıştırırsa
     * baştaki 0'ı kaldırıyoruz.
     *
     * Sonuç:
     * +90 312 123 45 67
     */
    if (digits.length === 11 && digits.startsWith("0")) {
      digits = digits.slice(1);
    }

    /*
     * +90 sonrasında maksimum
     * 10 rakam olabilir.
     */
    digits = digits.slice(0, 10);

    const formatted = this.buildPhone(digits);

    input.value = formatted;

    this.form.controls.phone.setValue(formatted, {
      emitEvent: false,
    });

    this.form.controls.phone.markAsDirty();
  }

  /**
   * Örnek:
   *
   * 3121234567
   *
   * ->
   *
   * +90 312 123 45 67
   */
  private buildPhone(digits: string): string {
    let result = "+90";

    if (digits.length > 0) {
      result += ` ${digits.slice(0, 3)}`;
    }

    if (digits.length > 3) {
      result += ` ${digits.slice(3, 6)}`;
    }

    if (digits.length > 6) {
      result += ` ${digits.slice(6, 8)}`;
    }

    if (digits.length > 8) {
      result += ` ${digits.slice(8, 10)}`;
    }

    /*
     * Telefon henüz yazılmadıysa
     * sadece +90 + boşluk göster.
     */
    if (digits.length === 0) {
      return "+90 ";
    }

    return result;
  }

  /**
   * DB'deki eski telefon biçimlerini
   * yeni formata çevirir.
   *
   * Örnek kabul edilen eski değerler:
   *
   * 03121234567
   * 3121234567
   * 903121234567
   * +90 312 123 45 67
   */
  private formatStoredPhone(value: string | null | undefined): string {
    if (!value) {
      return "";
    }

    let digits = value.replace(/\D/g, "");

    /*
     * 90 ile başlıyorsa
     * ülke kodunu kaldır.
     */
    if (digits.length >= 12 && digits.startsWith("90")) {
      digits = digits.slice(2);
    }

    /*
     * 0XXX XXX XX XX
     * biçimindeyse baştaki 0 kalkar.
     */
    if (digits.length === 11 && digits.startsWith("0")) {
      digits = digits.slice(1);
    }

    digits = digits.slice(0, 10);

    if (digits.length === 0) {
      return "";
    }

    return this.buildPhone(digits);
  }

  showPhoneError(): boolean {
    const control = this.form.controls.phone;

    return (
      this.submitAttempted() &&
      !control.hasError("required") &&
      control.hasError("pattern")
    );
  }

  /*
   * =========================================================
   * VERGİ NUMARASI
   * =========================================================
   */

  /**
   * Vergi numarasında:
   *
   * - harf yok
   * - özel karakter yok
   * - maksimum 10 rakam
   */
  onTaxNumberInput(event: Event): void {
    const input = event.target as HTMLInputElement;

    const value = input.value.replace(/\D/g, "").slice(0, 10);

    input.value = value;

    this.form.controls.taxNumber.setValue(value, {
      emitEvent: false,
    });

    this.form.controls.taxNumber.markAsDirty();
  }

  private normalizeTaxNumber(value: string | null | undefined): string {
    if (!value) {
      return "";
    }

    return value.replace(/\D/g, "").slice(0, 10);
  }

  showTaxNumberError(): boolean {
    const control = this.form.controls.taxNumber;

    /*
     * Vergi numarası boş bırakılabilir.
     *
     * Bir değer varsa ve pattern hatası
     * varsa uyarı göster.
     */
    return (
      this.submitAttempted() && !!control.value && control.hasError("pattern")
    );
  }

  /*
   * =========================================================
   * LOGO
   * =========================================================
   */

  onLogoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;

    const file = input.files?.[0];

    this.logoError.set("");

    if (!file) {
      return;
    }

    /*
     * Sadece PNG.
     */
    if (file.type !== "image/png") {
      this.logoError.set("Logo yalnızca PNG formatında olabilir.");

      input.value = "";

      return;
    }

    /*
     * Maksimum 2 MB.
     */
    const maxSize = 2 * 1024 * 1024;

    if (file.size > maxSize) {
      this.logoError.set("Logo dosyasının boyutu en fazla 2 MB olabilir.");

      input.value = "";

      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result : null;

      if (!value) {
        this.logoError.set(
          "Logo okunamadı. Lütfen başka bir PNG dosyası deneyin.",
        );

        return;
      }

      this.logoPreview.set(value);

      this.logoChanged.set(true);

      this.logoError.set("");
    };

    reader.onerror = () => {
      this.logoError.set("Logo okunurken bir hata oluştu.");
    };

    reader.readAsDataURL(file);
  }

  /*
   * =========================================================
   * VALIDATION
   * =========================================================
   */

  /**
   * Formda herhangi bir hata varsa
   * blur sistemi devreye girebilir.
   */
  hasFormErrors(): boolean {
    return this.form.invalid;
  }

  /**
   * Eski HTML kullanımıyla da
   * uyumlu kalsın.
   */
  hasMissingRequiredFields(): boolean {
    const controls = this.form.controls;

    return (
      controls.name.hasError("required") ||
      controls.phone.hasError("required") ||
      controls.email.hasError("required")
    );
  }

  showRequiredError(control: AbstractControl): boolean {
    return this.submitAttempted() && control.hasError("required");
  }

  showNameRequiredError(): boolean {
    return (
      this.submitAttempted() && this.form.controls.name.hasError("required")
    );
  }

  showNameMinLengthError(): boolean {
    const control = this.form.controls.name;

    return (
      this.submitAttempted() &&
      !control.hasError("required") &&
      control.hasError("minlength")
    );
  }

  showEmailError(): boolean {
    const control = this.form.controls.email;

    return (
      this.submitAttempted() &&
      !control.hasError("required") &&
      control.hasError("email")
    );
  }

  /*
   * =========================================================
   * SAVE
   * =========================================================
   */

  async save(): Promise<void> {
    this.submitAttempted.set(true);

    if (this.form.invalid || this.admin.isMutating()) {
      this.form.markAllAsTouched();

      /*
       * Angular hata classlarını DOM'a
       * bastıktan sonra ilk hatalı alana
       * otomatik git.
       */
      window.setTimeout(() => {
        const firstInvalidField = document.querySelector<HTMLElement>(
          ".form-grid " +
            ".field-invalid input, " +
            ".form-grid " +
            ".field-invalid textarea",
        );

        if (!firstInvalidField) {
          return;
        }

        firstInvalidField.focus();

        firstInvalidField.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }, 0);

      return;
    }

    if (this.logoError()) {
      return;
    }

    const value = this.form.getRawValue();

    const payload = {
      ...value,

      /*
       * Telefon DB'ye de:
       *
       * +90 XXX XXX XX XX
       *
       * şeklinde gider.
       */

      logoUrl: this.logoChanged() ? this.logoPreview() : null,
    };

    /*
     * ŞİRKET GÜNCELLE
     */
    if (this.companyId) {
      await this.admin.updateCompany(this.companyId, payload);
    } else {
      /*
       * YENİ ŞİRKET
       */
      await this.admin.addCompany({
        ...payload,

        logoUrl: this.logoPreview(),
      });
    }

    void this.router.navigate(["/admin/companies"]);
  }
}
