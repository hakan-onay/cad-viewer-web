import type { Routes } from "@angular/router";

import {
  companyWorkspaceGuard,
  guestGuard,
  managementGuard,
  passwordChangeGuard,
  superuserGuard,
} from "./core/guards/auth-guard";

export const routes: Routes = [
  {
    path: "admin",
    canActivate: [managementGuard],
    loadChildren: () =>
      import("./features/admin/admin.routes").then((m) => m.ADMIN_ROUTES),
  },
  {
    path: "",
    pathMatch: "full",
    canActivate: [guestGuard],
    loadComponent: () =>
      import("./features/landing-home/landing-home").then(
        (module) => module.LandingHome,
      ),
  },
  {
    path: "giris",
    canActivate: [guestGuard],
    loadComponent: () =>
      import("./features/auth/login").then((module) => module.Login),
  },
  {
    path: "kayit",
    redirectTo: "giris",
  },
  {
    path: "sifre-degistir",
    canActivate: [passwordChangeGuard],
    loadComponent: () =>
      import("./features/auth/password-change/password-change").then(
        (module) => module.PasswordChange,
      ),
  },
  {
    path: "paylasim/:token",
    loadComponent: () =>
      import("./features/public-share/public-share").then(
        (module) => module.PublicShare,
      ),
  },
  {
    path: "dashboard",
    canActivate: [companyWorkspaceGuard],
    loadComponent: () =>
      import("./features/dashboard-home/dashboard-home").then(
        (module) => module.DashboardHome,
      ),
  },
  {
    path: "viewer",
    canActivate: [companyWorkspaceGuard],
    loadComponent: () =>
      import("./features/workspace/cad-workspace").then(
        (module) => module.CadWorkspace,
      ),
  },
  {
    path: "teklifler",
    canActivate: [companyWorkspaceGuard],
    loadComponent: () =>
      import("./features/offers/offer-list").then((m) => m.OfferList),
  },
  {
    path: "teklif-hazirla",
    canActivate: [companyWorkspaceGuard],
    loadComponent: () =>
      import("./features/offers/offer-editor").then((m) => m.OfferEditor),
  },
  {
    path: "teklifler/:id",
    canActivate: [companyWorkspaceGuard],
    loadComponent: () =>
      import("./features/offers/offer-editor").then((m) => m.OfferEditor),
  },
  {
    path: "malzemeler",
    canActivate: [companyWorkspaceGuard],
    loadComponent: () =>
      import("./features/material-catalog/material-catalog-page").then(
        (m) => m.MaterialCatalogPage,
      ),
  },
  { path: "**", redirectTo: "" },
];
