import type { Routes } from "@angular/router";
import { superuserGuard } from "../../core/guards/auth-guard";

export const ADMIN_ROUTES: Routes = [
  {
    path: "",
    loadComponent: () =>
      import("./layout/admin-layout").then((m) => m.AdminLayout),
    children: [
      {
        path: "",
        pathMatch: "full",
        redirectTo: "dashboard",
      },
      {
        path: "dashboard",
        canActivate: [superuserGuard],
        loadComponent: () =>
          import("./dashboard/admin-dashboard").then((m) => m.AdminDashboard),
      },
      {
        path: "companies",
        canActivate: [superuserGuard],
        loadComponent: () =>
          import("./companies/company-list/company-list").then(
            (m) => m.CompanyList,
          ),
      },
      {
        path: "companies/new",
        canActivate: [superuserGuard],
        loadComponent: () =>
          import("./companies/company-form/company-form").then(
            (m) => m.CompanyForm,
          ),
      },
      {
        path: "companies/:id",
        canActivate: [superuserGuard],
        loadComponent: () =>
          import("./companies/company-form/company-form").then(
            (m) => m.CompanyForm,
          ),
      },
      {
        path: "users",
        loadComponent: () =>
          import("./users/user-list/user-list").then((m) => m.UserList),
      },
      {
        path: "users/new",
        loadComponent: () =>
          import("./users/user-form/user-form").then((m) => m.UserForm),
      },
      {
        path: "users/:id",
        loadComponent: () =>
          import("./users/user-form/user-form").then((m) => m.UserForm),
      },
      {
        path: "materials",
        redirectTo: "dashboard",
      },
    ],
  },
];
