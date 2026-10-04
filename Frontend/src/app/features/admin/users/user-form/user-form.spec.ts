import { signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";

import { AdminApiService } from "../../../../core/services/admin-mock.service";
import { UserForm } from "./user-form";

describe("UserForm", () => {
  let component: UserForm;
  let fixture: ComponentFixture<UserForm>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [UserForm],
      providers: [
        provideRouter([]),
        {
          provide: AdminApiService,
          useValue: {
            companies: signal([]),
            isMutating: signal(false),
            initialize: () => Promise.resolve(),
            companyById: () => undefined,
            userById: () => undefined,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(UserForm);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it("should create", () => {
    expect(component).toBeTruthy();
  });
});
