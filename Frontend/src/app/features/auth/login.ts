import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";

import { AuthService } from "../../core/services/auth";

@Component({
  selector: "app-login",
  imports: [ReactiveFormsModule],
  templateUrl: "./login.html",
  styleUrl: "./auth.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Login {
  private static readonly REMEMBERED_USERNAME_KEY =
    "cadviewer.remembered-username.v1";
  private static readonly LEGACY_REMEMBERED_EMAIL_KEY =
    "cadviewer.remembered-email.v1";

  readonly auth = inject(AuthService);

  private readonly formBuilder = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly showPassword = signal(false);
  readonly submitAttempted = signal(false);

  readonly form = this.formBuilder.nonNullable.group({
    username: [
      "",
      [
        Validators.required,
        Validators.minLength(3),
        Validators.maxLength(64),
        Validators.pattern(/^[a-zA-Z0-9](?:[a-zA-Z0-9._-]{1,62}[a-zA-Z0-9])$/),
      ],
    ],
    password: [
      "",
      [
        Validators.required,
        Validators.maxLength(128),
      ],
    ],
    rememberUsername: false,
  });

  readonly hasMissingRequiredFields = computed(() =>
    this.form.controls.username.hasError("required") ||
    this.form.controls.password.hasError("required"),
  );

  readonly showUsernameError = computed(() => {
    const control = this.form.controls.username;

    return (
      control.invalid &&
      (
        control.touched ||
        control.dirty ||
        this.submitAttempted()
      )
    );
  });

  readonly showPasswordError = computed(() => {
    const control = this.form.controls.password;

    return (
      control.invalid &&
      (
        control.touched ||
        control.dirty ||
        this.submitAttempted()
      )
    );
  });

  constructor() {
    const rememberedUsername = this.readRememberedUsername();

    if (rememberedUsername) {
      this.form.patchValue({
        username: rememberedUsername,
        rememberUsername: true,
      });
    }
  }

  async submit(): Promise<void> {
    this.submitAttempted.set(true);

    const normalizedUsername =
      this.form.controls.username.value
        .trim()
        .toLowerCase();

    if (
      normalizedUsername !==
      this.form.controls.username.value
    ) {
      this.form.controls.username.setValue(
        normalizedUsername,
      );
    }

    /*
     * Kullanıcı girişe bastığında boş / hatalı alanlar
     * artık açıkça işaretlenir.
     */
    if (
      this.form.invalid ||
      this.auth.isBusy()
    ) {
      this.form.markAllAsTouched();

      this.focusFirstInvalidField();

      return;
    }

    const {
      rememberUsername,
      ...credentials
    } = this.form.getRawValue();

    if (
      await this.auth.login(
        credentials,
      )
    ) {
      this.persistRememberedUsername(
        rememberUsername
          ? credentials.username
          : null,
      );

      /*
       * Geçici şifreyle girildiyse returnUrl yok sayılır.
       */
      if (
        this.auth.mustChangePassword()
      ) {
        await this.router.navigateByUrl(
          "/sifre-degistir",
        );

        return;
      }

      const requested =
        this.route.snapshot.queryParamMap.get(
          "returnUrl",
        );

      const destination =
        this.auth.currentUser()?.role ===
        "SUPERUSER"
          ? "/admin"
          : this.isSafeReturnUrl(requested)
            ? requested
            : "/dashboard";

      await this.router.navigateByUrl(
        destination,
      );
    }
  }

  private isSafeReturnUrl(value: string | null): value is string {
    return !!value &&
      value.startsWith("/") &&
      !value.startsWith("//") &&
      !value.includes("\\") &&
      !/[\u0000-\u001f\u007f]/.test(value) &&
      value !== "/viewer";
  }

  private focusFirstInvalidField(): void {
    window.setTimeout(() => {
      const formElement =
        document.querySelector<HTMLFormElement>(
          ".auth-card form",
        );

      const invalid =
        formElement?.querySelector<
          HTMLInputElement
        >(
          "input.ng-invalid:not([type='checkbox'])",
        );

      invalid?.focus();
    }, 0);
  }

  private readRememberedUsername(): string {
    try {
      const value = (
        globalThis.localStorage
          ?.getItem(
            Login.REMEMBERED_USERNAME_KEY,
          )
          ?.slice(
            0,
            64,
          ) ?? ""
      );
      globalThis.localStorage?.removeItem(Login.LEGACY_REMEMBERED_EMAIL_KEY);
      return value;
    } catch {
      return "";
    }
  }

  private persistRememberedUsername(
    username: string | null,
  ): void {
    try {
      globalThis.localStorage?.removeItem(Login.LEGACY_REMEMBERED_EMAIL_KEY);
      if (username) {
        globalThis.localStorage?.setItem(
          Login.REMEMBERED_USERNAME_KEY,
          username,
        );
      } else {
        globalThis.localStorage?.removeItem(
          Login.REMEMBERED_USERNAME_KEY,
        );
      }
    } catch {
      /*
       * Depolama engelliyse giriş akışı etkilenmez.
       */
    }
  }
}
