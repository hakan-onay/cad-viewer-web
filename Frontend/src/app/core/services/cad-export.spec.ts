import { TestBed } from "@angular/core/testing";
import { afterEach, vi } from "vitest";

import { CadExportService } from "./cad-export";

interface CadExportInternals {
  prepareSvg(sourceSvg: SVGSVGElement): SVGSVGElement;
  loadImage(svgBlob: Blob): Promise<HTMLImageElement>;
  canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob>;
  downloadBlob(blob: Blob, fileName: string): void;
  createExportFileName(sourceFileName: string): string;
}

describe("CadExportService", () => {
  let service: CadExportService;
  let internals: CadExportInternals;

  beforeEach(() => {
    TestBed.configureTestingModule({});

    service = TestBed.inject(CadExportService);
    internals = service as unknown as CadExportInternals;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should be created", () => {
    expect(service).toBeTruthy();
  });

  it("should create a PNG file name from the DXF file name", () => {
    const fileName = internals.createExportFileName("ofis-kat-plani.dxf");

    expect(fileName).toBe("ofis-kat-plani-gorunum.png");
  });

  it("should replace invalid file name characters", () => {
    const fileName = internals.createExportFileName("kat:plan?.dxf");

    expect(fileName).toBe("kat_plan_-gorunum.png");
  });

  it("should clear the export error", () => {
    service.errorMessage.set("Test hatası");

    service.clearError();

    expect(service.errorMessage()).toBeNull();
  });

  it("should reject a second export while an export is running", async () => {
    service.isExporting.set(true);

    const sourceSvg = {} as SVGSVGElement;

    const result = await service.exportSvgAsPng(sourceSvg, "plan.dxf");

    expect(result).toBe(false);
    expect(service.isExporting()).toBe(true);
  });

  it("should report an error when the SVG cannot be prepared", async () => {
    const result = await service.exportSvgAsPng(
      null as unknown as SVGSVGElement,
      "plan.dxf",
    );

    expect(result).toBe(false);
    expect(service.errorMessage()).toBeTruthy();
    expect(service.isExporting()).toBe(false);
  });

  it("should export the SVG as a double-resolution PNG", async () => {
    const sourceSvg = {
      viewBox: {
        baseVal: {
          x: 0,
          y: 0,
          width: 1000,
          height: 600,
        },
      },
    } as SVGSVGElement;

    const exportedSvg = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    );

    const image = {} as HTMLImageElement;

    const pngBlob = new Blob(["png"], {
      type: "image/png",
    });

    const drawImage = vi.fn();

    const canvasContext = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
      drawImage,
    } as unknown as CanvasRenderingContext2D;

    vi.spyOn(internals, "prepareSvg").mockReturnValue(exportedSvg);

    vi.spyOn(internals, "loadImage").mockResolvedValue(image);

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      canvasContext,
    );

    vi.spyOn(internals, "canvasToPngBlob").mockResolvedValue(pngBlob);

    const downloadSpy = vi
      .spyOn(internals, "downloadBlob")
      .mockImplementation(() => undefined);

    const result = await service.exportSvgAsPng(sourceSvg, "ofis.dxf");

    expect(result).toBe(true);
    expect(service.errorMessage()).toBeNull();
    expect(service.isExporting()).toBe(false);

    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 2000, 1200);

    expect(downloadSpy).toHaveBeenCalledWith(pngBlob, "ofis-gorunum.png");
  });
});
