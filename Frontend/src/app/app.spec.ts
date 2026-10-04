import { ComponentFixture, TestBed } from "@angular/core/testing";

import { beforeEach, describe, expect, it } from "vitest";
import { provideRouter } from "@angular/router";

import { App } from "./app";

describe("App", () => {
  let fixture: ComponentFixture<App>;
  let component: App;
  let compiled: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(App);
    component = fixture.componentInstance;
    compiled = fixture.nativeElement as HTMLElement;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  it("uygulama oluşturulmalı", () => {
    expect(component).toBeTruthy();
  });

  it("router çıkışını göstermeli", () => {
    expect(compiled.querySelector("router-outlet")).not.toBeNull();
  });
});
