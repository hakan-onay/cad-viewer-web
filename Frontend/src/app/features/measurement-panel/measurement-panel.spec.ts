import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";

import { MeasurementHistoryService } from "../../core/services/measurement-history";
import { MeasurementPanel } from "./measurement-panel";

describe("MeasurementPanel", () => {
  it("kapalı başlayıp başlığa basılınca geçmişi açmalı", async () => {
    await TestBed.configureTestingModule({
      imports: [MeasurementPanel],
    }).compileComponents();
    const fixture = TestBed.createComponent(MeasurementPanel);
    const history = TestBed.inject(MeasurementHistoryService);
    fixture.detectChanges();

    expect(history.isPanelOpen()).toBe(false);
    expect(fixture.nativeElement.querySelector(".name-field")).toBeNull();

    (
      fixture.nativeElement.querySelector(".panel-toggle") as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(history.isPanelOpen()).toBe(true);
    expect(fixture.nativeElement.querySelector(".name-field")).toBeNull();
    expect(
      fixture.nativeElement.querySelector(".panel-content"),
    ).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector(".empty-state").textContent,
    ).toContain("Henüz kayıtlı ölçüm yok");
  });

  it("temizle komutunu viewport katmanına iletmeli", async () => {
    await TestBed.configureTestingModule({
      imports: [MeasurementPanel],
    }).compileComponents();
    const fixture = TestBed.createComponent(MeasurementPanel);
    const history = TestBed.inject(MeasurementHistoryService);
    const clearAll = vi.fn();

    fixture.componentInstance.clearAll.subscribe(clearAll);
    history.openPanel();
    history.addDistance("2,50 m");
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector(
        ".clear-all-button",
      ) as HTMLButtonElement
    ).click();

    expect(clearAll).toHaveBeenCalledOnce();
  });
});
