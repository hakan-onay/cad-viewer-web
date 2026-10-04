import { Injectable } from "@angular/core";

import type {
  MaterialEstimateItem,
  MaterialEstimateSnapshot,
} from "../models/material-estimate";

interface WorkbookFileMap {
  [path: string]: string | Uint8Array;
}

/*
 * MaterialEstimateSnapshot genel CAD malzeme exportunda da kullanılıyor.
 * Teklif ekranı export sırasında bu ek alanı Object.assign ile ekler.
 */
type OfferExportSnapshot = MaterialEstimateSnapshot & {
  offerNumber?: string | null;
};

const TURKISH_CURRENCY = new Intl.NumberFormat("tr-TR", {
  style: "currency",
  currency: "TRY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

@Injectable({
  providedIn: "root",
})
export class MaterialExportService {
  private fontPromise: Promise<{ regular: string; bold: string }> | null = null;

  async exportPdf(snapshot: MaterialEstimateSnapshot): Promise<void> {
    const blob = await this.createPdfBlob(snapshot);
    downloadBlob(blob, `${reportFileName(snapshot)}.pdf`);
  }

  /**
   * PDF'i indirmeden üretir.
   * OfferEditor bu Blob'u önizleme modalında gösterir.
   */
  async createPdfBlob(snapshot: MaterialEstimateSnapshot): Promise<Blob> {
    const document = await this.createPdfDocument(snapshot);
    return document.output("blob");
  }

  /**
   * PDF çizim mantığının tek kaynağıdır.
   * Böylece önizleme ile indirilen PDF birebir aynı olur.
   */
  private async createPdfDocument(
    snapshot: MaterialEstimateSnapshot,
  ): Promise<import("jspdf").jsPDF> {
    if (snapshot.items.length === 0) {
      throw new Error("PDF için en az bir malzeme satırı seçin.");
    }

    const [{ jsPDF }, { autoTable }, fonts] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
      this.loadPdfFonts(),
    ]);
    const document = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
      compress: true,
      putOnlyUsedFonts: true,
    });

    document.addFileToVFS("DejaVuSans.ttf", fonts.regular);
    document.addFont("DejaVuSans.ttf", "DejaVu", "normal");
    document.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold);
    document.addFont("DejaVuSans-Bold.ttf", "DejaVu", "bold");
    document.setFont("DejaVu", "normal");

    const tableStartY = this.drawPdfHeader(document, snapshot);

    const bodyRows: (string | number)[][] = [
      [
        "1",
        snapshot.header.sectionTitle,
        "",
        "",
        "",
        "",
        formatCurrency(snapshot.totals.materialSubtotal),
        "",
        formatCurrency(snapshot.totals.laborSubtotal),
        formatCurrency(snapshot.totals.subtotal),
      ],
      ...snapshot.items.map((item) => [
        "",
        item.description,
        item.unit,
        formatNumber(item.quantity),
        item.brand,
        formatCurrency(item.materialUnitPrice),
        formatCurrency(materialPrice(item)),
        item.laborUnitPrice ? formatCurrency(item.laborUnitPrice) : "",
        item.laborUnitPrice ? formatCurrency(laborPrice(item)) : "",
        formatCurrency(totalPrice(item)),
      ]),
    ];

    autoTable(document, {
      startY: tableStartY,
      margin: {
        top: 14,
        right: 8,
        bottom: 15,
        left: 8,
      },
      theme: "grid",
      head: [
        [
          "SIRA\nNO",
          "MALZEME CİNSİ",
          "BİRİM",
          "MİKTAR",
          "MARKA",
          "MALZEME\nBİRİM FİYATI",
          "MALZEME\nFİYATI",
          "İŞÇİLİK\nBİRİM FİYATI",
          "İŞÇİLİK\nFİYATI",
          "TUTAR",
        ],
      ],
      body: bodyRows,
      styles: {
        font: "DejaVu",
        fontStyle: "normal",
        fontSize: 6.35,
        textColor: [31, 41, 55],
        lineColor: [210, 218, 228],
        lineWidth: 0.13,
        cellPadding: {
          top: 1.75,
          right: 1.2,
          bottom: 1.75,
          left: 1.2,
        },
        valign: "middle",
        overflow: "linebreak",
        minCellHeight: 7.5,
      },
      headStyles: {
        font: "DejaVu",
        fontStyle: "bold",
        fontSize: 6.1,
        fillColor: [30, 58, 95],
        textColor: [255, 255, 255],
        lineColor: [30, 58, 95],
        lineWidth: 0.18,
        halign: "center",
        valign: "middle",
        minCellHeight: 13,
      },
      columnStyles: {
        0: {
          cellWidth: 7,
          halign: "center",
        },
        1: {
          cellWidth: 43,
        },
        2: {
          cellWidth: 11,
          halign: "center",
        },
        3: {
          cellWidth: 12,
          halign: "center",
        },
        4: {
          cellWidth: 15,
        },
        5: {
          cellWidth: 21,
          halign: "right",
        },
        6: {
          cellWidth: 21,
          halign: "right",
        },
        7: {
          cellWidth: 21,
          halign: "right",
        },
        8: {
          cellWidth: 21,
          halign: "right",
        },
        9: {
          cellWidth: 22,
          halign: "right",
        },
      },
      didParseCell: (data) => {
        if (data.section !== "body") {
          return;
        }

        if (data.row.index === 0) {
          data.cell.styles.fillColor = [234, 240, 246];
          data.cell.styles.textColor = [30, 58, 95];
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fontSize = 6.45;
          data.cell.styles.lineColor = [184, 199, 216];
          return;
        }

        if (data.row.index % 2 === 0) {
          data.cell.styles.fillColor = [248, 250, 252];
        }
      },
    });

    const finalY =
      (document as unknown as { lastAutoTable?: { finalY: number } })
        .lastAutoTable?.finalY ?? 50;
    this.drawPdfTotals(document, snapshot, finalY);

    this.addPdfPageFooters(document, snapshot);
    return document;
  }

  async exportExcel(snapshot: MaterialEstimateSnapshot): Promise<void> {
    if (snapshot.items.length === 0) {
      throw new Error("Excel için en az bir malzeme satırı seçin.");
    }

    const { strToU8, zipSync } = await import("fflate");
    const files = createMaterialWorkbookFiles(snapshot);
    const zipped = zipSync(
      Object.fromEntries(
        Object.entries(files).map(([path, content]) => [
          path,
          typeof content === "string" ? strToU8(content) : content,
        ]),
      ),
      { level: 6 },
    );
    const blob = new Blob([zipped], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    downloadBlob(blob, `${reportFileName(snapshot)}.xlsx`);
  }

  private async loadPdfFonts(): Promise<{ regular: string; bold: string }> {
    if (!this.fontPromise) {
      this.fontPromise = Promise.all([
        fetchAssetAsBase64("fonts/DejaVuSans.ttf"),
        fetchAssetAsBase64("fonts/DejaVuSans-Bold.ttf"),
      ]).then(([regular, bold]) => ({ regular, bold }));
    }

    return this.fontPromise;
  }

  private splitPdfText(
    document: import("jspdf").jsPDF,
    value: string | null | undefined,
    maxWidth: number,
  ): string[] {
    const normalized = value?.trim() || "-";

    const result = document.splitTextToSize(normalized, Math.max(8, maxWidth));

    if (Array.isArray(result)) {
      return result.map((line) => String(line));
    }

    return [String(result)];
  }

  /**
   * PDF üst bilgisini çizer ve tablonun başlayacağı Y koordinatını döndürür.
   *
   * Konu / ilgili / adres alanları artık sabit 11.5 mm kutuya zorlanmaz.
   * Metin satırlara bölünür, kart yüksekliği içeriğe göre büyür ve tablo
   * otomatik olarak kartın altından başlar.
   */
  private drawPdfHeader(
    document: import("jspdf").jsPDF,
    snapshot: MaterialEstimateSnapshot,
  ): number {
    const pageWidth = document.internal.pageSize.getWidth();

    const left = 10;
    const right = pageWidth - 10;

    const hasPngLogo =
      snapshot.company.logoUrl?.startsWith("data:image/png;base64,") ?? false;

    const offerNumber = exportOfferNumber(snapshot);

    const title = offerNumber ? "TEKLİF / MALZEME LİSTESİ" : "MALZEME LİSTESİ";

    /*
     * Üst kurumsal çizgi.
     */
    document.setFillColor(30, 58, 95);

    document.rect(left, 6, pageWidth - 20, 1.5, "F");

    const logoY = 10;
    const logoHeight = 14;

    if (hasPngLogo) {
      try {
        document.addImage(
          snapshot.company.logoUrl!,
          "PNG",
          pageWidth - 43,
          logoY,
          33,
          logoHeight,
          "company-logo",
          "FAST",
        );
      } catch {
        // Logo bozuksa dışa aktarma devam eder.
      }
    }

    /*
     * Logo varsa şirket adı ve iletişim bilgileri
     * logonun solundaki alana sarılır.
     */
    const identityTextWidth = hasPngLogo ? pageWidth - 60 : pageWidth - 20;

    document.setFont("DejaVu", "bold");

    document.setFontSize(15);

    document.setTextColor(24, 35, 52);

    const companyNameLines = this.splitPdfText(
      document,
      snapshot.company.name || "Şirket",
      identityTextWidth,
    );

    const companyNameY = 15;
    const companyNameLineHeight = 5.2;

    document.text(companyNameLines, left, companyNameY, {
      lineHeightFactor: 1.08,
    });

    const companyNameBottom =
      companyNameY +
      Math.max(0, companyNameLines.length - 1) * companyNameLineHeight;

    const contact =
      [snapshot.company.address, snapshot.company.phone, snapshot.company.email]
        .filter((value) => !!value?.trim())
        .join("  •  ") || "Şirket iletişim bilgileri";

    document.setFont("DejaVu", "normal");

    document.setFontSize(7.1);

    document.setTextColor(100, 116, 139);

    const contactLines = this.splitPdfText(
      document,
      contact,
      identityTextWidth,
    );

    const contactY = companyNameBottom + 4.7;

    const contactLineHeight = 3.2;

    document.text(contactLines, left, contactY, {
      lineHeightFactor: 1.12,
    });

    const contactBottom =
      contactY + Math.max(0, contactLines.length - 1) * contactLineHeight;

    /*
     * Şirket kimliği alanı uzarsa belge başlığı aşağı iner.
     * Logo da hesaba katılır.
     */
    const identityBottom = Math.max(
      contactBottom,
      hasPngLogo ? logoY + logoHeight : 0,
    );

    const titleY = identityBottom + 7;

    /*
     * Belge adı solda, teklif no ve tarih sağda.
     */
    document.setFont("DejaVu", "bold");

    document.setFontSize(10);

    document.setTextColor(30, 58, 95);

    document.text(title, left, titleY);

    document.setFontSize(7.2);

    document.setTextColor(51, 65, 85);

    if (offerNumber) {
      document.text(`TEKLİF NO: ${offerNumber}`, right, titleY - 1.5, {
        align: "right",
        maxWidth: 90,
      });
    }

    document.setFont("DejaVu", "normal");

    document.setTextColor(100, 116, 139);

    document.text(
      `Tarih: ${formatDate(snapshot.header.date)}`,
      right,
      titleY + 3.6,
      {
        align: "right",
      },
    );

    /*
     * Konu / ilgili / adres kartı.
     *
     * Buradaki bütün değerler önce satırlara bölünür.
     * Kart yüksekliği en uzun kolona göre hesaplanır.
     */
    const cardY = titleY + 7;

    const innerLeft = left + 3;

    const innerWidth = pageWidth - 26;

    const columnGap = 5;

    const subjectWidth = innerWidth * 0.29;

    const relatedWidth = innerWidth * 0.25;

    const addressWidth =
      innerWidth - subjectWidth - relatedWidth - columnGap * 2;

    const subjectX = innerLeft;

    const relatedX = subjectX + subjectWidth + columnGap;

    const addressX = relatedX + relatedWidth + columnGap;

    document.setFont("DejaVu", "normal");

    document.setFontSize(7.05);

    const subjectLines = this.splitPdfText(
      document,
      snapshot.header.subject || "-",
      subjectWidth - 2,
    );

    const relatedLines = this.splitPdfText(
      document,
      snapshot.header.related || "-",
      relatedWidth - 2,
    );

    const addressLines = this.splitPdfText(
      document,
      snapshot.header.address || "-",
      addressWidth - 2,
    );

    const maxValueLines = Math.max(
      subjectLines.length,
      relatedLines.length,
      addressLines.length,
    );

    const valueLineHeight = 3.15;
    const valueOffsetY = 8.4;

    const cardHeight = Math.max(
      12,
      valueOffsetY + Math.max(0, maxValueLines - 1) * valueLineHeight + 3.2,
    );

    document.setDrawColor(216, 224, 233);

    document.setFillColor(248, 250, 252);

    document.setLineWidth(0.18);

    document.roundedRect(
      left,
      cardY,
      pageWidth - 20,
      cardHeight,
      1.3,
      1.3,
      "FD",
    );

    /*
     * Kolonları görsel olarak ayıran çok hafif çizgiler.
     * Uzun metinlerde hangi satırın hangi alana ait olduğu karışmaz.
     */
    document.setDrawColor(226, 232, 240);

    document.setLineWidth(0.12);

    document.line(
      relatedX - columnGap / 2,
      cardY + 3,
      relatedX - columnGap / 2,
      cardY + cardHeight - 3,
    );

    document.line(
      addressX - columnGap / 2,
      cardY + 3,
      addressX - columnGap / 2,
      cardY + cardHeight - 3,
    );

    const labelY = cardY + 4.3;

    document.setFont("DejaVu", "bold");

    document.setFontSize(6.8);

    document.setTextColor(71, 85, 105);

    document.text("KONU", subjectX, labelY);

    document.text("İLGİLİ", relatedX, labelY);

    document.text("ADRES", addressX, labelY);

    const valueY = cardY + valueOffsetY;

    document.setFont("DejaVu", "normal");

    document.setFontSize(7.05);

    document.setTextColor(31, 41, 55);

    document.text(subjectLines, subjectX, valueY, {
      lineHeightFactor: 1.12,
    });

    document.text(relatedLines, relatedX, valueY, {
      lineHeightFactor: 1.12,
    });

    document.text(addressLines, addressX, valueY, {
      lineHeightFactor: 1.12,
    });

    /*
     * AutoTable artık sabit 50 mm'den başlamaz.
     * Kart ne kadar büyürse tablo o kadar aşağı kayar.
     */
    return cardY + cardHeight + 4;
  }

  private drawPdfTotals(
    document: import("jspdf").jsPDF,
    snapshot: MaterialEstimateSnapshot,
    tableEndY: number,
  ): void {
    const pageWidth = document.internal.pageSize.getWidth();

    const pageHeight = document.internal.pageSize.getHeight();

    const sponsorLogos = (snapshot.company.sponsorLogoUrls ?? []).filter(
      (logo) => logo.startsWith("data:image/png;base64,"),
    );

    /*
     * ======================================================
     * SPONSOR ALANI
     * ======================================================
     *
     * Sponsorlar her zaman son sayfanın en altında,
     * footer çizgisinin hemen üstünde bulunur.
     */
    const sponsorsPerRow = 4;

    const sponsorRows = Math.ceil(sponsorLogos.length / sponsorsPerRow);

    const logoWidth = 38;
    const logoHeight = 14;
    const logoGap = 8;
    const sponsorRowHeight = 18;

    const footerLineY = pageHeight - 11;

    const sponsorBottomY = footerLineY - 5;

    const sponsorAreaHeight =
      sponsorRows > 0 ? (sponsorRows - 1) * sponsorRowHeight + logoHeight : 0;

    let sponsorStartY =
      sponsorRows > 0 ? sponsorBottomY - sponsorAreaHeight : 0;

    const minimumSponsorGap = 8;

    /*
     * ======================================================
     * NOT ALANI
     * ======================================================
     *
     * Not metni de satırlara bölünür. Uzun not artık toplam
     * kutularının veya sponsorların üstüne taşmaz.
     */
    const left = 10;
    const right = pageWidth - 10;

    const totalBoxWidth = 94;

    const totalBoxX = right - totalBoxWidth;

    const noteWidth = totalBoxX - left - 8;

    document.setFont("DejaVu", "normal");

    document.setFontSize(7.1);

    const noteLines = this.splitPdfText(
      document,
      snapshot.header.note || "-",
      noteWidth,
    );

    const noteLineHeight = 3.15;

    const noteBlockHeight =
      9 + Math.max(0, noteLines.length - 1) * noteLineHeight + 3;

    /*
     * Toplam kutuları 28 mm yüksekliğinde.
     * Not daha uzunsa özet alanının yüksekliği nota göre büyür.
     */
    const summaryHeight = Math.max(28, noteBlockHeight);

    let startY = tableEndY + 5;

    let sponsorsNeedOwnPage = false;

    /*
     * Sponsor yoksa toplam/not alanı footer'a sığmıyorsa
     * yeni sayfada başlat.
     */
    if (sponsorRows === 0 && startY + summaryHeight > footerLineY - 5) {
      document.addPage();

      startY = 16;
    }

    /*
     * Sponsor varsa özet alanı sponsorların sabit alt bölgesine
     * girmemeli.
     */
    if (
      sponsorRows > 0 &&
      startY + summaryHeight + minimumSponsorGap > sponsorStartY
    ) {
      /*
       * Mevcut sayfada yer yoksa özet alanını yeni sayfaya taşı.
       */
      document.addPage();

      startY = 16;

      sponsorStartY = sponsorBottomY - sponsorAreaHeight;
    }

    /*
     * Çok uzun bir not, boş bir sayfada bile sponsor alanına
     * taşıyorsa sponsorlar için ayrıca son bir sayfa ayrılır.
     *
     * Böylece "sponsorlar her zaman en altta" kuralı bozulmaz.
     */
    if (
      sponsorRows > 0 &&
      startY + summaryHeight + minimumSponsorGap > sponsorStartY
    ) {
      sponsorsNeedOwnPage = true;
    }

    /*
     * ======================================================
     * NOT
     * ======================================================
     */
    document.setFont("DejaVu", "bold");

    document.setFontSize(7);

    document.setTextColor(71, 85, 105);

    document.text("NOT", left, startY + 4);

    document.setFont("DejaVu", "normal");

    document.setFontSize(7.1);

    document.setTextColor(51, 65, 85);

    document.text(noteLines, left, startY + 9, {
      lineHeightFactor: 1.12,
    });

    /*
     * ======================================================
     * KDV HARİÇ TOPLAM
     * ======================================================
     */
    document.setDrawColor(210, 218, 228);

    document.setLineWidth(0.18);

    document.setFillColor(248, 250, 252);

    document.roundedRect(totalBoxX, startY, totalBoxWidth, 13, 1.2, 1.2, "FD");

    document.setFont("DejaVu", "bold");

    document.setFontSize(7.1);

    document.setTextColor(51, 65, 85);

    document.text("KDV HARİÇ TOPLAM", totalBoxX + 4, startY + 5);

    document.text(
      formatCurrency(snapshot.totals.subtotal),
      right - 4,
      startY + 5,
      {
        align: "right",
      },
    );

    document.setFont("DejaVu", "normal");

    document.setFontSize(6.6);

    document.setTextColor(100, 116, 139);

    document.text(
      `Malzeme: ${formatCurrency(snapshot.totals.materialSubtotal)}`,
      totalBoxX + 4,
      startY + 10,
    );

    document.text(
      `İşçilik: ${formatCurrency(snapshot.totals.laborSubtotal)}`,
      right - 4,
      startY + 10,
      {
        align: "right",
      },
    );

    /*
     * ======================================================
     * KDV DAHİL TOPLAM
     * ======================================================
     */
    document.setFillColor(30, 58, 95);

    document.roundedRect(
      totalBoxX,
      startY + 15,
      totalBoxWidth,
      13,
      1.2,
      1.2,
      "F",
    );

    document.setFont("DejaVu", "bold");

    document.setFontSize(7.2);

    document.setTextColor(255, 255, 255);

    document.text(
      `KDV DAHİL TOPLAM (%${formatNumber(snapshot.header.vatRate)})`,
      totalBoxX + 4,
      startY + 23,
    );

    document.setFontSize(8.2);

    document.text(
      formatCurrency(snapshot.totals.grandTotal),
      right - 4,
      startY + 23,
      {
        align: "right",
      },
    );

    /*
     * Çok uzun not varsa sponsorları son ayrı sayfaya taşı.
     */
    if (sponsorsNeedOwnPage) {
      document.addPage();

      sponsorStartY = sponsorBottomY - sponsorAreaHeight;
    }

    /*
     * ======================================================
     * SPONSORLAR
     * ======================================================
     */
    if (sponsorLogos.length > 0) {
      const separatorY = sponsorStartY - 4;

      document.setDrawColor(226, 232, 240);

      document.setLineWidth(0.12);

      document.line(18, separatorY, pageWidth - 18, separatorY);

      for (let row = 0; row < sponsorRows; row += 1) {
        const rowStart = row * sponsorsPerRow;

        const rowLogos = sponsorLogos.slice(
          rowStart,
          rowStart + sponsorsPerRow,
        );

        /*
         * Her satır kendi içinde ortalanır.
         */
        const groupWidth =
          rowLogos.length * logoWidth +
          Math.max(0, rowLogos.length - 1) * logoGap;

        const startX = (pageWidth - groupWidth) / 2;

        rowLogos.forEach((logo, column) => {
          try {
            document.addImage(
              logo,
              "PNG",
              startX + column * (logoWidth + logoGap),
              sponsorStartY + row * sponsorRowHeight,
              logoWidth,
              logoHeight,
              `sponsor-${rowStart + column}`,
              "FAST",
            );
          } catch {
            // Tek bozuk logo exportu bozmaz.
          }
        });
      }
    }
  }

  /**
   * Footer tüm sayfalara en son çizilir.
   *
   * drawPdfTotals yeni sayfa eklese bile o sayfa footer'sız kalmaz.
   */
  private addPdfPageFooters(
    document: import("jspdf").jsPDF,
    snapshot: MaterialEstimateSnapshot,
  ): void {
    const pageCount = document.getNumberOfPages();

    const offerNumber = exportOfferNumber(snapshot);

    for (let page = 1; page <= pageCount; page += 1) {
      document.setPage(page);

      const pageWidth = document.internal.pageSize.getWidth();

      const pageHeight = document.internal.pageSize.getHeight();

      document.setDrawColor(220, 226, 234);

      document.setLineWidth(0.18);

      document.line(8, pageHeight - 11, pageWidth - 8, pageHeight - 11);

      document.setFont("DejaVu", "normal");

      document.setFontSize(6.4);

      document.setTextColor(100, 116, 139);

      const footerText = [
        snapshot.company.name,
        offerNumber ? `Teklif No: ${offerNumber}` : "",
      ]
        .filter(Boolean)
        .join("  •  ");

      /*
       * Uzun şirket adı footer'da sayfa numarasının üstüne çıkmasın.
       */
      const footerLines = this.splitPdfText(
        document,
        footerText,
        pageWidth - 60,
      );

      document.text(footerLines[0] || "", 8, pageHeight - 6.5);

      document.setFontSize(6.5);

      document.setTextColor(90, 99, 112);

      document.text(`${page} / ${pageCount}`, pageWidth - 8, pageHeight - 7, {
        align: "right",
      });
    }
  }
}

export function createMaterialWorkbookFiles(
  snapshot: MaterialEstimateSnapshot,
): WorkbookFileMap {
  const logoBytes = decodePngDataUrl(snapshot.company.logoUrl);

  const hasLogo = logoBytes !== null;

  const sponsorLogoBytes = (snapshot.company.sponsorLogoUrls ?? [])
    .map((logo) => decodePngDataUrl(logo))
    .filter((bytes): bytes is Uint8Array => bytes !== null);

  const drawingImageNames = [
    ...(hasLogo ? ["company-logo.png"] : []),
    ...sponsorLogoBytes.map((_, index) => `sponsor-${index + 1}.png`),
  ];

  const hasDrawing = drawingImageNames.length > 0;

  const headerRow = 8;
  const sectionRow = 9;
  const firstItemRow = 10;

  const lastItemRow = firstItemRow + snapshot.items.length - 1;

  const subtotalRow = lastItemRow + 1;

  const grandTotalRow = subtotalRow + 1;

  const noteRow = grandTotalRow + 2;

  const offerNumber = exportOfferNumber(snapshot);

  const documentTitle = offerNumber
    ? "TEKLİF / MALZEME LİSTESİ"
    : "MALZEME LİSTESİ";

  const rows: string[] = [
    rowXml(1, [inlineCell("A1", snapshot.company.name, 1)], 32),

    rowXml(
      2,
      [
        inlineCell(
          "A2",
          [
            snapshot.company.address,
            snapshot.company.phone,
            snapshot.company.email,
          ]
            .filter(Boolean)
            .join("  •  ") || "Şirket iletişim bilgileri",
          2,
        ),
      ],
      22,
    ),

    rowXml(
      3,
      [
        inlineCell("A3", documentTitle, 13),
        inlineCell("G3", offerNumber ? `TEKLİF NO: ${offerNumber}` : "", 14),
        inlineCell("I3", `TARİH: ${formatDate(snapshot.header.date)}`, 14),
      ],
      26,
    ),

    rowXml(
      4,
      [inlineCell("A4", `KONU: ${snapshot.header.subject || "-"}`, 12)],
      22,
    ),

    rowXml(
      5,
      [inlineCell("A5", `İLGİLİ: ${snapshot.header.related || "-"}`, 12)],
      22,
    ),

    rowXml(
      6,
      [inlineCell("A6", `ADRES: ${snapshot.header.address || "-"}`, 12)],
      24,
    ),

    rowXml(7, [], 8),

    rowXml(
      headerRow,
      [
        inlineCell(`A${headerRow}`, "SIRA NO", 3),
        inlineCell(`B${headerRow}`, "MALZEME CİNSİ", 3),
        inlineCell(`C${headerRow}`, "BİRİM", 3),
        inlineCell(`D${headerRow}`, "MİKTAR", 3),
        inlineCell(`E${headerRow}`, "MARKA", 3),
        inlineCell(`F${headerRow}`, "MALZEME BİRİM FİYATI", 3),
        inlineCell(`G${headerRow}`, "MALZEME FİYATI", 3),
        inlineCell(`H${headerRow}`, "İŞÇİLİK BİRİM FİYATI", 3),
        inlineCell(`I${headerRow}`, "İŞÇİLİK FİYATI", 3),
        inlineCell(`J${headerRow}`, "TUTAR", 3),
      ],
      40,
    ),

    rowXml(
      sectionRow,
      [
        numberCell(`A${sectionRow}`, 1, 4),
        inlineCell(`B${sectionRow}`, snapshot.header.sectionTitle, 4),
        numberCell(`G${sectionRow}`, snapshot.totals.materialSubtotal, 9),
        numberCell(`I${sectionRow}`, snapshot.totals.laborSubtotal, 9),
        numberCell(`J${sectionRow}`, snapshot.totals.subtotal, 9),
      ],
      28,
    ),
  ];

  snapshot.items.forEach((item, index) => {
    const row = firstItemRow + index;

    rows.push(
      rowXml(
        row,
        [
          numberCell(`A${row}`, index + 1, 6),
          inlineCell(`B${row}`, item.description, 5),
          inlineCell(`C${row}`, item.unit, 6),
          numberCell(`D${row}`, item.quantity, 6),
          inlineCell(`E${row}`, item.brand, 5),
          numberCell(`F${row}`, item.materialUnitPrice, 7),
          formulaCell(`G${row}`, `D${row}*F${row}`, materialPrice(item), 7),
          numberCell(`H${row}`, item.laborUnitPrice, 7),
          formulaCell(`I${row}`, `D${row}*H${row}`, laborPrice(item), 7),
          formulaCell(`J${row}`, `G${row}+I${row}`, totalPrice(item), 7),
        ],
        24,
      ),
    );
  });

  rows.push(
    rowXml(
      subtotalRow,
      [
        inlineCell(`A${subtotalRow}`, "KDV HARİÇ GENEL TOPLAM", 8),
        formulaCell(
          `G${subtotalRow}`,
          `SUM(G${firstItemRow}:G${lastItemRow})`,
          snapshot.totals.materialSubtotal,
          9,
        ),
        formulaCell(
          `I${subtotalRow}`,
          `SUM(I${firstItemRow}:I${lastItemRow})`,
          snapshot.totals.laborSubtotal,
          9,
        ),
        formulaCell(
          `J${subtotalRow}`,
          `SUM(J${firstItemRow}:J${lastItemRow})`,
          snapshot.totals.subtotal,
          9,
        ),
      ],
      28,
    ),

    rowXml(
      grandTotalRow,
      [
        inlineCell(
          `A${grandTotalRow}`,
          `KDV DAHİL GENEL TOPLAM (%${formatNumber(snapshot.header.vatRate)})`,
          10,
        ),
        formulaCell(
          `J${grandTotalRow}`,
          `J${subtotalRow}*(1+${snapshot.header.vatRate}/100)`,
          snapshot.totals.grandTotal,
          11,
        ),
      ],
      31,
    ),

    rowXml(
      noteRow,
      [inlineCell(`A${noteRow}`, `NOT: ${snapshot.header.note || "-"}`, 12)],
      34,
    ),
  );

  const merges = [
    hasLogo ? "A1:G1" : "A1:J1",

    hasLogo ? "A2:G2" : "A2:J2",

    "A3:F3",
    "G3:H3",
    "I3:J3",
    "A4:J4",
    "A5:J5",
    "A6:J6",
    `B${sectionRow}:F${sectionRow}`,
    `A${subtotalRow}:F${subtotalRow}`,
    `A${grandTotalRow}:I${grandTotalRow}`,
    `A${noteRow}:J${noteRow}`,
  ];

  const lastDrawingRow =
    noteRow + 2 + Math.max(1, Math.ceil(sponsorLogoBytes.length / 4) * 4);

  const worksheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <dimension ref="A1:J${lastDrawingRow}"/>
  <sheetViews>
    <sheetView workbookViewId="0" showGridLines="0" zoomScale="90">
      <pane ySplit="${sectionRow}" topLeftCell="A${firstItemRow}" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="8" customWidth="1"/>
    <col min="2" max="2" width="46" customWidth="1"/>
    <col min="3" max="3" width="12" customWidth="1"/>
    <col min="4" max="4" width="12" customWidth="1"/>
    <col min="5" max="5" width="20" customWidth="1"/>
    <col min="6" max="6" width="21" customWidth="1"/>
    <col min="7" max="7" width="20" customWidth="1"/>
    <col min="8" max="8" width="21" customWidth="1"/>
    <col min="9" max="9" width="20" customWidth="1"/>
    <col min="10" max="10" width="20" customWidth="1"/>
  </cols>
  <sheetData>${rows.join("")}</sheetData>
  <autoFilter ref="A${headerRow}:J${lastItemRow}"/>
  <mergeCells count="${merges.length}">${merges
    .map((ref) => `<mergeCell ref="${ref}"/>`)
    .join("")}</mergeCells>
  <printOptions horizontalCentered="1"/>
  <pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.15" footer="0.15"/>
  <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>
  ${hasDrawing ? '<drawing r:id="rId1"/>' : ""}
</worksheet>`;

  const files: WorkbookFileMap = {
    "[Content_Types].xml": contentTypesXml(hasDrawing),

    "_rels/.rels": ROOT_RELS_XML,

    "docProps/app.xml": APP_XML,

    "docProps/core.xml": coreXml(snapshot),

    "xl/workbook.xml": WORKBOOK_XML,

    "xl/_rels/workbook.xml.rels": WORKBOOK_RELS_XML,

    "xl/styles.xml": STYLES_XML,

    "xl/worksheets/sheet1.xml": worksheet,
  };

  if (hasDrawing) {
    files["xl/worksheets/_rels/sheet1.xml.rels"] = SHEET_DRAWING_RELS_XML;

    files["xl/drawings/drawing1.xml"] = drawingXml(
      hasLogo,
      sponsorLogoBytes.length,
      noteRow,
    );

    files["xl/drawings/_rels/drawing1.xml.rels"] =
      drawingRelationshipsXml(drawingImageNames);

    if (logoBytes) {
      files["xl/media/company-logo.png"] = logoBytes;
    }

    sponsorLogoBytes.forEach((bytes, index) => {
      files[`xl/media/sponsor-${index + 1}.png`] = bytes;
    });
  }

  return files;
}

function contentTypesXml(hasLogo: boolean): string {
  const logoParts = hasLogo
    ? `
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${logoParts}
</Types>`;
}

const SHEET_DRAWING_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`;

function drawingRelationshipsXml(imageNames: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${imageNames.map((name, index) => `  <Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${name}"/>`).join("\n")}
</Relationships>`;
}

function drawingXml(
  hasCompanyLogo: boolean,
  sponsorCount: number,
  noteRow: number,
): string {
  const anchors: string[] = [];

  let relationship = 1;
  let pictureId = 2;

  if (hasCompanyLogo) {
    /*
     * Şirket logosu sadece ilk iki satırın sağında.
     * Böylece belge başlığı / teklif no alanına taşmaz.
     */
    anchors.push(
      pictureAnchor(
        relationship++,
        pictureId++,
        "company-logo.png",
        8,
        0,
        10,
        2,
      ),
    );
  }

  const sponsorsPerRow = 4;

  const sponsorRows = Math.ceil(sponsorCount / sponsorsPerRow);

  /*
   * A:J genişliği üzerinde grubu ortala.
   */
  const centeredColumns: Record<number, number[]> = {
    1: [4],
    2: [3, 5],
    3: [2, 4, 6],
    4: [1, 3, 5, 7],
  };

  for (let rowIndex = 0; rowIndex < sponsorRows; rowIndex += 1) {
    const rowStart = rowIndex * sponsorsPerRow;

    const rowCount = Math.min(sponsorsPerRow, sponsorCount - rowStart);

    const columns = centeredColumns[rowCount];

    for (let columnIndex = 0; columnIndex < rowCount; columnIndex += 1) {
      const index = rowStart + columnIndex;

      const column = columns[columnIndex];

      anchors.push(
        pictureAnchor(
          relationship++,
          pictureId++,
          `sponsor-${index + 1}.png`,
          column,
          noteRow + 2 + rowIndex * 4,
          column + 2,
          noteRow + 5 + rowIndex * 4,
        ),
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${anchors.join("\n")}
</xdr:wsDr>`;
}

function pictureAnchor(
  relationshipId: number,
  pictureId: number,
  name: string,
  fromColumn: number,
  fromRow: number,
  toColumn: number,
  toRow: number,
): string {
  return `  <xdr:twoCellAnchor editAs="oneCell">
    <xdr:from><xdr:col>${fromColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>${toColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
    <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${pictureId}" name="${name}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>
    <xdr:clientData/>
  </xdr:twoCellAnchor>`;
}

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const APP_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>CAD Viewer Web</Application></Properties>`;

const WORKBOOK_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Malzeme Listesi" sheetId="1" r:id="rId1"/></sheets>
  <calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>
</workbook>`;

const WORKBOOK_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#.##0,00 &quot;₺&quot;"/>
  </numFmts>

  <fonts count="6">
    <font>
      <sz val="10"/>
      <color rgb="FF1F2937"/>
      <name val="Arial"/>
    </font>

    <font>
      <b/>
      <sz val="18"/>
      <color rgb="FF182334"/>
      <name val="Arial"/>
    </font>

    <font>
      <b/>
      <sz val="10"/>
      <color rgb="FF334155"/>
      <name val="Arial"/>
    </font>

    <font>
      <sz val="9"/>
      <color rgb="FF64748B"/>
      <name val="Arial"/>
    </font>

    <font>
      <b/>
      <sz val="10"/>
      <color rgb="FFFFFFFF"/>
      <name val="Arial"/>
    </font>

    <font>
      <b/>
      <sz val="12"/>
      <color rgb="FF1E3A5F"/>
      <name val="Arial"/>
    </font>
  </fonts>

  <fills count="6">
    <fill>
      <patternFill patternType="none"/>
    </fill>

    <fill>
      <patternFill patternType="gray125"/>
    </fill>

    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FF1E3A5F"/>
        <bgColor indexed="64"/>
      </patternFill>
    </fill>

    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FFEAF0F6"/>
        <bgColor indexed="64"/>
      </patternFill>
    </fill>

    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FFF8FAFC"/>
        <bgColor indexed="64"/>
      </patternFill>
    </fill>

    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FF1E3A5F"/>
        <bgColor indexed="64"/>
      </patternFill>
    </fill>
  </fills>

  <borders count="3">
    <border/>

    <border>
      <left style="thin"><color rgb="FFD2DAE4"/></left>
      <right style="thin"><color rgb="FFD2DAE4"/></right>
      <top style="thin"><color rgb="FFD2DAE4"/></top>
      <bottom style="thin"><color rgb="FFD2DAE4"/></bottom>
    </border>

    <border>
      <bottom style="medium"><color rgb="FF1E3A5F"/></bottom>
    </border>
  </borders>

  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>

  <cellXfs count="15">
    <!-- 0 normal -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>

    <!-- 1 company name -->
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0">
      <alignment vertical="center"/>
    </xf>

    <!-- 2 contact/note small -->
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0">
      <alignment vertical="center" wrapText="1"/>
    </xf>

    <!-- 3 table header -->
    <xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0">
      <alignment horizontal="center" vertical="center" wrapText="1"/>
    </xf>

    <!-- 4 section -->
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0">
      <alignment vertical="center" wrapText="1"/>
    </xf>

    <!-- 5 normal text -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0">
      <alignment vertical="center" wrapText="1"/>
    </xf>

    <!-- 6 normal centered -->
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0">
      <alignment horizontal="center" vertical="center"/>
    </xf>

    <!-- 7 currency -->
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>

    <!-- 8 subtotal label -->
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0">
      <alignment horizontal="right" vertical="center"/>
    </xf>

    <!-- 9 subtotal currency -->
    <xf numFmtId="164" fontId="2" fillId="4" borderId="1" xfId="0" applyNumberFormat="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>

    <!-- 10 grand total label -->
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0">
      <alignment horizontal="right" vertical="center"/>
    </xf>

    <!-- 11 grand total currency -->
    <xf numFmtId="164" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>

    <!-- 12 info/note card -->
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0">
      <alignment vertical="center" wrapText="1"/>
    </xf>

    <!-- 13 document title -->
    <xf numFmtId="0" fontId="5" fillId="0" borderId="2" xfId="0">
      <alignment vertical="center"/>
    </xf>

    <!-- 14 document meta -->
    <xf numFmtId="0" fontId="2" fillId="0" borderId="2" xfId="0">
      <alignment horizontal="right" vertical="center" wrapText="1"/>
    </xf>
  </cellXfs>

  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;

function coreXml(snapshot: MaterialEstimateSnapshot): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(snapshot.header.subject)} Malzeme Listesi</dc:title>
  <dc:creator>${escapeXml(snapshot.company.name)}</dc:creator>
  <cp:lastModifiedBy>CAD Viewer Web</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${escapeXml(snapshot.exportedAt)}</dcterms:created>
</cp:coreProperties>`;
}

function rowXml(index: number, cells: string[], height?: number): string {
  const heightAttributes = height ? ` ht="${height}" customHeight="1"` : "";
  return `<row r="${index}"${heightAttributes}>${cells.join("")}</row>`;
}

function inlineCell(reference: string, value: string, style: number): string {
  return `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function numberCell(reference: string, value: number, style: number): string {
  return `<c r="${reference}" s="${style}"><v>${finiteNumber(value)}</v></c>`;
}

function formulaCell(
  reference: string,
  formula: string,
  cachedValue: number,
  style: number,
): string {
  return `<c r="${reference}" s="${style}"><f>${escapeXml(formula)}</f><v>${finiteNumber(cachedValue)}</v></c>`;
}

function decodePngDataUrl(value: string | null | undefined): Uint8Array | null {
  const prefix = "data:image/png;base64,";
  if (!value?.startsWith(prefix)) return null;

  try {
    const binary = globalThis.atob(
      value.slice(prefix.length).replace(/\s/g, ""),
    );
    const bytes = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0),
    );
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return bytes.length >= signature.length &&
      signature.every((byte, index) => bytes[index] === byte)
      ? bytes
      : null;
  } catch {
    return null;
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function materialPrice(item: MaterialEstimateItem): number {
  return roundCurrency(item.quantity * item.materialUnitPrice);
}

function laborPrice(item: MaterialEstimateItem): number {
  return roundCurrency(item.quantity * item.laborUnitPrice);
}

function totalPrice(item: MaterialEstimateItem): number {
  return roundCurrency(materialPrice(item) + laborPrice(item));
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function finiteNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function formatCurrency(value: number): string {
  return TURKISH_CURRENCY.format(finiteNumber(value));
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 4 }).format(
    finiteNumber(value),
  );
}

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("tr-TR").format(date);
}

function exportOfferNumber(snapshot: MaterialEstimateSnapshot): string {
  const offerSnapshot = snapshot as OfferExportSnapshot;

  return offerSnapshot.offerNumber?.trim() ?? "";
}

function reportFileName(snapshot: MaterialEstimateSnapshot): string {
  const base =
    `${snapshot.company.name}-${snapshot.header.subject}-malzeme-listesi`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase();
  return base || "malzeme-listesi";
}

async function fetchAssetAsBase64(relativePath: string): Promise<string> {
  const baseUrl = typeof document !== "undefined" ? document.baseURI : "/";
  const response = await fetch(new URL(relativePath, baseUrl));

  if (!response.ok) {
    throw new Error(`PDF yazı tipi yüklenemedi: ${relativePath}`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + chunkSize),
    );
  }

  return btoa(binary);
}

function downloadBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}
