import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";

import type { CadDrawingLayer } from "../models/cad-drawing";
import { CadStateService } from "./cad-state";

const LAYERS: CadDrawingLayer[] = [
  { name: "MEKANİK", color: "#38bdf8", visible: true, entityCount: 12 },
];

describe("CadStateService", () => {
  let service: CadStateService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(CadStateService);
  });

  it("kayıtlı proje yüklenince gecikmeli otomatik sığdırmayı kalıcı olarak bastırmalı", () => {
    service.prepareViewRestore();
    service.loadDrawingLayers(LAYERS);
    service.completeViewRestore();

    expect(service.viewRestorePending()).toBe(false);
    expect(service.shouldAutoFitDrawing()).toBe(false);
  });

  it("yeni yerel dosyada otomatik sığdırmayı yeniden etkinleştirmeli", () => {
    service.loadDrawingLayers(LAYERS);

    expect(service.shouldAutoFitDrawing()).toBe(true);
  });
});
