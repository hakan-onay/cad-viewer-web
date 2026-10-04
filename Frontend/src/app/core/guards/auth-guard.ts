import { inject } from "@angular/core";
import type { CanActivateFn } from "@angular/router";
import { Router } from "@angular/router";

import { AuthService } from "../services/auth";

/**
 * Korumalı sayfalar. Geçici şifreyle giriş yapılmışsa kullanıcı önce
 * /sifre-degistir ekranına düşer; backend zaten diğer uçları 403 ile
 * kapattığı için bu yönlendirme olmadan ekranlar boş/hatalı açılırdı.
 */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!(await auth.initialize()))
    return router.createUrlTree(["/giris"], {
      queryParams: { returnUrl: state.url },
    });
  if (auth.mustChangePassword()) return router.createUrlTree(["/sifre-degistir"]);
  return true;
};

export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!(await auth.initialize())) return true;
  if (auth.mustChangePassword()) return router.createUrlTree(["/sifre-degistir"]);
  return router.createUrlTree([
    auth.currentUser()?.role === "SUPERUSER" ? "/admin" : "/dashboard",
  ]);
};

export const superuserGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!(await auth.initialize())) return router.createUrlTree(["/giris"]);
  if (auth.mustChangePassword())
    return router.createUrlTree(["/sifre-degistir"]);
  return auth.currentUser()?.role === "SUPERUSER"
    ? true
    : router.createUrlTree([
        auth.currentUser()?.role === "COMPANY_ADMIN"
          ? "/admin/users"
          : "/dashboard",
      ]);
};

export const managementGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!(await auth.initialize())) return router.createUrlTree(["/giris"]);
  if (auth.mustChangePassword())
    return router.createUrlTree(["/sifre-degistir"]);
  return auth.currentUser()?.role === "SUPERUSER" ||
    auth.currentUser()?.role === "COMPANY_ADMIN"
    ? true
    : router.createUrlTree(["/dashboard"]);
};

/**
 * Şirket iş alanları yalnız oturumlu hesaplara açıktır. SuperUser bu ekranları
 * açtığında backend sorguları ayrı sistem şirketiyle sınırlandığından müşteri
 * şirketlerinin verilerine karışmaz.
 */
export const companyWorkspaceGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!(await auth.initialize()))
    return router.createUrlTree(["/giris"], {
      queryParams: { returnUrl: state.url },
    });
  if (auth.mustChangePassword())
    return router.createUrlTree(["/sifre-degistir"]);
  return true;
};

/**
 * Şifre değiştirme ekranının kendi koruması.
 *
 * Oturum yoksa girişe gönderir. Oturum var ama zorunlu değişim yoksa ekran
 * gereksizdir, kullanıcı kendi ana sayfasına döner. Bu ayrım olmadan
 * authGuard kullanılsaydı guard kullanıcıyı kendi sayfasına yönlendirip
 * sonsuz döngüye girerdi.
 */
export const passwordChangeGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!(await auth.initialize())) return router.createUrlTree(["/giris"]);
  if (!auth.mustChangePassword())
    return router.createUrlTree([
      auth.currentUser()?.role === "SUPERUSER" ? "/admin" : "/dashboard",
    ]);
  return true;
};
