import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/services/auth";
import { Login } from "./login";

const REMEMBERED_USERNAME_KEY = "cadviewer.remembered-username.v1";
const LEGACY_REMEMBERED_EMAIL_KEY = "cadviewer.remembered-email.v1";

describe("Login", () => {
  const auth = {
    isBusy: signal(false),
    errorMessage: signal<string | null>(null),
    login: vi.fn().mockResolvedValue(true),
    currentUser: vi.fn().mockReturnValue({ role: "COMPANY_USER" }),
    // Geçici şifre akışı eklendiği için Login artık bu bayrağı okuyor.
    mustChangePassword: vi.fn().mockReturnValue(false),
  };
  const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
  const route = {
    snapshot: { queryParamMap: { get: vi.fn().mockReturnValue(null) } },
  };

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    route.snapshot.queryParamMap.get.mockReturnValue(null);
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: route },
      ],
    });
  });

  afterEach(() => localStorage.clear());

  it("önceden hatırlanan kullanıcı adını parola olmadan forma getirmeli", () => {
    localStorage.setItem(REMEMBERED_USERNAME_KEY, "hakan.test");
    const login = TestBed.runInInjectionContext(() => new Login());

    expect(login.form.controls.username.value).toBe("hakan.test");
    expect(login.form.controls.rememberUsername.value).toBe(true);
    expect(login.form.controls.password.value).toBe("");
  });

  it("başarılı girişte yalnız kullanıcı adını saklamalı ve eski e-posta anahtarını silmeli", async () => {
    localStorage.setItem(LEGACY_REMEMBERED_EMAIL_KEY, "old@example.com");
    const login = TestBed.runInInjectionContext(() => new Login());
    login.form.setValue({
      username: "  HAKAN.TEST ",
      password: "CokGuclu!Parola12",
      rememberUsername: true,
    });

    await login.submit();

    expect(auth.login).toHaveBeenCalledWith({
      username: "hakan.test",
      password: "CokGuclu!Parola12",
    });
    expect(localStorage.getItem(REMEMBERED_USERNAME_KEY)).toBe(
      "hakan.test",
    );
    expect(localStorage.getItem(LEGACY_REMEMBERED_EMAIL_KEY)).toBeNull();
    expect(Object.values(localStorage)).not.toContain("CokGuclu!Parola12");
    expect(router.navigateByUrl).toHaveBeenCalledWith("/dashboard");
  });

  it("protokolden bağımsız veya ters eğik çizgili dönüş adresini reddetmeli", async () => {
    route.snapshot.queryParamMap.get.mockReturnValue("//evil.example/path");
    const login = TestBed.runInInjectionContext(() => new Login());
    login.form.setValue({
      username: "hakan.test",
      password: "CokGuclu!Parola12",
      rememberUsername: false,
    });

    await login.submit();

    expect(router.navigateByUrl).toHaveBeenCalledWith("/dashboard");
  });
});
