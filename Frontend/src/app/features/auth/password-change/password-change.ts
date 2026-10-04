import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { AuthService } from "../../../core/services/auth";

@Component({
  selector: "app-password-change",
  imports: [ReactiveFormsModule],
  templateUrl: "./password-change.html",
  styleUrl: "./password-change.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PasswordChange {
  private static readonly COMPLEXITY =
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;

  readonly auth = inject(AuthService);

  private readonly http = inject(HttpClient);
  private readonly formBuilder = inject(FormBuilder);
  private readonly router = inject(Router);

  /* =========================================================
     DURUM
     ========================================================= */

  readonly isBusy = signal(false);

  readonly errorMessage = signal<string | null>(null);

  readonly showPasswords = signal(false);

  /**
   * Kullanıcı formu göndermeyi en az bir kez denedi mi?
   *
   * HTML tarafındaki hata mesajlarının kullanıcı daha hiçbir
   * işlem yapmadan görünmesini engeller.
   */
  readonly submitAttempted = signal(false);

  /* =========================================================
     FORM
     ========================================================= */

  readonly form = this.formBuilder.nonNullable.group({
    currentPassword: ["", [Validators.required, Validators.maxLength(128)]],

    newPassword: [
      "",
      [
        Validators.required,
        Validators.minLength(12),
        Validators.maxLength(128),
        Validators.pattern(PasswordChange.COMPLEXITY),
      ],
    ],

    confirmPassword: ["", [Validators.required]],
  });

  /* =========================================================
     SIGNAL FORM DEĞERLERİ
     ========================================================= */

  private readonly currentPassword = signal("");

  private readonly newPassword = signal("");

  private readonly confirmPassword = signal("");

  /* =========================================================
     ŞİFRE KURALLARI
     ========================================================= */

  readonly rules = computed(() => {
    const value = this.newPassword();

    return [
      {
        label: "En az 12 karakter",
        ok: value.length >= 12,
      },
      {
        label: "Bir büyük harf",
        ok: /[A-ZĞÜŞİÖÇ]/.test(value),
      },
      {
        label: "Bir küçük harf",
        ok: /[a-zğüşıöç]/.test(value),
      },
      {
        label: "Bir rakam",
        ok: /\d/.test(value),
      },
      {
        label: "Bir özel karakter",
        ok: /[^A-Za-z0-9]/.test(value),
      },
    ];
  });

  readonly allRulesMet = computed(() => this.rules().every((rule) => rule.ok));

  readonly passwordsMatch = computed(() => {
    const confirm = this.confirmPassword();

    if (confirm.length === 0) {
      return true;
    }

    return confirm === this.newPassword();
  });

  /* =========================================================
     GÖNDERİLEBİLİR Mİ?
     ========================================================= */

  readonly canSubmit = computed(() => {
    const current = this.currentPassword().trim();

    const next = this.newPassword();

    const confirm = this.confirmPassword();

    return (
      !this.isBusy() &&
      current.length > 0 &&
      this.allRulesMet() &&
      next === confirm &&
      confirm.length > 0
    );
  });

  /* =========================================================
     CONSTRUCTOR
     ========================================================= */

  constructor() {
    this.form.controls.currentPassword.valueChanges.subscribe((value) => {
      this.currentPassword.set(value ?? "");
    });

    this.form.controls.newPassword.valueChanges.subscribe((value) => {
      this.newPassword.set(value ?? "");
    });

    this.form.controls.confirmPassword.valueChanges.subscribe((value) => {
      this.confirmPassword.set(value ?? "");
    });
  }

  /* =========================================================
     VALIDATION
     ========================================================= */

  /**
   * Zorunlu alanlardan herhangi biri boş mu?
   */
  hasMissingRequiredFields(): boolean {
    const currentPassword = this.form.controls.currentPassword.value.trim();

    const newPassword = this.form.controls.newPassword.value;

    const confirmPassword = this.form.controls.confirmPassword.value;

    return (
      currentPassword.length === 0 ||
      newPassword.length === 0 ||
      confirmPassword.length === 0
    );
  }

  /**
   * Formda kullanıcıya gösterilmesi gereken
   * herhangi bir doğrulama hatası var mı?
   */
  hasFormValidationError(): boolean {
    if (this.hasMissingRequiredFields()) {
      return true;
    }

    if (this.form.controls.currentPassword.invalid) {
      return true;
    }

    if (this.form.controls.newPassword.invalid) {
      return true;
    }

    if (this.form.controls.confirmPassword.invalid) {
      return true;
    }

    return !this.passwordsMatch();
  }

  /**
   * Mevcut şifre alanında hata göster.
   */
  showCurrentPasswordError(): boolean {
    const control = this.form.controls.currentPassword;

    return (
      control.invalid &&
      (control.touched || control.dirty || this.submitAttempted())
    );
  }

  /**
   * Yeni şifre alanında hata göster.
   */
  showNewPasswordError(): boolean {
    const control = this.form.controls.newPassword;

    return (
      control.invalid &&
      (control.touched || control.dirty || this.submitAttempted())
    );
  }

  /**
   * Yeni şifre tekrar alanında hata göster.
   */
  showConfirmPasswordError(): boolean {
    const control = this.form.controls.confirmPassword;

    const mismatch =
      control.value.length > 0 &&
      control.value !== this.form.controls.newPassword.value;

    return (
      (control.invalid || mismatch) &&
      (control.touched || control.dirty || this.submitAttempted())
    );
  }

  /* =========================================================
     ŞİFRE GÖSTER / GİZLE
     ========================================================= */

  toggleVisibility(): void {
    this.showPasswords.update((value) => !value);
  }

  /* =========================================================
     ŞİFRE DEĞİŞTİR
     ========================================================= */

  async submit(): Promise<void> {
    this.submitAttempted.set(true);

    this.form.markAllAsTouched();

    /*
     * Önce Reactive Form doğrulamalarını
     * kontrol ediyoruz.
     */
    if (
      this.form.invalid ||
      this.hasFormValidationError() ||
      !this.canSubmit()
    ) {
      return;
    }

    this.isBusy.set(true);
    this.errorMessage.set(null);

    const { currentPassword, newPassword } = this.form.getRawValue();

    try {
      await firstValueFrom(
        this.http.post<{
          message: string;
        }>(
          "/api/profile/password",
          {
            currentPassword,
            newPassword,
          },
          {
            withCredentials: true,
          },
        ),
      );

      /*
       * Kullanıcının artık geçici şifre
       * zorunluluğu olmadığını auth state'e
       * bildiriyoruz.
       */
      this.auth.markPasswordChanged();

      /*
       * Sunucu şifre değişiminde tüm refresh
       * token'ları iptal ettiği için temiz bir
       * oturum başlatıyoruz.
       */
      await this.auth.logout();

      await this.router.navigate(["/giris"], {
        queryParams: {
          sifreDegisti: "1",
        },
      });
    } catch (error: unknown) {
      this.errorMessage.set(readError(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  /* =========================================================
     ÇIKIŞ
     ========================================================= */

  async signOut(): Promise<void> {
    await this.auth.logout();

    await this.router.navigateByUrl("/giris");
  }
}

/* =========================================================
   API HATA OKUMA
   ========================================================= */

function readError(error: unknown): string {
  const body = (
    error as {
      error?: unknown;
    }
  )?.error;

  if (typeof body === "object" && body !== null) {
    const detail = (
      body as {
        detail?: unknown;
      }
    ).detail;

    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }

    const message = (
      body as {
        message?: unknown;
      }
    ).message;

    if (typeof message === "string" && message.trim()) {
      return message;
    }
  }

  return "Şifre güncellenemedi. Mevcut geçici şifrenizi kontrol edin.";
}
