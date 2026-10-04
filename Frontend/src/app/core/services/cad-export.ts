import { Injectable, signal } from "@angular/core";

@Injectable({
  providedIn: "root",
})
export class CadExportService {
  private readonly exportScale = 2;

  private readonly svgStyleProperties = [
    "color",
    "display",
    "visibility",
    "opacity",
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "stroke-dasharray",
    "stroke-dashoffset",
    "stroke-linecap",
    "stroke-linejoin",
    "paint-order",
    "font-family",
    "font-size",
    "font-style",
    "font-weight",
    "letter-spacing",
    "text-anchor",
    "dominant-baseline",
    "filter",
  ];

  readonly isExporting = signal(false);

  readonly errorMessage = signal<string | null>(null);

  async exportSvgAsPng(
    sourceSvg: SVGSVGElement,
    sourceFileName: string,
  ): Promise<boolean> {
    if (this.isExporting()) {
      return false;
    }

    this.isExporting.set(true);
    this.errorMessage.set(null);

    try {
      const exportedSvg = this.prepareSvg(sourceSvg);

      const viewBox = sourceSvg.viewBox.baseVal;

      const width = viewBox.width || sourceSvg.clientWidth || 1000;
      const height = viewBox.height || sourceSvg.clientHeight || 600;

      const svgBlob = new Blob(
        [new XMLSerializer().serializeToString(exportedSvg)],
        {
          type: "image/svg+xml;charset=utf-8",
        },
      );

      const image = await this.loadImage(svgBlob);

      const canvas = document.createElement("canvas");

      canvas.width = Math.round(width * this.exportScale);
      canvas.height = Math.round(height * this.exportScale);

      const context = canvas.getContext("2d");

      if (!context) {
        throw new Error("PNG çizimi için tarayıcı tuvali oluşturulamadı.");
      }

      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";

      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      const pngBlob = await this.canvasToPngBlob(canvas);

      this.downloadBlob(pngBlob, this.createExportFileName(sourceFileName));

      return true;
    } catch (error: unknown) {
      this.errorMessage.set(
        error instanceof Error
          ? error.message
          : "Çizim PNG olarak dışa aktarılırken bilinmeyen bir hata oluştu.",
      );

      return false;
    } finally {
      this.isExporting.set(false);
    }
  }

  clearError(): void {
    this.errorMessage.set(null);
  }

  private prepareSvg(sourceSvg: SVGSVGElement): SVGSVGElement {
    const exportedSvg = sourceSvg.cloneNode(true) as SVGSVGElement;

    this.copyComputedStyles(sourceSvg, exportedSvg);

    exportedSvg.querySelectorAll(".snap-indicator").forEach((element) => {
      element.remove();
    });

    const viewBox = sourceSvg.viewBox.baseVal;

    const width = viewBox.width || sourceSvg.clientWidth || 1000;
    const height = viewBox.height || sourceSvg.clientHeight || 600;

    exportedSvg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    exportedSvg.setAttribute("width", String(width));
    exportedSvg.setAttribute("height", String(height));
    exportedSvg.setAttribute(
      "viewBox",
      `${viewBox.x} ${viewBox.y} ${width} ${height}`,
    );

    exportedSvg.style.width = `${width}px`;
    exportedSvg.style.height = `${height}px`;

    return exportedSvg;
  }

  private copyComputedStyles(
    sourceSvg: SVGSVGElement,
    exportedSvg: SVGSVGElement,
  ): void {
    const sourceElements: Element[] = [
      sourceSvg,
      ...Array.from(sourceSvg.querySelectorAll("*")),
    ];

    const exportedElements: Element[] = [
      exportedSvg,
      ...Array.from(exportedSvg.querySelectorAll("*")),
    ];

    const elementCount = Math.min(
      sourceElements.length,
      exportedElements.length,
    );

    for (let index = 0; index < elementCount; index += 1) {
      const sourceElement = sourceElements[index];
      const exportedElement = exportedElements[index];

      if (!(exportedElement instanceof SVGElement)) {
        continue;
      }

      const computedStyle = getComputedStyle(sourceElement);

      for (const property of this.svgStyleProperties) {
        const value = computedStyle.getPropertyValue(property);

        if (value) {
          exportedElement.style.setProperty(property, value);
        }
      }
    }
  }

  private loadImage(svgBlob: Blob): Promise<HTMLImageElement> {
    const imageUrl = URL.createObjectURL(svgBlob);

    return new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();

      image.onload = () => {
        URL.revokeObjectURL(imageUrl);
        resolve(image);
      };

      image.onerror = () => {
        URL.revokeObjectURL(imageUrl);
        reject(new Error("SVG çizimi PNG görüntüsüne dönüştürülemedi."));
      };

      image.src = imageUrl;
    });
  }

  private canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
            return;
          }

          reject(new Error("PNG dosyası oluşturulamadı."));
        },
        "image/png",
        1,
      );
    });
  }

  private downloadBlob(blob: Blob, fileName: string): void {
    const downloadUrl = URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = fileName;
    link.style.display = "none";

    document.body.appendChild(link);

    link.click();
    link.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(downloadUrl);
    }, 0);
  }

  private createExportFileName(sourceFileName: string): string {
    const baseName =
      sourceFileName.replace(/\.[^/.]+$/, "").trim() || "cad-cizimi";

    const safeBaseName = baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");

    return `${safeBaseName}-gorunum.png`;
  }
}
