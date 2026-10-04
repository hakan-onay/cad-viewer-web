import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";

import { MeasurementHistoryService } from "./measurement-history";

describe("MeasurementHistoryService", () => {
  let service: MeasurementHistoryService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(MeasurementHistoryService);
  });

  it("sayfa açıldığında panel kapalı başlamalı", () => {
    expect(service.isPanelOpen()).toBe(false);
  });

  it("ölçümü verilen ad ve geometriyle kaydetmeli", () => {
    service.setDraftName("Salon duvarı");
    service.addDistance("4,25 m", [
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ]);

    expect(service.measurements()).toEqual([
      expect.objectContaining({
        kind: "distance",
        name: "Salon duvarı",
        value: "4,25 m",
        points: [
          { x: 10, y: 20 },
          { x: 30, y: 40 },
        ],
      }),
    ]);
  });

  it("yeni ölçüm eklenince önceki kaydı korumalı", () => {
    service.addDistance("2 m");
    service.addAngle("90°");

    expect(service.measurements()).toHaveLength(2);
    expect(
      service.measurements().map((measurement) => measurement.name),
    ).toEqual(["Mesafe 1", "Açı 1"]);
  });

  it("yalnız açık temizleme komutuyla bütün ölçümleri kaldırmalı", () => {
    service.addDistance("2 m");
    service.addArea("12 m²", "14 m");
    service.clearMeasurements();

    expect(service.measurements()).toEqual([]);
    expect(service.draftName()).toBe("");
  });
});
