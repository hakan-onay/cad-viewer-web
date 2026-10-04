import { describe, expect, it } from "vitest";

import { normalizeDwgDatabase } from "./dwg-normalizer";

describe("normalizeDwgDatabase", () => {
  it("LINE, katman, birim, renk ve çizgi tipini dönüştürmeli", () => {
    const result = normalizeDwgDatabase(
      {
        header: {
          INSUNITS: 4,
          ACADVER: "AC1032",
          LTSCALE: 2,
        },
        tables: {
          LAYER: {
            entries: [
              {
                name: "WALLS",
                colorIndex: 1,
                lineType: "DASHED",
                lineweight: 35,
                off: false,
                frozen: false,
              },
            ],
          },
          LTYPE: {
            entries: [
              {
                name: "DASHED",
                pattern: [{ elementLength: 12 }, { elementLength: -6 }],
              },
            ],
          },
        },
        entities: [
          {
            type: "LINE",
            handle: "A1",
            layer: "WALLS",
            colorIndex: 256,
            lineType: "BYLAYER",
            lineTypeScale: 0.5,
            startPoint: { x: 10, y: 20, z: 0 },
            endPoint: { x: 110, y: 70, z: 0 },
          },
        ],
      },
      "duvar.dwg",
    );

    expect(result.drawing.fileName).toBe("duvar.dwg");
    expect(result.drawing.unit).toMatchObject({ code: 4, symbol: "mm" });
    expect(result.summary.sourceVersion).toBe("AC1032");
    expect(result.summary.entityCount).toBe(1);
    expect(result.summary.unsupportedEntityCount).toBe(0);
    expect(result.drawing.layers).toEqual([
      {
        name: "WALLS",
        color: "#ff0000",
        visible: true,
        entityCount: 1,
      },
    ]);

    const entity = result.drawing.entities[0];
    expect(entity.type).toBe("line");

    if (entity.type !== "line") {
      throw new Error("LINE nesnesi bekleniyordu.");
    }

    expect(entity.start).toEqual({ x: 10, y: 20 });
    expect(entity.end).toEqual({ x: 110, y: 70 });
    expect(entity.color).toBe("#ff0000");
    expect(entity.lineStyle).toEqual({
      name: "DASHED",
      pattern: [12, -6],
      scale: 1,
      lineWeight: 0.35,
    });
  });

  it("INSERT bloğunu ölçek, dönüş ve katman kalıtımıyla açmalı", () => {
    const result = normalizeDwgDatabase(
      {
        tables: {
          LAYER: {
            entries: [
              { name: "FURNITURE", colorIndex: 3, lineType: "CONTINUOUS" },
            ],
          },
          BLOCK_RECORD: {
            entries: [
              {
                name: "CHAIR",
                basePoint: { x: 0, y: 0, z: 0 },
                entities: [
                  {
                    type: "LINE",
                    handle: "L1",
                    layer: "0",
                    colorIndex: 0,
                    startPoint: { x: 0, y: 0 },
                    endPoint: { x: 10, y: 0 },
                  },
                ],
              },
            ],
          },
        },
        entities: [
          {
            type: "INSERT",
            handle: "I1",
            name: "CHAIR",
            layer: "FURNITURE",
            colorIndex: 256,
            insertionPoint: { x: 100, y: 200, z: 0 },
            xScale: 2,
            yScale: 2,
            rotation: Math.PI / 2,
          },
        ],
      },
      "blok.dwg",
    );

    expect(result.drawing.entities).toHaveLength(1);
    const entity = result.drawing.entities[0];

    if (entity.type !== "line") {
      throw new Error("INSERT içinden LINE bekleniyordu.");
    }

    expect(entity.layerName).toBe("FURNITURE");
    expect(entity.color).toBe("#00ff00");
    expect(entity.start.x).toBeCloseTo(100);
    expect(entity.start.y).toBeCloseTo(200);
    expect(entity.end.x).toBeCloseTo(100);
    expect(entity.end.y).toBeCloseTo(220);
  });

  it("LWPOLYLINE bulge ve değişken genişlik geometrisini üretmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "LWPOLYLINE",
            handle: "P1",
            layer: "0",
            closed: false,
            vertices: [
              { x: 0, y: 0, bulge: 1, startWidth: 10, endWidth: 30 },
              { x: 100, y: 0, bulge: 0 },
            ],
            extrusionDirection: { x: 0, y: 0, z: 1 },
          },
        ],
      },
      "polyline.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "polyline") {
      throw new Error("Polyline bekleniyordu.");
    }

    expect(entity.points.length).toBeGreaterThan(10);
    expect(entity.widthSegments?.length).toBeGreaterThan(10);
    expect(entity.widthPolygons?.length).toBeGreaterThan(10);
    expect(result.drawing.bounds.height).toBeGreaterThan(40);
  });

  it("INSERT ATTRIB değerini ATTDEF varsayılanının yerine bir kez göstermeli", () => {
    const textBase = {
      thickness: 0,
      startPoint: { x: 5, y: 5 },
      endPoint: { x: 5, y: 5 },
      textHeight: 2.5,
      rotation: 0,
      xScale: 1,
      obliqueAngle: 0,
      styleName: "STANDARD",
      generationFlag: 0,
      halign: 0,
      valign: 0,
      extrusionDirection: { x: 0, y: 0, z: 1 },
    };

    const result = normalizeDwgDatabase(
      {
        tables: {
          BLOCK_RECORD: {
            entries: [
              {
                name: "ROOM_TAG",
                basePoint: { x: 0, y: 0 },
                entities: [
                  {
                    type: "ATTDEF",
                    handle: "D1",
                    layer: "0",
                    tag: "ROOM",
                    flags: 0,
                    text: { ...textBase, text: "DEFAULT" },
                  },
                ],
              },
            ],
          },
        },
        entities: [
          {
            type: "INSERT",
            handle: "I1",
            name: "ROOM_TAG",
            layer: "ANNOTATION",
            insertionPoint: { x: 100, y: 200, z: 0 },
            xScale: 1,
            yScale: 1,
            rotation: 0,
            attribs: [
              {
                type: "ATTRIB",
                handle: "A1",
                layer: "0",
                tag: "ROOM",
                flags: 0,
                alignmentPoint: { x: 110, y: 210, z: 0 },
                text: {
                  ...textBase,
                  text: "A101",
                  startPoint: { x: 110, y: 210 },
                },
              },
            ],
          },
        ],
      },
      "attrib.dwg",
    );

    expect(result.drawing.entities).toHaveLength(1);
    const entity = result.drawing.entities[0];

    if (entity.type !== "text") {
      throw new Error("ATTRIB metni bekleniyordu.");
    }

    expect(entity.text).toBe("A101");
    expect(entity.sourceType).toBe("ATTRIB");
    expect(entity.position).toEqual({ x: 110, y: 210 });
    expect(entity.layerName).toBe("ANNOTATION");
  });

  it("MTEXT yerleşimini ve satırlarını korumalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "T1",
            layer: "0",
            insertionPoint: { x: 50, y: 80, z: 0 },
            text: "BİRİNCİ SATIR\\PİKİNCİ SATIR %%d",
            textHeight: 5,
            rotation: Math.PI / 4,
            attachmentPoint: 5,
            rectWidth: 120,
          },
        ],
      },
      "metin.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") {
      throw new Error("Metin bekleniyordu.");
    }

    expect(entity.sourceType).toBe("MTEXT");
    expect(entity.lines).toEqual(["BİRİNCİ SATIR", "İKİNCİ SATIR °"]);
    expect(entity.rotation).toBeCloseTo(45);
    expect(entity.horizontalAlignment).toBe("center");
    expect(entity.verticalAlignment).toBe("middle");
    expect(entity.referenceWidth).toBe(120);
  });

  it("HATCH polyline sınırını dönüştürmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "HATCH",
            handle: "H1",
            layer: "0",
            patternName: "SOLID",
            solidFill: true,
            boundaryPaths: [
              {
                boundaryPathTypeFlag: 1,
                isClosed: true,
                vertices: [
                  { x: 0, y: 0, bulge: 0 },
                  { x: 100, y: 0, bulge: 0 },
                  { x: 100, y: 50, bulge: 0 },
                  { x: 0, y: 50, bulge: 0 },
                ],
              },
            ],
          },
        ],
      },
      "tarama.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "hatch") {
      throw new Error("Hatch bekleniyordu.");
    }

    expect(entity.solidFill).toBe(true);
    expect(entity.loops).toHaveLength(1);
    expect(entity.loops[0].external).toBe(true);
    expect(entity.loops[0].points).toHaveLength(4);
  });

  it("yalnız çizilemeyen nesneleri uyumsuz sayıp özel kayıtları bilgi olarak raporlamalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "LINE",
            handle: "L1",
            layer: "0",
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 1, y: 1 },
          },
          {
            type: "ACAD_PROXY_ENTITY",
            handle: "X1",
            layer: "0",
          },
        ],
      },
      "proxy.dwg",
      { libredwgUnknownEntityCount: 2 },
    );

    expect(result.summary.unsupportedEntityCount).toBe(1);
    expect(result.summary.unsupportedEntityTypes).toEqual({
      ACAD_PROXY_ENTITY: 1,
    });
    expect(result.summary.warnings[0]).toContain("2 özel kayıt");
    expect(result.drawing.unsupportedEntityCount).toBe(1);
  });

  it("kâğıt alanı VIEWPORT kayıtlarını uyumsuz çizim nesnesi saymamalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "LINE",
            handle: "L1",
            layer: "0",
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 10, y: 10 },
          },
          {
            type: "VIEWPORT",
            handle: "V1",
            layer: "0",
          },
        ],
      },
      "viewport.dwg",
    );

    expect(result.summary.entityTypes["VIEWPORT"]).toBe(1);
    expect(result.summary.unsupportedEntityCount).toBe(0);
    expect(result.summary.unsupportedEntityTypes).toEqual({});
    expect(result.summary.warnings.join(" ")).not.toContain("çizilemedi");
  });

  it("çok büyük nokta dizilerinde çağrı yığınını taşırmadan bounds hesaplamalı", () => {
    const vertexCount = 175_000;
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "LWPOLYLINE",
            handle: "BIG-1",
            layer: "0",
            closed: false,
            vertices: Array.from({ length: vertexCount }, (_, index) => ({
              x: index,
              y: index % 500,
            })),
          },
        ],
      },
      "buyuk-cizim.dwg",
    );

    expect(result.drawing.entities).toHaveLength(1);
    expect(result.drawing.bounds.minX).toBe(0);
    expect(result.drawing.bounds.maxX).toBe(vertexCount - 1);
    expect(result.drawing.bounds.minY).toBe(0);
    expect(result.drawing.bounds.maxY).toBe(499);
  }, 15_000);

  it("döngüsel DIMENSION bloğunu sonsuz özyineleme olmadan temel geometriyle korumalı", () => {
    const result = normalizeDwgDatabase(
      {
        tables: {
          BLOCK_RECORD: {
            entries: [
              {
                name: "*D1",
                basePoint: { x: 0, y: 0 },
                entities: [
                  {
                    type: "DIMENSION",
                    handle: "INNER-DIM",
                    name: "*D1",
                    layer: "0",
                  },
                ],
              },
            ],
          },
        },
        entities: [
          {
            type: "LINE",
            handle: "L1",
            layer: "0",
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 100, y: 0 },
          },
          {
            type: "DIMENSION",
            handle: "D1",
            name: "*D1",
            layer: "0",
          },
        ],
      },
      "dongusel-dimension.dwg",
    );

    expect(result.drawing.entities).toHaveLength(1);
    expect(result.drawing.unsupportedEntityCount).toBe(0);
    expect(result.summary.warnings.join(" ")).toContain(
      "temel geometrisiyle korundu",
    );
  });

  it("TEXT Fit hizasını iki nokta arasında doğru ölçek ve açıyla yerleştirmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "TEXT",
            handle: "FIT-1",
            layer: "0",
            text: "FIT TEXT",
            textHeight: 10,
            startPoint: { x: 10, y: 20 },
            endPoint: { x: 110, y: 120 },
            halign: 5,
            valign: 0,
            xScale: 1,
          },
        ],
      },
      "fit-text.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("TEXT bekleniyordu.");

    expect(entity.position).toEqual({ x: 60, y: 70 });
    expect(entity.rotation).toBeCloseTo(45);
    expect(entity.horizontalAlignment).toBe("center");
    expect(entity.widthFactor).toBeGreaterThan(1);
  });

  it("MTEXT yönünü, gerçek sınırlarını ve STYLE font bilgisini korumalı", () => {
    const result = normalizeDwgDatabase(
      {
        tables: {
          STYLE: {
            entries: [
              {
                name: "ROMANS",
                fontFile: "romans.shx",
                widthFactor: 0.8,
                obliqueAngle: Math.PI / 12,
              },
            ],
          },
        },
        entities: [
          {
            type: "MTEXT",
            handle: "MT-1",
            layer: "0",
            text: "İLK SATIR İKİNCİ SATIR",
            insertionPoint: { x: 50, y: 75 },
            textHeight: 5,
            styleName: "ROMANS",
            directionVector: { x: 0, y: 1, z: 0 },
            attachmentPoint: 9,
            rectWidth: 60,
            actualWidth: 52,
            actualHeight: 13,
          },
        ],
      },
      "mtext-style.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.rotation).toBeCloseTo(90);
    expect(entity.horizontalAlignment).toBe("right");
    expect(entity.verticalAlignment).toBe("bottom");
    expect(entity.widthFactor).toBeCloseTo(0.8);
    expect(entity.fontFileName).toBe("romans.shx");
    expect(entity.fontFamily).toContain("Times New Roman");
    expect(entity.actualWidth).toBe(52);
    expect(entity.actualHeight).toBe(13);
  });

  it("LibreDWG MTEXT extents eksenlerini gerçek yatay ve düşey ölçülere çevirmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "MT-EXTENTS",
            layer: "TITLE",
            text: "MİMARLIK",
            insertionPoint: { x: 10, y: 20, z: 0 },
            textHeight: 23.5,
            direction: { x: 1, y: 0, z: 0 },
            extentsWidth: 28.5,
            extentsHeight: 156.4,
          },
        ],
      },
      "mtext-extents.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.actualWidth).toBeCloseTo(156.4);
    expect(entity.actualHeight).toBeCloseTo(28.5);
  });

  it("extents alanları zaten doğru sıradaysa eksenleri gereksiz yere çevirmemeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "MT-EXTENTS-NATIVE",
            layer: "TITLE",
            text: "ELEKTRİK",
            insertionPoint: { x: 10, y: 20, z: 0 },
            textHeight: 10.4,
            extentsWidth: 72,
            extentsHeight: 12.6,
          },
        ],
      },
      "mtext-extents-native.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.actualWidth).toBeCloseTo(72);
    expect(entity.actualHeight).toBeCloseTo(12.6);
  });

  it("tek satırlı MTEXT sözcüğünü dar hücrede ortadan bölmemeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "MT-ROOM",
            layer: "ROOMS",
            text: "ELEKTRİK ODASI",
            insertionPoint: { x: 10, y: 20, z: 0 },
            textHeight: 10,
            rectWidth: 60,
            extentsWidth: 13,
            extentsHeight: 58,
          },
        ],
      },
      "oda-metni.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.lines).toEqual(["ELEKTRİK ODASI"]);
  });

  it("LibreDWG direction alanını sıfır rotation değerinden üstün tutmalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "MT-DIRECTION",
            layer: "NOTES",
            text: "DÜŞEY YAZI",
            insertionPoint: { x: 10, y: 20, z: 0 },
            textHeight: 3,
            rotation: 0,
            direction: { x: 0, y: 1, z: 0 },
            attachmentPoint: 5,
          },
        ],
      },
      "mtext-direction.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.rotation).toBeCloseTo(90);
  });

  it("MTEXT içindeki genişlik, kalın ve italik biçimini korumalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "MT-INLINE",
            layer: "NOTES",
            text: "\\W0.75x;\\fArial|b1|i1|c162|p34;EĞİMLİ NOT",
            insertionPoint: { x: 0, y: 0 },
            textHeight: 4,
          },
        ],
      },
      "mtext-inline.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.text).toBe("EĞİMLİ NOT");
    expect(entity.widthFactor).toBeCloseTo(0.75);
    expect(entity.fontFamily).toContain("Arial");
    expect(entity.fontWeight).toBe(700);
    expect(entity.fontStyle).toBe("italic");
  });

  it("STYLE vertical ve textGenerationFlag alanlarını doğru yorumlamalı", () => {
    const result = normalizeDwgDatabase(
      {
        tables: {
          STYLE: {
            entries: [
              {
                name: "VERTICAL",
                standardFlag: 4,
                textGenerationFlag: 2,
                font: "arialbd.ttf",
              },
            ],
          },
        },
        entities: [
          {
            type: "MTEXT",
            handle: "MT-VERTICAL",
            layer: "NOTES",
            text: "DİKEY",
            insertionPoint: { x: 0, y: 0 },
            textHeight: 4,
            styleName: "VERTICAL",
            drawingDirection: 5,
          },
        ],
      },
      "mtext-vertical-style.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.drawingDirection).toBe("top-to-bottom");
    expect(entity.mirroredX).toBe(true);
    expect(entity.fontWeight).toBe(700);
  });

  it("LEADER köşelerini küçük detay kaybetmeden polyline olarak dönüştürmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "LEADER",
            handle: "LD-1",
            layer: "NOTES",
            vertices: [
              { x: 0, y: 0, z: 0 },
              { x: 0.125, y: 0.25, z: 0 },
              { x: 100, y: 50, z: 0 },
            ],
          },
        ],
      },
      "leader.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "polyline")
      throw new Error("LEADER polyline bekleniyordu.");

    expect(entity.points).toEqual([
      { x: 0, y: 0 },
      { x: 0.125, y: 0.25 },
      { x: 100, y: 50 },
    ]);
    expect(result.summary.unsupportedEntityCount).toBe(0);
  });

  it("AutoCAD Unicode ve Türkçe özel karakter kaçışlarını çözmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "TR-1",
            layer: "NOTES",
            insertionPoint: { x: 10, y: 20, z: 0 },
            textHeight: 2.5,
            text: "E\\U+011Fim: %8\\PÇap %%c50 - Aç\\U+0131 %%d45 \\S1#2;",
          },
        ],
      },
      "turkce.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.text).toBe("Eğim: %8\nÇap Ø50 - Açı °45 1/2");
    expect(entity.lines).toEqual(["Eğim: %8", "Çap Ø50 - Açı °45 1/2"]);
  });

  it("Türkçe SHX içindeki birleşik ÇA ve ÇE gliflerini çözmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "TR-SHX",
            layer: "NOTES",
            insertionPoint: { x: 0, y: 0, z: 0 },
            textHeight: 2.5,
            text: "౺TI ÇIKIŞ KAPAĞI\\P౺MAŞIR ODASI\\PBAH౾ DUVARI",
          },
        ],
      },
      "turkce-shx.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");

    expect(entity.text).toBe("ÇATI ÇIKIŞ KAPAĞI\nÇAMAŞIR ODASI\nBAHÇE DUVARI");
  });

  it("çok büyük dünya koordinatlarını hassas yerel koordinatlara taşımalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "LINE",
            handle: "BIG-1",
            layer: "0",
            startPoint: { x: -849_650_000, y: -15_214_716_000, z: 0 },
            endPoint: { x: -849_649_000, y: -15_214_715_500, z: 0 },
          },
        ],
      },
      "buyuk-koordinat.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "line") throw new Error("LINE bekleniyordu.");

    expect(result.drawing.coordinateOffset).toEqual({
      x: -849_649_500,
      y: -15_214_715_750,
    });
    expect(entity.start).toEqual({ x: -500, y: -250 });
    expect(entity.end).toEqual({ x: 500, y: 250 });
    expect(result.drawing.bounds).toEqual({
      minX: -500,
      minY: -250,
      maxX: 500,
      maxY: 250,
      width: 1000,
      height: 500,
    });
  });

  it("MTEXT paragraf biçimini yazıya karıştırmadan Türkçe Unicode metni çözmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "MTEXT",
            handle: "TR-PARAGRAPH",
            layer: "NOTES",
            insertionPoint: { x: 0, y: 0 },
            textHeight: 2.5,
            text: "\\A1;{\\pqc;E\\U+011Fim: %8\\P\\pql;A\\U+00E7\\U+0131}",
          },
        ],
      },
      "turkce-paragraf.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "text") throw new Error("MTEXT bekleniyordu.");
    expect(entity.text).toBe("Eğim: %8\nAçı");
    expect(entity.text).not.toContain("qc;");
    expect(entity.text).not.toContain("ql;");
  });

  it("clamped kübik splineı 33 örnek yerine dört Bézier kontrol noktasıyla korumalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "SPLINE",
            handle: "BEZIER-1",
            layer: "0",
            degree: 3,
            controlPoints: [
              { x: 0, y: 0 },
              { x: 20, y: 40 },
              { x: 80, y: 40 },
              { x: 100, y: 0 },
            ],
            knots: [0, 0, 0, 0, 1, 1, 1, 1],
          },
        ],
      },
      "bezier.dwg",
    );

    const entity = result.drawing.entities[0];
    if (entity.type !== "spline") throw new Error("SPLINE bekleniyordu.");
    expect(entity.points).toHaveLength(4);
    expect(entity.controlPoints).toHaveLength(4);
  });

  it("büyük blok açılımını kaynak nesne dizisi oluşturmadan hazırlanmış sahneye aktarmalı", () => {
    const result = normalizeDwgDatabase(
      {
        header: {
          EXTMIN: { x: 0, y: 0 },
          EXTMAX: { x: 100, y: 100 },
        },
        tables: {
          BLOCK_RECORD: {
            entries: [
              {
                name: "BIG",
                basePoint: { x: 0, y: 0 },
                entities: [
                  {
                    type: "LINE",
                    handle: "BLOCK-LINE",
                    layer: "0",
                    startPoint: { x: 0, y: 0 },
                    endPoint: { x: 10, y: 10 },
                  },
                  {
                    type: "TEXT",
                    handle: "BLOCK-TEXT",
                    layer: "0",
                    startPoint: { x: 5, y: 5 },
                    textHeight: 2.5,
                    text: "DETAY",
                  },
                ],
              },
            ],
          },
        },
        entities: [
          {
            type: "INSERT",
            handle: "BIG-INSERT",
            name: "BIG",
            layer: "0",
            insertionPoint: { x: 20, y: 30 },
          },
        ],
      },
      "streaming.dwg",
      { streamingEntityLimit: 2 },
    );

    expect(result.drawing.totalEntityCount).toBe(2);
    expect(result.drawing.preparedRenderScene?.batchedEntityCount).toBe(1);
    expect(result.drawing.preparedRenderScene?.detailEntities).toHaveLength(1);
    expect(result.drawing.entities).toBe(
      result.drawing.preparedRenderScene?.detailEntities,
    );
    expect(result.summary.warnings.join(" ")).toContain("akış halinde");
  });

  it("WIPEOUT kırpma sınırını arka plan maskesine dönüştürmeli", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "WIPEOUT",
            handle: "MASK-1",
            layer: "MASKS",
            position: { x: 100, y: 200, z: 0 },
            uPixel: { x: 80, y: 0, z: 0 },
            vPixel: { x: 0, y: 40, z: 0 },
            imageSize: { x: 1, y: 1 },
            clippingBoundaryPath: [
              { x: -0.5, y: -0.5 },
              { x: 0.5, y: -0.5 },
              { x: 0.5, y: 0.5 },
              { x: -0.5, y: 0.5 },
            ],
          },
        ],
      },
      "wipeout.dwg",
    );

    expect(result.summary.unsupportedEntityCount).toBe(0);
    const entity = result.drawing.entities[0];
    if (entity.type !== "hatch")
      throw new Error("WIPEOUT maskesi bekleniyordu.");
    expect(entity.isWipeout).toBe(true);
    expect(entity.loops[0].points).toEqual([
      { x: 100, y: 200 },
      { x: 180, y: 200 },
      { x: 180, y: 240 },
      { x: 100, y: 240 },
    ]);
  });

  it("iki noktalı sıfır alanlı HATCH sınırını çizgi olarak korumalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "HATCH",
            handle: "DEGENERATE-HATCH",
            layer: "0",
            patternName: "SOLID",
            solidFill: 1,
            boundaryPaths: [
              {
                boundaryPathTypeFlag: 3,
                isClosed: 1,
                vertices: [
                  { x: 10, y: 20 },
                  { x: 30, y: 40 },
                ],
              },
            ],
          },
        ],
      },
      "degenerate-hatch.dwg",
    );

    expect(result.summary.unsupportedEntityCount).toBe(0);
    const entity = result.drawing.entities[0];
    if (entity.type !== "polyline")
      throw new Error("HATCH sınır çizgisi bekleniyordu.");
    expect(entity.points).toEqual([
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ]);
  });

  it("boş ATTRIB verisini atlanan çizim nesnesi saymamalı", () => {
    const result = normalizeDwgDatabase(
      {
        entities: [
          {
            type: "LINE",
            handle: "L1",
            layer: "0",
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 10, y: 10 },
          },
          {
            type: "ATTRIB",
            handle: "EMPTY-A1",
            layer: "0",
            flags: 0,
            text: "",
            startPoint: { x: 5, y: 5 },
          },
        ],
      },
      "blank-attrib.dwg",
    );

    expect(result.summary.unsupportedEntityCount).toBe(0);
    expect(result.drawing.entities).toHaveLength(1);
  });
});
