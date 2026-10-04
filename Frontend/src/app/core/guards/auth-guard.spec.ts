import { TestBed } from "@angular/core/testing";
import { Router, UrlTree } from "@angular/router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../services/auth";
import {
  authGuard,
  companyWorkspaceGuard,
  guestGuard,
  passwordChangeGuard,
} from "./auth-guard";

describe("kimlik doğrulama rotaları", () => {
  const auth = {
    initialize: vi.fn(),
    currentUser: vi.fn(),
    mustChangePassword: vi.fn(),
  };
  const loginTree = {} as UrlTree;
  const dashboardTree = {} as UrlTree;
  const passwordTree = {} as UrlTree;
  const adminTree = {} as UrlTree;
  const router = {
    createUrlTree: vi.fn((commands: string[]) => {
      if (commands[0] === "/giris") return loginTree;
      if (commands[0] === "/sifre-degistir") return passwordTree;
      if (commands[0] === "/admin") return adminTree;
      return dashboardTree;
    }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    auth.currentUser.mockReturnValue({ role: "COMPANY_USER" });
    auth.mustChangePassword.mockReturnValue(false);
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });
  });

  it("oturumsuz kullanıcıyı dönüş adresiyle girişe yönlendirmeli", async () => {
    auth.initialize.mockResolvedValue(false);
    const result = await TestBed.runInInjectionContext(() =>
      authGuard({} as never, { url: "/viewer/proje-1" } as never),
    );

    expect(result).toBe(loginTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(["/giris"], {
      queryParams: { returnUrl: "/viewer/proje-1" },
    });
  });

  it("oturumlu kullanıcıyı misafir sayfalarından dashboarda yönlendirmeli", async () => {
    auth.initialize.mockResolvedValue(true);
    const result = await TestBed.runInInjectionContext(() =>
      guestGuard({} as never, {} as never),
    );

    expect(result).toBe(dashboardTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(["/dashboard"]);
  });

  it("geçici şifreli kullanıcıyı şifre değiştirme ekranına kilitlemeli", async () => {
    auth.initialize.mockResolvedValue(true);
    auth.mustChangePassword.mockReturnValue(true);

    const result = await TestBed.runInInjectionContext(() =>
      authGuard({} as never, { url: "/dashboard" } as never),
    );

    expect(result).toBe(passwordTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(["/sifre-degistir"]);
  });

  it("şifre değişimi gerekmiyorsa şifre ekranını kendi ana sayfasına çevirmeli", async () => {
    auth.initialize.mockResolvedValue(true);

    const result = await TestBed.runInInjectionContext(() =>
      passwordChangeGuard({} as never, {} as never),
    );

    expect(result).toBe(dashboardTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(["/dashboard"]);
  });

  it("geçici şifre varken şifre ekranına erişime izin vermeli", async () => {
    auth.initialize.mockResolvedValue(true);
    auth.mustChangePassword.mockReturnValue(true);

    const result = await TestBed.runInInjectionContext(() =>
      passwordChangeGuard({} as never, {} as never),
    );

    expect(result).toBe(true);
  });

  it("SuperUser hesabının kendi sistem şirketindeki CAD çalışma alanına dönmesine izin vermeli", async () => {
    auth.initialize.mockResolvedValue(true);
    auth.currentUser.mockReturnValue({ role: "SUPERUSER" });

    const result = await TestBed.runInInjectionContext(() =>
      companyWorkspaceGuard({} as never, { url: "/viewer" } as never),
    );

    expect(result).toBe(true);
    expect(router.createUrlTree).not.toHaveBeenCalledWith(["/admin"]);
  });
});
