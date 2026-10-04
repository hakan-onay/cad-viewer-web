import { signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";

import { AdminApiService } from "../../../../core/services/admin-mock.service";
import { CompanyForm } from "./company-form";

describe("CompanyForm", () => {
  let component: CompanyForm;
  let fixture: ComponentFixture<CompanyForm>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CompanyForm],
      providers: [
        provideRouter([]),
        {
          provide: AdminApiService,
          useValue: {
            isMutating: signal(false),
            initialize: () => Promise.resolve(),
            companyById: () => undefined,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CompanyForm);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it("should create", () => {
    expect(component).toBeTruthy();
  });
});
