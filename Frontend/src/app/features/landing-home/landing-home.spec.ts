import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { describe, expect, it } from "vitest";

import { LandingHome } from "./landing-home";

describe("LandingHome", () => {
  it("misafire yalnız yönetici tarafından açılan hesapla giriş bağlantısını göstermeli", async () => {
    await TestBed.configureTestingModule({
      imports: [LandingHome],
      providers: [provideRouter([])],
    }).compileComponents();
    const fixture = TestBed.createComponent(LandingHome);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;

    expect(page.querySelector("h1")?.textContent).toContain("Çizimi açın");
    expect(page.querySelector('a[href="/giris"]')).not.toBeNull();
    expect(page.querySelector('a[href="/kayit"]')).toBeNull();
  });
});
