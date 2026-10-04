import { describe, expect, it } from "vitest";

import type { MaterialEstimateSnapshot } from "../models/material-estimate";
import { createMaterialWorkbookFiles } from "./material-export";

describe("createMaterialWorkbookFiles", () => {
  it("geçerli XLSX parçalarını, PNG logoyu, Türkçe metni ve toplam formüllerini üretmeli", async () => {
    const snapshot: MaterialEstimateSnapshot = {
      company: {
        id: "company-1",
        name: "Örnek Şirket A.Ş.",
        address: "Aşağı Söğütönü / Eskişehir",
        phone: "+90 222 000 00 00",
        email: "teklif@example.com",
        logoUrl:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        sponsorLogoUrls: [
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        ],
      },
      header: {
        subject: "SPRİNKLER SİSTEMİ",
        related: "Proje Birimi",
        address: "Bozüyük",
        date: "2026-08-25",
        sectionTitle: "SPRİNK TESİSATI VE DAĞITIM KOLLEKTÖRÜ",
        note: "KDV hariçtir.",
        vatRate: 20,
      },
      items: [
        {
          id: "m1",
          order: 1,
          selected: true,
          description: "DN50 KÜRESEL VANA",
          unit: "ADET",
          quantity: 2,
          brand: "ÖRNEK",
          materialUnitPrice: 100,
          laborUnitPrice: 25,
        },
      ],
      totals: {
        selectedItemCount: 1,
        materialSubtotal: 200,
        laborSubtotal: 50,
        subtotal: 250,
        vatAmount: 50,
        grandTotal: 300,
      },
      exportedAt: "2026-08-25T12:00:00.000Z",
    };

    const files = createMaterialWorkbookFiles(snapshot);

    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/app.xml",
      "docProps/core.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/drawings/_rels/drawing1.xml.rels",
      "xl/drawings/drawing1.xml",
      "xl/media/company-logo.png",
      "xl/media/sponsor-1.png",
      "xl/media/sponsor-2.png",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/_rels/sheet1.xml.rels",
      "xl/worksheets/sheet1.xml",
    ]);
    expect(String(files["xl/worksheets/sheet1.xml"])).toContain(
      "Örnek Şirket A.Ş.",
    );
    expect(String(files["xl/worksheets/sheet1.xml"])).toContain(
      "Aşağı Söğütönü / Eskişehir",
    );
    expect(String(files["xl/worksheets/sheet1.xml"])).toContain("<f>D10*F10</f>");
    expect(String(files["xl/worksheets/sheet1.xml"])).toContain(
      '<drawing r:id="rId1"/>',
    );
    expect(String(files["xl/workbook.xml"])).toContain("fullCalcOnLoad");
    expect(String(files["xl/styles.xml"])).toContain("FF1E3A5F");
    expect(files["xl/media/company-logo.png"]).toBeInstanceOf(Uint8Array);
    expect(String(files["xl/drawings/drawing1.xml"])).toContain(
      "sponsor-1.png",
    );

    const { strFromU8, strToU8, unzipSync, zipSync } = await import("fflate");
    const archive = zipSync(
      Object.fromEntries(
        Object.entries(files).map(([path, content]) => [
          path,
          typeof content === "string" ? strToU8(content) : content,
        ]),
      ),
    );
    const reopened = unzipSync(archive);
    expect(strFromU8(reopened["xl/worksheets/sheet1.xml"])).toContain(
      '<drawing r:id="rId1"/>',
    );
    expect(reopened["xl/media/company-logo.png"].slice(0, 8)).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  });
});
