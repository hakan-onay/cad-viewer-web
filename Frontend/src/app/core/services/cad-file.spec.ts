import { TestBed } from "@angular/core/testing";

import { beforeEach, describe, expect, it } from "vitest";

import { CadFileService } from "./cad-file";

describe("CadFileService", () => {
  let service: CadFileService;

  beforeEach(() => {
    TestBed.configureTestingModule({});

    service = TestBed.inject(CadFileService);
  });

  it("servis oluşturulmalı", () => {
    expect(service).toBeTruthy();
  });

  it("DWG ve DXF dışındaki dosyaları reddetmeli", async () => {
    const invalidFile = new File(["geçersiz dosya"], "ornek.pdf", {
      type: "application/pdf",
    });

    const result = await service.selectFile(invalidFile);

    expect(result).toBe(false);
    expect(service.selectedFile()).toBeNull();
    expect(service.drawing()).toBeNull();
    const errorMessage = service.errorMessage() ?? "";
    expect(errorMessage.toLowerCase()).toContain(".dwg");
    expect(errorMessage.toLowerCase()).toContain(".dxf");
  });

  it("hata mesajını temizleyebilmeli", async () => {
    const invalidFile = new File(["geçersiz dosya"], "ornek.txt", {
      type: "text/plain",
    });

    await service.selectFile(invalidFile);

    expect(service.errorMessage()).not.toBeNull();

    service.clearError();

    expect(service.errorMessage()).toBeNull();
  });
});
