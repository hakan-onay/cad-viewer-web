import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AuthResponse } from "../models/auth";
import { AuthService } from "./auth";

const SESSION: AuthResponse = {
  accessToken: "access-token-only-in-memory",
  accessTokenExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  user: {
    id: "user-1",
    fullName: "Test User",
    username: "test.user",
    role: "COMPANY_ADMIN",
  },
  company: {
    id: "company-1",
    name: "Test Company",
    address: "",
    phone: "",
    email: "company@example.com",
    logoUrl: null,
  },
};

describe("AuthService güvenlik akışı", () => {
  let auth: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("CSRF alınmadan giriş isteği göndermemeli ve erişim anahtarını depolamamalı", async () => {
    const result = auth.login({
      username: "test.user",
      password: "Password!123",
    });

    const csrf = http.expectOne("/api/auth/csrf");
    expect(csrf.request.method).toBe("GET");
    expect(csrf.request.withCredentials).toBe(true);
    csrf.flush({ headerName: "X-XSRF-TOKEN", token: "csrf-value" });
    await settleHttpChain();

    const login = http.expectOne("/api/auth/login");
    expect(login.request.method).toBe("POST");
    expect(login.request.withCredentials).toBe(true);
    login.flush(SESSION);

    expect(await result).toBe(true);
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.accessToken()).toBe(SESSION.accessToken);
    expect(JSON.stringify(localStorage)).not.toContain(SESSION.accessToken);
    expect(JSON.stringify(sessionStorage)).not.toContain(SESSION.accessToken);
  });

  it("başarısız girişte istemci oturumunu tamamen temizlemeli", async () => {
    const result = auth.login({ username: "test.user", password: "wrong" });
    http.expectOne("/api/auth/csrf").flush({ token: "csrf-value" });
    await settleHttpChain();
    http
      .expectOne("/api/auth/login")
      .flush(
        { detail: "Kullanıcı adı veya şifre hatalı." },
        { status: 401, statusText: "Unauthorized" },
      );

    expect(await result).toBe(false);
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.accessToken()).toBeNull();
    expect(auth.currentUser()).toBeNull();
    expect(auth.errorMessage()).toBe("Kullanıcı adı veya şifre hatalı.");
  });

  it("eşzamanlı yenileme çağrılarını tek HTTP isteğinde birleştirmeli", async () => {
    const first = auth.refresh();
    const second = auth.refresh();

    http.expectOne("/api/auth/csrf").flush({ token: "csrf-value" });
    await settleHttpChain();
    http.expectOne("/api/auth/refresh").flush(SESSION);

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(auth.isAuthenticated()).toBe(true);
  });

  it("çıkış yanıtı başarısız olsa bile yerel oturumu kapatmalı", async () => {
    const loginResult = auth.login({
      username: "test.user",
      password: "Password!123",
    });
    http.expectOne("/api/auth/csrf").flush({ token: "csrf-value" });
    await settleHttpChain();
    http.expectOne("/api/auth/login").flush(SESSION);
    expect(await loginResult).toBe(true);

    const logoutResult = auth.logout();
    http.expectOne("/api/auth/csrf").flush({ token: "csrf-value" });
    await settleHttpChain();
    http
      .expectOne("/api/auth/logout")
      .flush(
        { detail: "network failure" },
        { status: 503, statusText: "Unavailable" },
      );
    await logoutResult;

    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.accessToken()).toBeNull();
    expect(auth.currentUser()).toBeNull();
  });
});

function settleHttpChain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
