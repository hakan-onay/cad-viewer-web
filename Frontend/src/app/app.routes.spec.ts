import { describe, expect, it } from "vitest";

import {
  companyWorkspaceGuard,
  guestGuard,
  managementGuard,
} from "./core/guards/auth-guard";
import { routes } from "./app.routes";

describe("uygulama rotaları", () => {
  it("giriş sonrası bağımsız dashboard ve ayrı viewer rotaları sunmalı", () => {
    expect(routes.some((route) => route.path === "dashboard")).toBe(true);
    expect(routes.some((route) => route.path === "viewer")).toBe(true);
  });

  it("ana adresi misafir karşılama ekranı olarak sunmalı", () => {
    const landingRoute = routes.find((route) => route.path === "");
    expect(landingRoute?.loadComponent).toBeTypeOf("function");
    expect(landingRoute?.canActivate).toContain(guestGuard);
  });

  it("teklif rotalarını ve korumalı SuperUser panelini sunmalı", () => {
    expect(routes.some((route) => route.path === "teklifler")).toBe(true);
    expect(routes.some((route) => route.path === "teklif-hazirla")).toBe(true);
    const admin = routes.find((route) => route.path === "admin");
    expect(admin?.canActivate).toContain(managementGuard);
    expect(routes.find((route) => route.path === "viewer")?.canActivate)
      .toContain(companyWorkspaceGuard);
  });

  it("self servis kayıt ekranını girişe yönlendirmeli", () => {
    expect(routes.find((route) => route.path === "kayit")?.redirectTo).toBe(
      "giris",
    );
  });
});
