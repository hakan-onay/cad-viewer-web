import { signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";

import { AdminApiService } from "../../../../core/services/admin-mock.service";
import { CompanyList } from "./company-list";

describe("CompanyList", () => {
  let component: CompanyList;
  let fixture: ComponentFixture<CompanyList>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CompanyList],
      providers: [
        provideRouter([]),
        {
          provide: AdminApiService,
          useValue: {
            companies: signal([]),
            companyCount: signal(0),
            activeCompanyCount: signal(0),
            isMutating: signal(false),
            errorMessage: signal<string | null>(null),
            companyById: () => undefined,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CompanyList);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it("should create", () => {
    expect(component).toBeTruthy();
  });
});
