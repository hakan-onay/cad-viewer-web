import { Component, OnDestroy, computed, inject, signal } from "@angular/core";

import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";

import { ActivatedRoute, Router, RouterLink } from "@angular/router";

import {
  AdminApiService,
  type AdminCompanyLookup,
} from "../../../../core/services/admin-mock.service";
import { AuthService } from "../../../../core/services/auth";
import { CompanyContextService } from "../../../../core/services/company-context";

@Component({
  selector: "app-user-form",

  standalone: true,

  imports: [ReactiveFormsModule, RouterLink],

  templateUrl: "./user-form.html",

  styleUrl: "./user-form.scss",
})
export class UserForm implements OnDestroy {
  private readonly fb = inject(FormBuilder);

  private readonly route = inject(ActivatedRoute);

  private readonly router = inject(Router);

  readonly admin = inject(AdminApiService);
  readonly auth = inject(AuthService);
  private readonly companyContext = inject(CompanyContextService);

  readonly userId = this.route.snapshot.paramMap.get("id");

  readonly isEditMode = !!this.userId;

  readonly form = this.fb.nonNullable.group({
    firstName: ["", Validators.required],

    lastName: ["", Validators.required],

    username: [
      "",
      [
        Validators.required,
        Validators.minLength(3),
        Validators.maxLength(64),
        Validators.pattern(/^[a-zA-Z0-9](?:[a-zA-Z0-9._-]{1,62}[a-zA-Z0-9])$/),
      ],
    ],

    /*
     * Telefon zorunlu değil.
     *
     * Fakat girilmişse:
     *
     * +90 XXX XXX XX XX
     *
     * formatında olmak zorunda.
     *
     * +90 sonrasında tam 10 rakam vardır.
     * 5 ile başlama şartı YOKTUR.
     */
    phone: ["", [Validators.pattern(/^\+90 \d{3} \d{3} \d{2} \d{2}$/)]],

    companyId: ["", Validators.required],

    role: [
      (this.auth.currentUser()?.role === "SUPERUSER"
        ? "COMPANY_ADMIN"
        : "COMPANY_USER") as "COMPANY_USER" | "COMPANY_ADMIN",

      Validators.required,
    ],

    temporaryPassword: [
      "",
      [
        Validators.minLength(12),
        Validators.maxLength(128),
        Validators.pattern(
          /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/,
        ),
      ],
    ],

    isActive: [true],
  });

  /**
   * Kullanıcı kaydet butonuna
   * en az bir kez bastı mı?
   */
  readonly submitAttempted = signal(false);

  readonly issuedPassword = signal("");

  readonly copied = signal(false);

  readonly companySearch = signal("");

  readonly companyDropdownOpen = signal(false);

  readonly selectedCompany = signal<AdminCompanyLookup | null>(null);

  readonly companyOptions = signal<AdminCompanyLookup[]>([]);

  readonly filteredCompanies = computed(() => this.companyOptions());

  private companySearchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    void this.initialize();
  }

  ngOnDestroy(): void {
    if (this.companySearchTimer) {
      clearTimeout(this.companySearchTimer);

      this.companySearchTimer = null;
    }
  }

  /* =========================================================
     INITIALIZE
     ========================================================= */

  private async initialize(): Promise<void> {
    /*
     * Yeni kullanıcı oluşturuluyorsa
     * query param ile şirket gelebilir.
     */
    if (!this.userId) {
      const companyId =
        this.auth.currentUser()?.role === "COMPANY_ADMIN"
          ? this.companyContext.profile().id
          : this.route.snapshot.queryParamMap.get("companyId");

      if (companyId) {
        try {
          const company = await this.admin.getCompany(companyId);

          if (company.isActive) {
            this.selectCompany(toLookup(company));
          }
        } catch {
          /*
           * Yanlış companyId geldiyse
           * form çalışmaya devam eder.
           */
        }
      }

      return;
    }

    /*
     * Düzenleme modunda sadece
     * mevcut kullanıcıyı getir.
     */
    const user = await this.admin.getUser(this.userId);

    this.form.patchValue({
      firstName: user.firstName,

      lastName: user.lastName,

      username: user.username,

      /*
       * DB'de eski formatta telefon varsa
       * ekrana +90 formatında getir.
       */
      phone: this.formatStoredPhone(user.phone),

      companyId: user.companyId,

      role: user.role,

      temporaryPassword: "",

      isActive: user.isActive,
    });

    /*
     * Kullanıcının mevcut şirketini
     * ayrıca getir.
     */
    const company = await this.admin.getCompany(user.companyId);

    const lookup = toLookup(company);

    this.selectedCompany.set(lookup);

    this.companySearch.set(lookup.name);

    this.companyOptions.set([lookup]);
  }

  /* =========================================================
     TELEFON
     ========================================================= */

  /**
   * Telefon alanı boşken focus alınırsa
   * +90 otomatik olarak gösterilir.
   */
  onPhoneFocus(): void {
    const control = this.form.controls.phone;

    if (!control.value) {
      control.setValue("+90 ", {
        emitEvent: false,
      });
    }
  }

  /**
   * Kullanıcı telefon alanından çıkınca
   * sadece "+90" bırakmışsa bunu
   * gerçek bir telefon olarak saymıyoruz.
   *
   * Alan yeniden boş olur.
   */
  onPhoneBlur(): void {
    const control = this.form.controls.phone;

    const value = control.value.trim();

    if (value === "+90" || value === "") {
      control.setValue("", {
        emitEvent: false,
      });
    }

    control.markAsTouched();
  }

  /**
   * Telefon inputunu otomatik biçimlendirir.
   *
   * Örnek:
   *
   * 3121234567
   *
   * ->
   *
   * +90 312 123 45 67
   */
  onPhoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;

    /*
     * Sadece rakamları tut.
     */
    let digits = input.value.replace(/\D/g, "");

    /*
     * Inputta +90 olduğunda digits:
     *
     * 903121234567
     *
     * haline gelir.
     *
     * Başındaki ülke kodunu çıkar.
     */
    if (digits.startsWith("90")) {
      digits = digits.slice(2);
    }

    /*
     * Kullanıcı klasik Türkiye formatını
     * yapıştırabilir:
     *
     * 03121234567
     *
     * Baştaki 0 kaldırılır:
     *
     * 3121234567
     */
    if (digits.length === 11 && digits.startsWith("0")) {
      digits = digits.slice(1);
    }

    /*
     * +90 sonrasında maksimum
     * 10 rakam.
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
   * 3121234567
   *
   * değerini:
   *
   * +90 312 123 45 67
   *
   * yapar.
   */
  private buildPhone(digits: string): string {
    if (digits.length === 0) {
      return "+90 ";
    }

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

    return result;
  }

  /**
   * DB'deki eski telefon numarasını
   * yeni formata çevirir.
   *
   * Örnek desteklenen kayıtlar:
   *
   * 3121234567
   * 03121234567
   * 903121234567
   * +90 312 123 45 67
   */
  private formatStoredPhone(value: string | null | undefined): string {
    if (!value) {
      return "";
    }

    let digits = value.replace(/\D/g, "");

    /*
     * +90 / 90 ülke kodu
     * kayıtlıysa kaldır.
     */
    if (digits.length >= 12 && digits.startsWith("90")) {
      digits = digits.slice(2);
    }

    /*
     * 0XXX XXX XX XX
     * biçimi.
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

  /**
   * Telefon zorunlu olmadığı için
   * boşsa hata vermiyoruz.
   *
   * Fakat bir değer yazılmışsa pattern
   * kontrolünden geçmek zorunda.
   */
  showPhoneError(): boolean {
    const control = this.form.controls.phone;

    return (
      this.submitAttempted() && !!control.value && control.hasError("pattern")
    );
  }

  /* =========================================================
     ŞİRKET ARAMA
     ========================================================= */

  openCompanyDropdown(): void {
    this.companyDropdownOpen.set(true);

    if (this.companyOptions().length === 0) {
      void this.loadCompanyOptions(this.companySearch());
    }
  }

  onCompanySearch(event: Event): void {
    const input = event.target as HTMLInputElement;

    const value = input.value;

    this.companySearch.set(value);

    this.companyDropdownOpen.set(true);

    const selected = this.selectedCompany();

    /*
     * Kullanıcı seçilmiş şirket adını
     * elle değiştirirse seçimi kaldır.
     */
    if (selected && selected.name !== value) {
      this.selectedCompany.set(null);

      this.form.controls.companyId.setValue("");
    }

    if (this.companySearchTimer) {
      clearTimeout(this.companySearchTimer);
    }

    /*
     * 250 ms debounce.
     */
    this.companySearchTimer = setTimeout(() => {
      void this.loadCompanyOptions(value);
    }, 250);
  }

  selectCompany(company: AdminCompanyLookup): void {
    this.selectedCompany.set(company);

    this.companySearch.set(company.name);

    this.form.controls.companyId.setValue(company.id);

    this.form.controls.companyId.markAsTouched();

    this.form.controls.companyId.markAsDirty();

    this.companyDropdownOpen.set(false);
  }

  clearCompany(): void {
    this.selectedCompany.set(null);

    this.companySearch.set("");

    this.form.controls.companyId.setValue("");

    this.form.controls.companyId.markAsTouched();

    this.form.controls.companyId.markAsDirty();

    this.companyDropdownOpen.set(true);

    void this.loadCompanyOptions("");
  }

  closeCompanyDropdown(): void {
    window.setTimeout(() => {
      this.companyDropdownOpen.set(false);
    }, 120);
  }

  /* =========================================================
     VALIDATION
     ========================================================= */

  /**
   * Artık yalnızca required değil,
   * telefon/kullanıcı adı/şifre format hatası
   * gibi tüm form hatalarında blur
   * çalışabilir.
   */
  hasFormErrors(): boolean {
    return this.form.invalid;
  }

  /**
   * Eski kullanım için bırakıyoruz.
   */
  hasMissingRequiredFields(): boolean {
    const controls = this.form.controls;

    return (
      controls.firstName.hasError("required") ||
      controls.lastName.hasError("required") ||
      controls.username.hasError("required") ||
      controls.companyId.hasError("required") ||
      controls.role.hasError("required")
    );
  }

  showRequiredError(control: AbstractControl): boolean {
    return this.submitAttempted() && control.hasError("required");
  }

  showUsernameError(): boolean {
    const control = this.form.controls.username;

    return (
      this.submitAttempted() &&
      !control.hasError("required") &&
      (control.hasError("pattern") ||
        control.hasError("minlength") ||
        control.hasError("maxlength"))
    );
  }

  showTemporaryPasswordError(): boolean {
    const control = this.form.controls.temporaryPassword;

    return (
      this.submitAttempted() &&
      (control.hasError("minlength") ||
        control.hasError("maxlength") ||
        control.hasError("pattern"))
    );
  }

  /* =========================================================
     SAVE
     ========================================================= */

  async save(): Promise<void> {
    this.submitAttempted.set(true);

    if (this.form.invalid || this.admin.isMutating()) {
      this.form.markAllAsTouched();

      /*
       * İlk hatalı alana
       * otomatik focus.
       */
      window.setTimeout(() => {
        const firstInvalidField = document.querySelector<HTMLElement>(
          ".form-grid " +
            ".field-invalid input, " +
            ".form-grid " +
            ".field-invalid select",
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

    const payload = this.form.getRawValue();
    payload.username = payload.username.trim().toLowerCase();
    payload.role =
      this.auth.currentUser()?.role === "SUPERUSER"
        ? "COMPANY_ADMIN"
        : "COMPANY_USER";

    /*
     * KULLANICI GÜNCELLE
     */
    if (this.userId) {
      await this.admin.updateUser(this.userId, payload);

      void this.router.navigate(["/admin/users"], {
        queryParams: {
          companyId: payload.companyId,
        },
      });

      return;
    }

    /*
     * YENİ KULLANICI
     */
    const created = await this.admin.addUser(payload);

    this.issuedPassword.set(created.temporaryPassword);

    this.copied.set(false);
  }

  /* =========================================================
     GEÇİCİ ŞİFRE MODALI
     ========================================================= */

  async copyIssued(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.issuedPassword());

      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  goToList(): void {
    void this.router.navigate(["/admin/users"], {
      queryParams: {
        companyId: this.form.controls.companyId.value,
      },
    });
  }

  /* =========================================================
     COMPANY SEARCH
     ========================================================= */

  private async loadCompanyOptions(query: string): Promise<void> {
    try {
      const items = await this.admin.searchCompanies(query, 8);

      /*
       * Eski response'u
       * göstermemek için.
       */
      if (this.companySearch().trim() !== query.trim()) {
        return;
      }

      this.companyOptions.set(items);
    } catch {
      this.companyOptions.set([]);
    }
  }
}

/* =========================================================
   LOOKUP
   ========================================================= */

function toLookup(company: {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
}): AdminCompanyLookup {
  return {
    id: company.id,

    name: company.name,

    email: company.email,

    active: company.isActive,
  };
}
