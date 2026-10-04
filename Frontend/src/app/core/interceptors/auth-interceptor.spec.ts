import {
  HttpErrorResponse,
  HttpRequest,
  HttpResponse,
} from "@angular/common/http";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { firstValueFrom, of, throwError } from "rxjs";
import { Router } from "@angular/router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../services/auth";
import { authInterceptor } from "./auth-interceptor";

describe("authInterceptor", () => {
  const token = signal<string | null>("old-access");
  const auth = {
    accessToken: token.asReadonly(),
    currentUser: signal<{
      id: string;
      fullName: string;
      username: string;
      role: "COMPANY_USER";
      mustChangePassword?: boolean;
    } | null>(null),
    refresh: vi.fn(),
  };
  const router = { navigateByUrl: vi.fn() };

  beforeEach(() => {
    token.set("old-access");
    auth.currentUser.set(null);
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });
  });

  it("korumalı API isteğine Bearer ve cookie kimlik bilgilerini eklemeli", async () => {
    const seen: HttpRequest<unknown>[] = [];
    const request = new HttpRequest("GET", "/api/projects");

    await firstValueFrom(
      TestBed.runInInjectionContext(() =>
        authInterceptor(request, (nextRequest) => {
          seen.push(nextRequest);
          return of(new HttpResponse({ status: 200 }));
        }),
      ),
    );

    expect(seen).toHaveLength(1);
    expect(seen[0].headers.get("Authorization")).toBe("Bearer old-access");
    expect(seen[0].withCredentials).toBe(true);
  });

  it("login ve refresh isteklerine Bearer eklememeli", async () => {
    const seen: HttpRequest<unknown>[] = [];

    await firstValueFrom(
      TestBed.runInInjectionContext(() =>
        authInterceptor(
          new HttpRequest("POST", "/api/auth/login", {}),
          (request) => {
            seen.push(request);
            return of(new HttpResponse({ status: 200 }));
          },
        ),
      ),
    );

    expect(seen[0].headers.has("Authorization")).toBe(false);
    expect(seen[0].withCredentials).toBe(true);
  });

  it("public paylaşım isteğine açık oturum Bearer bilgisini taşımamalı", async () => {
    const seen: HttpRequest<unknown>[] = [];

    await firstValueFrom(
      TestBed.runInInjectionContext(() =>
        authInterceptor(
          new HttpRequest("GET", "/api/public/shares/public-token"),
          (request) => {
            seen.push(request);
            return of(new HttpResponse({ status: 200 }));
          },
        ),
      ),
    );

    expect(seen[0].headers.has("Authorization")).toBe(false);
    expect(seen[0].withCredentials).toBe(true);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it("401 sonrasında anahtarı bir kez yenileyip isteği yeni anahtarla tekrarlamalı", async () => {
    const seen: HttpRequest<unknown>[] = [];
    auth.refresh.mockImplementation(async () => {
      token.set("new-access");
      return true;
    });

    await firstValueFrom(
      TestBed.runInInjectionContext(() =>
        authInterceptor(new HttpRequest("GET", "/api/projects"), (request) => {
          seen.push(request);
          if (seen.length === 1) {
            return throwError(() => new HttpErrorResponse({ status: 401 }));
          }
          return of(new HttpResponse({ status: 200 }));
        }),
      ),
    );

    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
    expect(seen[1].headers.get("Authorization")).toBe("Bearer new-access");
  });

  it("uygulama dışı URL isteklerini değiştirmemeli", async () => {
    const original = new HttpRequest("GET", "https://example.com/public.json");
    let seen: HttpRequest<unknown> | null = null;

    await firstValueFrom(
      TestBed.runInInjectionContext(() =>
        authInterceptor(original, (request) => {
          seen = request;
          return of(new HttpResponse({ status: 200 }));
        }),
      ),
    );

    expect(seen).toBe(original);
  });
});
