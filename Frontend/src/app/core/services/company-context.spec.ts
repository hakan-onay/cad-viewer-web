import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";

import { CompanyContextService } from "./company-context";

describe("CompanyContextService", () => {
  let service: CompanyContextService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(CompanyContextService);
  });

  it("şirket adını yalnız kimlik doğrulama bağlamından yüklemeli", () => {
    expect(service.isBackendCompanyLoaded()).toBe(false);

    service.hydrateFromAuthenticatedUser({
      companyId: "company-42",
      companyName: "Örnek Mekanik A.Ş.",
      address: "Eskişehir",
    });

    expect(service.isBackendCompanyLoaded()).toBe(true);
    expect(service.companyName()).toBe("Örnek Mekanik A.Ş.");
    expect(service.profile().address).toBe("Eskişehir");
  });

  it("eksik şirket kimliğini reddetmeli", () => {
    expect(() =>
      service.hydrateFromAuthenticatedUser({
        companyId: "",
        companyName: "Şirket",
      }),
    ).toThrow("Oturum şirket bilgisi eksik");
  });
});
