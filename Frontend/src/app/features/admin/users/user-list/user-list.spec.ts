import { provideHttpClient } from "@angular/common/http";
import { signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { provideRouter } from "@angular/router";

import { AuthenticatedImageDirective } from "../../../../core/directives/authenticated-image.directive";
import type { AdminCompany } from "../../../../core/models/admin-company.model";
import { AdminApiService } from "../../../../core/services/admin-mock.service";
import { AuthService } from "../../../../core/services/auth";
import { UserList } from "./user-list";

describe("UserList", () => {
  let component: UserList;
  let fixture: ComponentFixture<UserList>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [UserList],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        {
          provide: AdminApiService,
          useValue: {
            companies: signal([]),
            users: signal([]),
            isMutating: signal(false),
            errorMessage: signal<string | null>(null),
            companyById: () => undefined,
            userById: () => undefined,
          },
        },
        {
          provide: AuthService,
          useValue: { currentUser: signal({ role: "SUPERUSER" }) },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(UserList);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  it("şirket logosunu yetkili resim yükleyicisiyle göstermeli", () => {
    const logo = "data:image/png;base64,iVBORw0KGgo=";
    const company: AdminCompany = {
      id: "company-1",
      name: "Örnek Şirket",
      taxNumber: "",
      taxOffice: "",
      phone: "",
      email: "",
      address: "",
      logoUrl: logo,
      isActive: true,
      createdAt: "2026-09-07T00:00:00Z",
    };

    component.admin.companies.set([company]);
    component.selectedCompanyId.set(company.id);
    fixture.detectChanges();

    const image = fixture.debugElement.query(
      By.css(".selected-company-logo img"),
    );

    expect(image).not.toBeNull();
    expect(image.injector.get(AuthenticatedImageDirective)).toBeTruthy();
    expect(image.nativeElement.getAttribute("src")).toBe(logo);
  });
});
