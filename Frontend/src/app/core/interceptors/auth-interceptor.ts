import { inject } from "@angular/core";
import {
  HttpErrorResponse,
  type HttpInterceptorFn,
} from "@angular/common/http";
import { catchError, from, switchMap, throwError } from "rxjs";
import { Router } from "@angular/router";

import { AuthService } from "../services/auth";

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith("/api/")) return next(request);

  const auth = inject(AuthService);
  const router = inject(Router);
  const queryIndex = request.url.indexOf("?");
  const requestPath =
    queryIndex === -1 ? request.url : request.url.slice(0, queryIndex);
  const tokenlessAuthRequest =
    [
      "/api/auth/csrf",
      "/api/auth/login",
      "/api/auth/refresh",
      "/api/auth/logout",
    ].includes(requestPath) || requestPath.startsWith("/api/public/");
  const token = tokenlessAuthRequest ? null : auth.accessToken();
  const headers = token
    ? request.headers.set("Authorization", `Bearer ${token}`)
    : request.headers;
  const authenticatedRequest = request.clone({
    headers,
    withCredentials: true,
  });

  return next(authenticatedRequest).pipe(
    catchError((error: unknown) => {
      if (
        !(error instanceof HttpErrorResponse) ||
        error.status !== 401 ||
        !token
      ) {
        return throwError(() => error);
      }

      return from(auth.refresh()).pipe(
        switchMap((refreshed) => {
          const replacement = auth.accessToken();
          if (!refreshed || !replacement) {
            void router.navigateByUrl("/giris");
            return throwError(() => error);
          }
          return next(
            request.clone({
              withCredentials: true,
              headers: request.headers.set(
                "Authorization",
                `Bearer ${replacement}`,
              ),
            }),
          );
        }),
      );
    }),
  );
};
