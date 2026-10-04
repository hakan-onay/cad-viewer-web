import { beforeEach, describe, expect, it } from "vitest";

import type { CadTextEntity } from "../models/cad-drawing";
import { DxfImportService } from "./dxf-import";

describe("DxfImportService", () => {
  let service: DxfImportService;

  const createDxfSource = (layerName: string, entityGroups: string[]): string =>
    [
      "0",
      "SECTION",
      "2",
      "HEADER",
      "9",
      "$ACADVER",
      "1",
      "AC1009",
      "9",
      "$INSUNITS",
      "70",
      "4",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "TABLES",
      "0",
      "TABLE",
      "2",
      "LAYER",
      "70",
      "1",
      "0",
      "LAYER",
      "2",
      layerName,
      "70",
      "0",
      "62",
      "7",
      "6",
      "CONTINUOUS",
      "0",
      "ENDTAB",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "ENTITIES",
      ...entityGroups,
      "0",
      "ENDSEC",
      "0",
      "EOF",
    ].join("\n");

  const createDxfWithBlocks = (
    layerNames: string[],
    blockGroups: string[],
    entityGroups: string[],
  ): string =>
    [
      "0",
      "SECTION",
      "2",
      "HEADER",
      "9",
      "$ACADVER",
      "1",
      "AC1009",
      "9",
      "$INSUNITS",
      "70",
      "4",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "TABLES",
      "0",
      "TABLE",
      "2",
      "LAYER",
      "70",
      String(layerNames.length),
      ...layerNames.flatMap((layerName, index) => [
        "0",
        "LAYER",
        "2",
        layerName,
        "70",
        "0",
        "62",
        index === 0 ? "7" : "3",
        "6",
        "CONTINUOUS",
      ]),
      "0",
      "ENDTAB",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "BLOCKS",
      ...blockGroups,
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "ENTITIES",
      ...entityGroups,
      "0",
      "ENDSEC",
      "0",
      "EOF",
    ].join("\n");

  const validDxfSource = createDxfSource("WALLS", [
    "0",
    "LINE",
    "5",
    "1",
    "8",
    "WALLS",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "11",
    "100",
    "21",
    "50",
    "31",
    "0",
  ]);

  const extendedEntitiesDxfSource = createDxfSource("GEOMETRY", [
    "0",
    "POINT",
    "5",
    "10",
    "8",
    "GEOMETRY",
    "10",
    "25",
    "20",
    "30",
    "30",
    "0",

    "0",
    "ELLIPSE",
    "5",
    "11",
    "8",
    "GEOMETRY",
    "10",
    "100",
    "20",
    "100",
    "30",
    "0",
    "11",
    "40",
    "21",
    "0",
    "31",
    "0",
    "40",
    "0.5",
    "41",
    "0",
    "42",
    String(Math.PI * 2),

    "0",
    "SPLINE",
    "5",
    "12",
    "8",
    "GEOMETRY",
    "70",
    "8",
    "71",
    "2",
    "72",
    "6",
    "73",
    "3",
    "74",
    "0",
    "40",
    "0",
    "40",
    "0",
    "40",
    "0",
    "40",
    "1",
    "40",
    "1",
    "40",
    "1",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "10",
    "50",
    "20",
    "100",
    "30",
    "0",
    "10",
    "100",
    "20",
    "0",
    "30",
    "0",
    "210",
    "0",
    "220",
    "0",
    "230",
    "1",
  ]);

  const blockInsertDxfSource = createDxfWithBlocks(
    ["0", "WALLS"],
    [
      "0",
      "BLOCK",
      "5",
      "B1",
      "8",
      "0",
      "2",
      "TEST_BLOCK",
      "70",
      "0",
      "10",
      "10",
      "20",
      "20",
      "30",
      "0",
      "3",
      "TEST_BLOCK",
      "1",
      "",

      "0",
      "LINE",
      "5",
      "L1",
      "8",
      "0",
      "10",
      "10",
      "20",
      "20",
      "30",
      "0",
      "11",
      "20",
      "21",
      "20",
      "31",
      "0",

      "0",
      "ENDBLK",
      "5",
      "EB1",
      "8",
      "0",
    ],
    [
      "0",
      "INSERT",
      "5",
      "I1",
      "8",
      "WALLS",
      "2",
      "TEST_BLOCK",
      "10",
      "100",
      "20",
      "200",
      "30",
      "0",
      "41",
      "2",
      "42",
      "3",
      "50",
      "90",
      "70",
      "2",
      "71",
      "1",
      "44",
      "50",
      "45",
      "0",
    ],
  );

  const nestedBlockDxfSource = createDxfWithBlocks(
    ["0", "ASSEMBLY"],
    [
      "0",
      "BLOCK",
      "5",
      "B1",
      "8",
      "0",
      "2",
      "INNER",
      "70",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "3",
      "INNER",
      "1",
      "",

      "0",
      "LINE",
      "5",
      "L1",
      "8",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "11",
      "10",
      "21",
      "0",
      "31",
      "0",

      "0",
      "CIRCLE",
      "5",
      "C1",
      "8",
      "0",
      "10",
      "5",
      "20",
      "5",
      "30",
      "0",
      "40",
      "2",

      "0",
      "ENDBLK",
      "5",
      "EB1",
      "8",
      "0",

      "0",
      "BLOCK",
      "5",
      "B2",
      "8",
      "0",
      "2",
      "OUTER",
      "70",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "3",
      "OUTER",
      "1",
      "",

      "0",
      "INSERT",
      "5",
      "NI1",
      "8",
      "0",
      "2",
      "INNER",
      "10",
      "10",
      "20",
      "0",
      "30",
      "0",
      "50",
      "90",

      "0",
      "ENDBLK",
      "5",
      "EB2",
      "8",
      "0",
    ],
    [
      "0",
      "INSERT",
      "5",
      "TOP1",
      "8",
      "ASSEMBLY",
      "2",
      "OUTER",
      "10",
      "100",
      "20",
      "200",
      "30",
      "0",
      "41",
      "2",
      "42",
      "3",
      "50",
      "0",
    ],
  );

  const recursiveBlockDxfSource = createDxfWithBlocks(
    ["0", "WALLS"],
    [
      "0",
      "BLOCK",
      "5",
      "B1",
      "8",
      "0",
      "2",
      "RECURSIVE",
      "70",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "3",
      "RECURSIVE",
      "1",
      "",

      "0",
      "LINE",
      "5",
      "L1",
      "8",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "11",
      "10",
      "21",
      "0",
      "31",
      "0",

      "0",
      "INSERT",
      "5",
      "SELF1",
      "8",
      "0",
      "2",
      "RECURSIVE",
      "10",
      "20",
      "20",
      "0",
      "30",
      "0",

      "0",
      "ENDBLK",
      "5",
      "EB1",
      "8",
      "0",
    ],
    [
      "0",
      "INSERT",
      "5",
      "TOP1",
      "8",
      "WALLS",
      "2",
      "RECURSIVE",
      "10",
      "100",
      "20",
      "200",
      "30",
      "0",
    ],
  );

  const solidAndFaceDxfSource = createDxfSource("GEOMETRY", [
    "0",
    "SOLID",
    "5",
    "S1",
    "8",
    "GEOMETRY",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "11",
    "10",
    "21",
    "0",
    "31",
    "0",
    "12",
    "0",
    "22",
    "10",
    "32",
    "0",
    "13",
    "10",
    "23",
    "10",
    "33",
    "0",

    "0",
    "SOLID",
    "5",
    "S2",
    "8",
    "GEOMETRY",
    "10",
    "0",
    "20",
    "20",
    "30",
    "0",
    "11",
    "10",
    "21",
    "20",
    "31",
    "0",
    "12",
    "5",
    "22",
    "30",
    "32",
    "0",
    "13",
    "5",
    "23",
    "30",
    "33",
    "0",

    "0",
    "3DFACE",
    "5",
    "F1",
    "8",
    "GEOMETRY",
    "10",
    "20",
    "20",
    "0",
    "30",
    "0",
    "11",
    "30",
    "21",
    "0",
    "31",
    "0",
    "12",
    "30",
    "22",
    "10",
    "32",
    "0",
    "13",
    "20",
    "23",
    "10",
    "33",
    "0",
    "70",
    "0",
  ]);

  const dimensionDxfSource = createDxfWithBlocks(
    ["0", "DIMENSIONS"],
    [
      "0",
      "BLOCK",
      "5",
      "B1",
      "8",
      "0",
      "2",
      "*D1",
      "70",
      "1",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "3",
      "*D1",
      "1",
      "",

      "0",
      "LINE",
      "5",
      "L1",
      "8",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "11",
      "100",
      "21",
      "0",
      "31",
      "0",

      "0",
      "LINE",
      "5",
      "L2",
      "8",
      "0",
      "10",
      "0",
      "20",
      "-5",
      "30",
      "0",
      "11",
      "0",
      "21",
      "5",
      "31",
      "0",

      "0",
      "TEXT",
      "5",
      "T1",
      "8",
      "0",
      "10",
      "45",
      "20",
      "10",
      "30",
      "0",
      "40",
      "5",
      "1",
      "100",
      "50",
      "0",

      "0",
      "ENDBLK",
      "5",
      "EB1",
      "8",
      "0",
    ],
    [
      "0",
      "DIMENSION",
      "5",
      "D1",
      "8",
      "DIMENSIONS",
      "2",
      "*D1",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "11",
      "50",
      "21",
      "10",
      "31",
      "0",
      "70",
      "32",
      "42",
      "100",
      "1",
      "<>",

      "0",
      "DIMENSION",
      "5",
      "D2",
      "8",
      "DIMENSIONS",
      "2",
      "*D1",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "11",
      "50",
      "21",
      "10",
      "31",
      "0",
      "12",
      "200",
      "22",
      "50",
      "32",
      "0",
      "70",
      "32",
      "42",
      "100",
      "1",
      "<>",
    ],
  );

  const attributedBlockDxfSource = createDxfWithBlocks(
    ["0", "TITLE"],
    [
      "0",
      "BLOCK",
      "5",
      "B-ATTR",
      "8",
      "0",
      "2",
      "TITLE_BLOCK",
      "70",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "3",
      "TITLE_BLOCK",
      "1",
      "",

      "0",
      "LINE",
      "5",
      "BL1",
      "8",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "11",
      "20",
      "21",
      "0",
      "31",
      "0",

      "0",
      "ATTDEF",
      "5",
      "AD1",
      "8",
      "0",
      "10",
      "10",
      "20",
      "5",
      "30",
      "0",
      "40",
      "5",
      "1",
      "DEFAULT PROJECT",
      "3",
      "Proje adı",
      "2",
      "PROJECT",
      "70",
      "0",
      "72",
      "0",
      "74",
      "0",

      "0",
      "ATTDEF",
      "5",
      "AD2",
      "8",
      "0",
      "10",
      "10",
      "20",
      "15",
      "30",
      "0",
      "40",
      "5",
      "1",
      "STATIC",
      "3",
      "Sabit başlık",
      "2",
      "CONSTANT",
      "70",
      "2",
      "72",
      "0",
      "74",
      "0",

      "0",
      "ATTDEF",
      "5",
      "AD3",
      "8",
      "0",
      "10",
      "10",
      "20",
      "25",
      "30",
      "0",
      "40",
      "5",
      "1",
      "GIZLI VARSAYILAN",
      "3",
      "Gizli değer",
      "2",
      "HIDDEN_DEFAULT",
      "70",
      "1",
      "72",
      "0",
      "74",
      "0",

      "0",
      "ATTDEF",
      "5",
      "AD4",
      "8",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "11",
      "20",
      "21",
      "30",
      "31",
      "0",
      "40",
      "4",
      "1",
      "CENTER DEFAULT",
      "3",
      "Ortalanmış değer",
      "2",
      "CENTERED",
      "70",
      "0",
      "72",
      "1",
      "74",
      "2",

      "0",
      "ENDBLK",
      "5",
      "BE-ATTR",
      "8",
      "0",
    ],
    [
      "0",
      "INSERT",
      "5",
      "I1",
      "8",
      "TITLE",
      "66",
      "1",
      "2",
      "TITLE_BLOCK",
      "10",
      "100",
      "20",
      "200",
      "30",
      "0",
      "41",
      "2",
      "42",
      "2",
      "43",
      "1",
      "50",
      "0",

      "0",
      "ATTRIB",
      "5",
      "A1",
      "330",
      "I1",
      "8",
      "0",
      "10",
      "120",
      "20",
      "210",
      "30",
      "0",
      "40",
      "10",
      "1",
      "CAD VIEWER",
      "2",
      "PROJECT",
      "70",
      "0",
      "72",
      "0",
      "74",
      "0",

      "0",
      "ATTRIB",
      "5",
      "A2",
      "330",
      "I1",
      "8",
      "0",
      "10",
      "999",
      "20",
      "999",
      "30",
      "0",
      "11",
      "150",
      "21",
      "225",
      "31",
      "0",
      "40",
      "8",
      "1",
      "MERKEZ DEĞER",
      "2",
      "CENTERED",
      "70",
      "0",
      "72",
      "1",
      "74",
      "2",

      "0",
      "ATTRIB",
      "5",
      "A3",
      "330",
      "I1",
      "8",
      "0",
      "10",
      "130",
      "20",
      "250",
      "30",
      "0",
      "40",
      "6",
      "1",
      "2026",
      "2",
      "DATE",
      "70",
      "0",
      "72",
      "0",
      "74",
      "0",

      "0",
      "ATTRIB",
      "5",
      "A4",
      "330",
      "I1",
      "8",
      "0",
      "10",
      "140",
      "20",
      "260",
      "30",
      "0",
      "40",
      "6",
      "1",
      "GIZLI GERCEK DEGER",
      "2",
      "SECRET",
      "70",
      "1",
      "72",
      "0",
      "74",
      "0",

      "0",
      "SEQEND",
      "5",
      "S-I1",
      "8",
      "TITLE",

      "0",
      "INSERT",
      "5",
      "I2",
      "8",
      "TITLE",
      "2",
      "TITLE_BLOCK",
      "10",
      "300",
      "20",
      "100",
      "30",
      "0",
      "41",
      "1",
      "42",
      "1",
      "43",
      "1",
      "50",
      "0",
    ],
  );

  const hatchDxfSource = createDxfSource("HATCHES", [
    "0",
    "HATCH",
    "5",
    "H1",
    "8",
    "HATCHES",
    "100",
    "AcDbHatch",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "210",
    "0",
    "220",
    "0",
    "230",
    "1",
    "2",
    "SOLID",
    "70",
    "1",
    "71",
    "0",
    "91",
    "2",
    "92",
    "3",
    "72",
    "0",
    "73",
    "1",
    "93",
    "4",
    "10",
    "0",
    "20",
    "0",
    "10",
    "100",
    "20",
    "0",
    "10",
    "100",
    "20",
    "80",
    "10",
    "0",
    "20",
    "80",
    "97",
    "0",
    "92",
    "2",
    "72",
    "0",
    "73",
    "1",
    "93",
    "4",
    "10",
    "30",
    "20",
    "20",
    "10",
    "70",
    "20",
    "20",
    "10",
    "70",
    "20",
    "60",
    "10",
    "30",
    "20",
    "60",
    "97",
    "0",
    "75",
    "0",
    "76",
    "1",
    "98",
    "0",

    "0",
    "HATCH",
    "5",
    "H2",
    "8",
    "HATCHES",
    "100",
    "AcDbHatch",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "210",
    "0",
    "220",
    "0",
    "230",
    "1",
    "2",
    "ANSI31",
    "70",
    "0",
    "71",
    "1",
    "91",
    "1",
    "92",
    "1",
    "93",
    "4",
    "72",
    "1",
    "10",
    "200",
    "20",
    "0",
    "11",
    "260",
    "21",
    "0",
    "72",
    "1",
    "10",
    "260",
    "20",
    "0",
    "11",
    "260",
    "21",
    "40",
    "72",
    "1",
    "10",
    "260",
    "20",
    "40",
    "11",
    "200",
    "21",
    "40",
    "72",
    "1",
    "10",
    "200",
    "20",
    "40",
    "11",
    "200",
    "21",
    "0",
    "97",
    "0",
    "75",
    "0",
    "76",
    "1",
    "52",
    "45",
    "41",
    "2",
    "77",
    "0",
    "78",
    "0",
    "98",
    "0",

    "0",
    "HATCH",
    "5",
    "H3",
    "8",
    "HATCHES",
    "100",
    "AcDbHatch",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "210",
    "0",
    "220",
    "0",
    "230",
    "1",
    "2",
    "SOLID",
    "70",
    "1",
    "71",
    "0",
    "91",
    "1",
    "92",
    "1",
    "93",
    "1",
    "72",
    "2",
    "10",
    "320",
    "20",
    "40",
    "40",
    "20",
    "50",
    "0",
    "51",
    "360",
    "73",
    "1",
    "97",
    "0",
    "75",
    "0",
    "76",
    "1",
    "98",
    "0",
  ]);

  const blockHatchDxfSource = createDxfWithBlocks(
    ["0", "HATCHES"],
    [
      "0",
      "BLOCK",
      "5",
      "BH1",
      "8",
      "0",
      "2",
      "HATCH_BLOCK",
      "70",
      "0",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "3",
      "HATCH_BLOCK",
      "1",
      "",
      "0",
      "HATCH",
      "5",
      "HB1",
      "8",
      "0",
      "100",
      "AcDbHatch",
      "10",
      "0",
      "20",
      "0",
      "30",
      "0",
      "210",
      "0",
      "220",
      "0",
      "230",
      "1",
      "2",
      "SOLID",
      "70",
      "1",
      "71",
      "0",
      "91",
      "1",
      "92",
      "3",
      "72",
      "0",
      "73",
      "1",
      "93",
      "4",
      "10",
      "0",
      "20",
      "0",
      "10",
      "20",
      "20",
      "0",
      "10",
      "20",
      "20",
      "10",
      "10",
      "0",
      "20",
      "10",
      "97",
      "0",
      "75",
      "0",
      "76",
      "1",
      "98",
      "0",
      "0",
      "ENDBLK",
      "5",
      "BHE1",
      "8",
      "0",
    ],
    [
      "0",
      "INSERT",
      "5",
      "HI1",
      "8",
      "HATCHES",
      "2",
      "HATCH_BLOCK",
      "10",
      "100",
      "20",
      "200",
      "30",
      "0",
      "41",
      "2",
      "42",
      "2",
      "43",
      "1",
      "50",
      "90",
    ],
  );

  const lineStyleDxfSource = [
    "0",
    "SECTION",
    "2",
    "HEADER",
    "9",
    "$ACADVER",
    "1",
    "AC1009",
    "9",
    "$INSUNITS",
    "70",
    "4",
    "9",
    "$LTSCALE",
    "40",
    "2",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "TABLES",
    "0",
    "TABLE",
    "2",
    "LTYPE",
    "70",
    "3",
    "0",
    "LTYPE",
    "2",
    "CONTINUOUS",
    "70",
    "0",
    "3",
    "Solid line",
    "72",
    "65",
    "73",
    "0",
    "40",
    "0",
    "0",
    "LTYPE",
    "2",
    "DASHED",
    "70",
    "0",
    "3",
    "Dashed line",
    "72",
    "65",
    "73",
    "2",
    "40",
    "0.75",
    "49",
    "0.5",
    "49",
    "-0.25",
    "0",
    "LTYPE",
    "2",
    "CENTER",
    "70",
    "0",
    "3",
    "Center line",
    "72",
    "65",
    "73",
    "4",
    "40",
    "1.6",
    "49",
    "1",
    "49",
    "-0.2",
    "49",
    "0.2",
    "49",
    "-0.2",
    "0",
    "ENDTAB",
    "0",
    "TABLE",
    "2",
    "LAYER",
    "70",
    "3",
    "0",
    "LAYER",
    "2",
    "0",
    "70",
    "0",
    "62",
    "7",
    "6",
    "CONTINUOUS",
    "370",
    "-3",
    "0",
    "LAYER",
    "2",
    "DASH_LAYER",
    "70",
    "0",
    "62",
    "3",
    "6",
    "DASHED",
    "370",
    "50",
    "0",
    "LAYER",
    "2",
    "BLOCK_LAYER",
    "70",
    "0",
    "62",
    "5",
    "6",
    "CENTER",
    "370",
    "70",
    "0",
    "ENDTAB",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "BLOCKS",
    "0",
    "BLOCK",
    "5",
    "SB0",
    "8",
    "0",
    "2",
    "STYLE_BLOCK",
    "70",
    "0",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "3",
    "STYLE_BLOCK",
    "1",
    "",
    "0",
    "LINE",
    "5",
    "SBL1",
    "8",
    "0",
    "6",
    "BYBLOCK",
    "370",
    "-1",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "11",
    "20",
    "21",
    "0",
    "31",
    "0",
    "0",
    "ENDBLK",
    "5",
    "SBE0",
    "8",
    "0",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "ENTITIES",
    "0",
    "LINE",
    "5",
    "LS1",
    "8",
    "DASH_LAYER",
    "48",
    "1.5",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "11",
    "100",
    "21",
    "0",
    "31",
    "0",
    "0",
    "LINE",
    "5",
    "LS2",
    "8",
    "DASH_LAYER",
    "6",
    "CONTINUOUS",
    "48",
    "0.5",
    "370",
    "100",
    "10",
    "0",
    "20",
    "10",
    "30",
    "0",
    "11",
    "100",
    "21",
    "10",
    "31",
    "0",
    "0",
    "LINE",
    "5",
    "LS3",
    "8",
    "DASH_LAYER",
    "6",
    "HIDDEN",
    "10",
    "0",
    "20",
    "20",
    "30",
    "0",
    "11",
    "100",
    "21",
    "20",
    "31",
    "0",
    "0",
    "INSERT",
    "5",
    "BI1",
    "8",
    "BLOCK_LAYER",
    "2",
    "STYLE_BLOCK",
    "6",
    "CENTER",
    "370",
    "90",
    "10",
    "0",
    "20",
    "30",
    "30",
    "0",
    "0",
    "ENDSEC",
    "0",
    "EOF",
  ].join("\n");

  const bulgedPolylineDxfSource = [
    "0",
    "SECTION",
    "2",
    "HEADER",
    "9",
    "$ACADVER",
    "1",
    "AC1015",
    "9",
    "$INSUNITS",
    "70",
    "4",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "TABLES",
    "0",
    "TABLE",
    "2",
    "LAYER",
    "70",
    "1",
    "0",
    "LAYER",
    "2",
    "CURVES",
    "70",
    "0",
    "62",
    "4",
    "6",
    "CONTINUOUS",
    "0",
    "ENDTAB",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "ENTITIES",
    "0",
    "LWPOLYLINE",
    "5",
    "B1",
    "8",
    "CURVES",
    "90",
    "2",
    "70",
    "0",
    "10",
    "0",
    "20",
    "0",
    "42",
    "1",
    "10",
    "100",
    "20",
    "0",
    "0",
    "LWPOLYLINE",
    "5",
    "B2",
    "8",
    "CURVES",
    "90",
    "2",
    "70",
    "0",
    "10",
    "0",
    "20",
    "120",
    "42",
    "-1",
    "10",
    "100",
    "20",
    "120",
    "0",
    "LWPOLYLINE",
    "5",
    "B3",
    "8",
    "CURVES",
    "90",
    "3",
    "70",
    "1",
    "10",
    "200",
    "20",
    "0",
    "42",
    "0",
    "10",
    "300",
    "20",
    "0",
    "42",
    "0",
    "10",
    "200",
    "20",
    "100",
    "42",
    "1",
    "0",
    "POLYLINE",
    "5",
    "B4",
    "8",
    "CURVES",
    "66",
    "1",
    "70",
    "0",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "0",
    "VERTEX",
    "5",
    "C1",
    "8",
    "CURVES",
    "10",
    "0",
    "20",
    "300",
    "30",
    "0",
    "42",
    "1",
    "0",
    "VERTEX",
    "5",
    "C2",
    "8",
    "CURVES",
    "10",
    "100",
    "20",
    "300",
    "30",
    "0",
    "0",
    "SEQEND",
    "5",
    "C3",
    "8",
    "CURVES",
    "0",
    "ENDSEC",
    "0",
    "EOF",
  ].join("\n");

  const ocsPolylineDxfSource = [
    "0",
    "SECTION",
    "2",
    "HEADER",
    "9",
    "$ACADVER",
    "1",
    "AC1015",
    "9",
    "$INSUNITS",
    "70",
    "4",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "TABLES",
    "0",
    "TABLE",
    "2",
    "LAYER",
    "70",
    "1",
    "0",
    "LAYER",
    "2",
    "OCS",
    "70",
    "0",
    "62",
    "7",
    "6",
    "CONTINUOUS",
    "0",
    "ENDTAB",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "ENTITIES",
    // Varsayılan +Z normali: OCS ve WCS XY aynı kalır.
    "0",
    "LWPOLYLINE",
    "5",
    "D1",
    "8",
    "OCS",
    "90",
    "2",
    "70",
    "0",
    "10",
    "10",
    "20",
    "20",
    "10",
    "110",
    "20",
    "20",
    // -Z normali: OCS X ekseni WCS üzerinde ters döner.
    "0",
    "LWPOLYLINE",
    "5",
    "D2",
    "8",
    "OCS",
    "90",
    "2",
    "70",
    "0",
    "210",
    "0",
    "220",
    "0",
    "230",
    "-1",
    "10",
    "10",
    "20",
    "120",
    "10",
    "110",
    "20",
    "120",
    // +Y normali ve 30 birim elevation: WCS XY = (-OCS X, 30).
    "0",
    "LWPOLYLINE",
    "5",
    "D3",
    "8",
    "OCS",
    "90",
    "2",
    "70",
    "0",
    "38",
    "30",
    "210",
    "0",
    "220",
    "1",
    "230",
    "0",
    "10",
    "10",
    "20",
    "20",
    "10",
    "110",
    "20",
    "20",
    // Klasik 2B POLYLINE da OCS içindedir.
    "0",
    "POLYLINE",
    "5",
    "D4",
    "8",
    "OCS",
    "66",
    "1",
    "70",
    "0",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "210",
    "0",
    "220",
    "0",
    "230",
    "-1",
    "0",
    "VERTEX",
    "5",
    "E1",
    "8",
    "OCS",
    "10",
    "10",
    "20",
    "300",
    "30",
    "0",
    "0",
    "VERTEX",
    "5",
    "E2",
    "8",
    "OCS",
    "10",
    "110",
    "20",
    "300",
    "30",
    "0",
    "0",
    "SEQEND",
    "5",
    "E3",
    "8",
    "OCS",
    // 3B POLYLINE VERTEX noktaları WCS'dir; extrusion tekrar uygulanmamalı.
    "0",
    "POLYLINE",
    "5",
    "D5",
    "8",
    "OCS",
    "66",
    "1",
    "70",
    "8",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "210",
    "0",
    "220",
    "0",
    "230",
    "-1",
    "0",
    "VERTEX",
    "5",
    "F1",
    "8",
    "OCS",
    "70",
    "32",
    "10",
    "10",
    "20",
    "400",
    "30",
    "5",
    "0",
    "VERTEX",
    "5",
    "F2",
    "8",
    "OCS",
    "70",
    "32",
    "10",
    "110",
    "20",
    "400",
    "30",
    "10",
    "0",
    "SEQEND",
    "5",
    "F3",
    "8",
    "OCS",
    "0",
    "ENDSEC",
    "0",
    "EOF",
  ].join("\n");

  const polylineWidthDxfSource = [
    "0",
    "SECTION",
    "2",
    "HEADER",
    "9",
    "$ACADVER",
    "1",
    "AC1015",
    "9",
    "$INSUNITS",
    "70",
    "4",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "TABLES",
    "0",
    "TABLE",
    "2",
    "LAYER",
    "70",
    "1",
    "0",
    "LAYER",
    "2",
    "WIDTHS",
    "70",
    "0",
    "62",
    "3",
    "6",
    "CONTINUOUS",
    "0",
    "ENDTAB",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "ENTITIES",
    // Değişken genişlik: 10 birimden 30 birime.
    "0",
    "LWPOLYLINE",
    "5",
    "D10",
    "8",
    "WIDTHS",
    "90",
    "2",
    "70",
    "0",
    "10",
    "0",
    "20",
    "0",
    "40",
    "10",
    "41",
    "30",
    "10",
    "100",
    "20",
    "0",
    // Sabit genişlik.
    "0",
    "LWPOLYLINE",
    "5",
    "D11",
    "8",
    "WIDTHS",
    "90",
    "2",
    "70",
    "0",
    "43",
    "20",
    "10",
    "0",
    "20",
    "100",
    "10",
    "100",
    "20",
    "100",
    // Değişken genişlik varsa grup 43 kullanılmamalı.
    "0",
    "LWPOLYLINE",
    "5",
    "D12",
    "8",
    "WIDTHS",
    "90",
    "2",
    "70",
    "0",
    "43",
    "50",
    "10",
    "0",
    "20",
    "200",
    "40",
    "5",
    "41",
    "15",
    "10",
    "100",
    "20",
    "200",
    // Bulge yayı boyunca genişlik enterpole edilmeli.
    "0",
    "LWPOLYLINE",
    "5",
    "D13",
    "8",
    "WIDTHS",
    "90",
    "2",
    "70",
    "0",
    "10",
    "0",
    "20",
    "300",
    "40",
    "10",
    "41",
    "30",
    "42",
    "1",
    "10",
    "100",
    "20",
    "300",
    // Klasik POLYLINE başlığındaki varsayılan genişlikler.
    "0",
    "POLYLINE",
    "5",
    "D14",
    "8",
    "WIDTHS",
    "66",
    "1",
    "70",
    "0",
    "40",
    "12",
    "41",
    "24",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "0",
    "VERTEX",
    "5",
    "E10",
    "8",
    "WIDTHS",
    "10",
    "0",
    "20",
    "400",
    "30",
    "0",
    "0",
    "VERTEX",
    "5",
    "E11",
    "8",
    "WIDTHS",
    "10",
    "100",
    "20",
    "400",
    "30",
    "0",
    "0",
    "SEQEND",
    "5",
    "E12",
    "8",
    "WIDTHS",
    // VERTEX 40/41 değerleri başlık varsayılanını ezmeli.
    "0",
    "POLYLINE",
    "5",
    "D15",
    "8",
    "WIDTHS",
    "66",
    "1",
    "70",
    "0",
    "40",
    "12",
    "41",
    "24",
    "10",
    "0",
    "20",
    "0",
    "30",
    "0",
    "0",
    "VERTEX",
    "5",
    "E13",
    "8",
    "WIDTHS",
    "10",
    "0",
    "20",
    "500",
    "30",
    "0",
    "40",
    "8",
    "41",
    "18",
    "0",
    "VERTEX",
    "5",
    "E14",
    "8",
    "WIDTHS",
    "10",
    "100",
    "20",
    "500",
    "30",
    "0",
    "0",
    "SEQEND",
    "5",
    "E15",
    "8",
    "WIDTHS",
    "0",
    "ENDSEC",
    "0",
    "EOF",
  ].join("\n");

  const textMTextDxfSource = createDxfSource("TEXTS", [
    // Orta/merkez hizalı, eğik ve yatay aynalanmış tek satır TEXT.
    "0",
    "TEXT",
    "5",
    "T1",
    "8",
    "TEXTS",
    "10",
    "10",
    "20",
    "10",
    "30",
    "0",
    "11",
    "200",
    "21",
    "100",
    "31",
    "0",
    "40",
    "20",
    "1",
    "CENTER TEXT",
    "7",
    "NOTES",
    "41",
    "1.25",
    "50",
    "15",
    "51",
    "12",
    "71",
    "2",
    "72",
    "1",
    "73",
    "2",

    // FIT: yükseklik sabit kalmalı, genişlik iki hizalama noktasına uymalı.
    "0",
    "TEXT",
    "5",
    "T2",
    "8",
    "TEXTS",
    "10",
    "20",
    "20",
    "160",
    "30",
    "0",
    "11",
    "220",
    "21",
    "160",
    "31",
    "0",
    "40",
    "10",
    "1",
    "FIT",
    "72",
    "5",
    "73",
    "0",

    // ALIGNED: yükseklik ve dönüş iki hizalama noktasından hesaplanmalı.
    "0",
    "TEXT",
    "5",
    "T3",
    "8",
    "TEXTS",
    "10",
    "20",
    "20",
    "200",
    "30",
    "0",
    "11",
    "220",
    "21",
    "300",
    "31",
    "0",
    "40",
    "10",
    "1",
    "ALIGNED",
    "72",
    "3",
    "73",
    "0",

    // Biçim kodları, otomatik sarma, yön vektörü ve özel arka planlı MTEXT.
    "0",
    "MTEXT",
    "5",
    "M1",
    "8",
    "TEXTS",
    "10",
    "300",
    "20",
    "100",
    "30",
    "0",
    "40",
    "12",
    "41",
    "120",
    "71",
    "5",
    "72",
    "1",
    "44",
    "1.5",
    "73",
    "2",
    "50",
    "0.25",
    "11",
    "0",
    "21",
    "1",
    "31",
    "0",
    "90",
    "1",
    "420",
    "2236962",
    "45",
    "1.4",
    "7",
    "NOTES",
    "1",
    "{\\H1.5x;PROJE\\PDETAY \\S1/2; \\U+00D8 %%d UZUN SATIR TESTI}",

    // Son yazılan dönüş değeri yön vektörünü ezmeli; ek noktası sağ-alt olmalı.
    "0",
    "MTEXT",
    "5",
    "M2",
    "8",
    "TEXTS",
    "10",
    "520",
    "20",
    "320",
    "30",
    "0",
    "40",
    "10",
    "41",
    "90",
    "71",
    "9",
    "72",
    "3",
    "11",
    "1",
    "21",
    "0",
    "31",
    "0",
    "50",
    "0.7853981633974483",
    "90",
    "2",
    "45",
    "1.25",
    "1",
    "BOTTOM RIGHT",
  ]);

  beforeEach(() => {
    service = new DxfImportService();
  });

  it("servis oluşturulmalı", () => {
    expect(service).toBeTruthy();
  });

  it("DXF özetini oluşturmalı", () => {
    const summary = service.parseSummary(validDxfSource);

    expect(summary.entityCount).toBe(1);
    expect(summary.layerNames).toContain("WALLS");
    expect(summary.entityTypes["LINE"]).toBe(1);
  });

  it("LINE nesnesini çizgi modeline dönüştürmeli", () => {
    const result = service.importDrawing(validDxfSource, "test-cizimi.dxf");

    expect(result.drawing.fileName).toBe("test-cizimi.dxf");
    expect(result.drawing.entities).toHaveLength(1);
    expect(result.drawing.layers).toHaveLength(1);
    expect(result.drawing.unsupportedEntityCount).toBe(0);

    const entity = result.drawing.entities[0];

    expect(entity.type).toBe("line");

    if (entity.type !== "line") {
      throw new Error("İçe aktarılan nesnenin çizgi olması bekleniyordu.");
    }

    expect(entity.layerName).toBe("WALLS");
    expect(entity.start).toEqual({ x: 0, y: 0 });
    expect(entity.end).toEqual({ x: 100, y: 50 });
  });

  it("çizim sınırlarını hesaplamalı", () => {
    const result = service.importDrawing(validDxfSource, "sinir-testi.dxf");

    expect(result.drawing.bounds.minX).toBe(0);
    expect(result.drawing.bounds.minY).toBe(0);
    expect(result.drawing.bounds.maxX).toBe(100);
    expect(result.drawing.bounds.maxY).toBe(50);
    expect(result.drawing.bounds.width).toBe(100);
    expect(result.drawing.bounds.height).toBe(50);
  });

  it("POINT nesnesini nokta modeline dönüştürmeli", () => {
    const result = service.importDrawing(
      extendedEntitiesDxfSource,
      "gelismis.dxf",
    );

    const point = result.drawing.entities.find(
      (entity) => entity.type === "point",
    );

    expect(point).toBeDefined();

    if (!point || point.type !== "point") {
      throw new Error("İçe aktarılan POINT nesnesi bulunamadı.");
    }

    expect(point.position).toEqual({
      x: 25,
      y: 30,
    });
  });

  it("ELLIPSE nesnesini örnek noktalara dönüştürmeli", () => {
    const result = service.importDrawing(
      extendedEntitiesDxfSource,
      "gelismis.dxf",
    );

    const ellipse = result.drawing.entities.find(
      (entity) => entity.type === "ellipse",
    );

    expect(ellipse).toBeDefined();

    if (!ellipse || ellipse.type !== "ellipse") {
      throw new Error("İçe aktarılan ELLIPSE nesnesi bulunamadı.");
    }

    expect(ellipse.center).toEqual({
      x: 100,
      y: 100,
    });

    expect(ellipse.majorAxisVector).toEqual({
      x: 40,
      y: 0,
    });

    expect(ellipse.axisRatio).toBe(0.5);
    expect(ellipse.closed).toBe(true);
    expect(ellipse.points.length).toBeGreaterThanOrEqual(24);

    const xValues = ellipse.points.map((point) => point.x);
    const yValues = ellipse.points.map((point) => point.y);

    expect(Math.min(...xValues)).toBeCloseTo(60, 5);
    expect(Math.max(...xValues)).toBeCloseTo(140, 5);
    expect(Math.min(...yValues)).toBeCloseTo(80, 5);
    expect(Math.max(...yValues)).toBeCloseTo(120, 5);
  });

  it("SPLINE nesnesini B-spline noktalarına dönüştürmeli", () => {
    const result = service.importDrawing(
      extendedEntitiesDxfSource,
      "gelismis.dxf",
    );

    const spline = result.drawing.entities.find(
      (entity) => entity.type === "spline",
    );

    expect(spline).toBeDefined();

    if (!spline || spline.type !== "spline") {
      throw new Error("İçe aktarılan SPLINE nesnesi bulunamadı.");
    }

    expect(spline.degree).toBe(2);
    expect(spline.controlPoints).toHaveLength(3);
    expect(spline.knots).toEqual([0, 0, 0, 1, 1, 1]);
    expect(spline.weights).toEqual([1, 1, 1]);
    expect(spline.points.length).toBeGreaterThanOrEqual(32);

    expect(spline.points[0].x).toBeCloseTo(0, 5);
    expect(spline.points[0].y).toBeCloseTo(0, 5);

    const lastPoint = spline.points[spline.points.length - 1];

    expect(lastPoint.x).toBeCloseTo(100, 5);
    expect(lastPoint.y).toBeCloseTo(0, 5);

    expect(Math.max(...spline.points.map((point) => point.y))).toBeGreaterThan(
      49,
    );
  });

  it("yeni nesne tiplerini desteklenen olarak saymalı", () => {
    const result = service.importDrawing(
      extendedEntitiesDxfSource,
      "gelismis.dxf",
    );

    expect(result.summary.entityCount).toBe(3);
    expect(result.summary.entityTypes["POINT"]).toBe(1);
    expect(result.summary.entityTypes["ELLIPSE"]).toBe(1);
    expect(result.summary.entityTypes["SPLINE"]).toBe(1);
    expect(result.drawing.entities).toHaveLength(3);
    expect(result.drawing.unsupportedEntityCount).toBe(0);
  });

  it("INSERT bloğunu taban noktası, ölçek, dönüş ve dizi bilgileriyle açmalı", () => {
    const result = service.importDrawing(
      blockInsertDxfSource,
      "block-array.dxf",
    );

    expect(result.summary.entityCount).toBe(1);
    expect(result.summary.entityTypes["INSERT"]).toBe(1);
    expect(result.drawing.entities).toHaveLength(2);
    expect(result.drawing.unsupportedEntityCount).toBe(0);

    const [firstEntity, secondEntity] = result.drawing.entities;

    if (firstEntity.type !== "line" || secondEntity.type !== "line") {
      throw new Error(
        "INSERT içindeki nesnelerin çizgi olarak açılması bekleniyordu.",
      );
    }

    expect(firstEntity.id).not.toBe(secondEntity.id);
    expect(firstEntity.layerName).toBe("WALLS");
    expect(secondEntity.layerName).toBe("WALLS");

    expect(firstEntity.start.x).toBeCloseTo(100, 6);
    expect(firstEntity.start.y).toBeCloseTo(200, 6);
    expect(firstEntity.end.x).toBeCloseTo(100, 6);
    expect(firstEntity.end.y).toBeCloseTo(220, 6);

    expect(secondEntity.start.x).toBeCloseTo(100, 6);
    expect(secondEntity.start.y).toBeCloseTo(250, 6);
    expect(secondEntity.end.x).toBeCloseTo(100, 6);
    expect(secondEntity.end.y).toBeCloseTo(270, 6);

    expect(result.drawing.layers).toHaveLength(1);
    expect(result.drawing.layers[0].name).toBe("WALLS");
    expect(result.drawing.layers[0].entityCount).toBe(2);
  });

  it("iç içe INSERT dönüşümlerini birleştirmeli", () => {
    const result = service.importDrawing(
      nestedBlockDxfSource,
      "nested-block.dxf",
    );

    expect(result.drawing.entities).toHaveLength(2);
    expect(result.drawing.unsupportedEntityCount).toBe(0);

    const line = result.drawing.entities.find(
      (entity) => entity.type === "line",
    );
    const ellipse = result.drawing.entities.find(
      (entity) => entity.type === "ellipse",
    );

    if (!line || line.type !== "line") {
      throw new Error("İç içe bloktan açılan çizgi bulunamadı.");
    }

    if (!ellipse || ellipse.type !== "ellipse") {
      throw new Error(
        "Orantısız ölçeklenen dairenin elipse dönüşmesi bekleniyordu.",
      );
    }

    expect(line.id.match(/INSERT/g)).toHaveLength(2);
    expect(line.start.x).toBeCloseTo(120, 6);
    expect(line.start.y).toBeCloseTo(200, 6);
    expect(line.end.x).toBeCloseTo(120, 6);
    expect(line.end.y).toBeCloseTo(230, 6);

    expect(ellipse.center.x).toBeCloseTo(110, 6);
    expect(ellipse.center.y).toBeCloseTo(215, 6);
    expect(ellipse.points).toHaveLength(96);

    expect(
      result.drawing.entities.every(
        (entity) => entity.layerName === "ASSEMBLY",
      ),
    ).toBe(true);
  });

  it("döngüsel blok referansını sonsuz döngüye girmeden konum işaretiyle korumalı", () => {
    const result = service.importDrawing(
      recursiveBlockDxfSource,
      "recursive-block.dxf",
    );

    expect(result.drawing.entities).toHaveLength(2);
    expect(result.drawing.unsupportedEntityCount).toBe(0);

    const entity = result.drawing.entities[0];

    if (entity.type !== "line") {
      throw new Error(
        "Döngüsel bloktaki geçerli çizginin korunması bekleniyordu.",
      );
    }

    expect(entity.start).toEqual({
      x: 100,
      y: 200,
    });

    expect(entity.end).toEqual({
      x: 110,
      y: 200,
    });
  });

  it("SOLID köşelerini doğru sırayla kapalı polyline modeline dönüştürmeli", () => {
    const result = service.importDrawing(
      solidAndFaceDxfSource,
      "solid-face.dxf",
    );

    const solid = result.drawing.entities.find(
      (entity) => entity.id === "SOLID-S1",
    );

    if (!solid || solid.type !== "polyline") {
      throw new Error("Dörtgen SOLID nesnesi bulunamadı.");
    }

    expect(solid.closed).toBe(true);
    expect(solid.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]);
  });

  it("üçgen SOLID nesnesindeki yinelenen son köşeyi kaldırmalı", () => {
    const result = service.importDrawing(
      solidAndFaceDxfSource,
      "solid-face.dxf",
    );

    const triangle = result.drawing.entities.find(
      (entity) => entity.id === "SOLID-S2",
    );

    if (!triangle || triangle.type !== "polyline") {
      throw new Error("Üçgen SOLID nesnesi bulunamadı.");
    }

    expect(triangle.closed).toBe(true);
    expect(triangle.points).toEqual([
      { x: 0, y: 20 },
      { x: 10, y: 20 },
      { x: 5, y: 30 },
    ]);
  });

  it("3DFACE dördüncü köşesini korumalı ve desteklenen olarak saymalı", () => {
    const result = service.importDrawing(
      solidAndFaceDxfSource,
      "solid-face.dxf",
    );

    const face = result.drawing.entities.find(
      (entity) => entity.id === "3DFACE-F1",
    );

    if (!face || face.type !== "polyline") {
      throw new Error("3DFACE nesnesi bulunamadı.");
    }

    expect(face.closed).toBe(true);
    expect(face.points).toEqual([
      { x: 20, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 10 },
      { x: 20, y: 10 },
    ]);

    expect(result.summary.entityCount).toBe(3);
    expect(result.summary.entityTypes["SOLID"]).toBe(2);
    expect(result.summary.entityTypes["3DFACE"]).toBe(1);
    expect(result.drawing.entities).toHaveLength(3);
    expect(result.drawing.unsupportedEntityCount).toBe(0);
  });

  it("DIMENSION anonim geometri bloğunu çizgi ve metin nesnelerine açmalı", () => {
    const result = service.importDrawing(dimensionDxfSource, "dimension.dxf");

    expect(result.summary.entityCount).toBe(2);
    expect(result.summary.entityTypes["DIMENSION"]).toBe(2);
    expect(result.drawing.entities).toHaveLength(6);
    expect(result.drawing.unsupportedEntityCount).toBe(0);

    const firstDimensionEntities = result.drawing.entities.filter((entity) =>
      entity.id.startsWith("DIMENSION-D1/"),
    );

    expect(firstDimensionEntities).toHaveLength(3);
    expect(
      firstDimensionEntities.every(
        (entity) => entity.layerName === "DIMENSIONS",
      ),
    ).toBe(true);

    const dimensionLine = firstDimensionEntities.find(
      (entity) => entity.id === "DIMENSION-D1/LINE-L1",
    );

    const dimensionText = firstDimensionEntities.find(
      (entity) => entity.id === "DIMENSION-D1/TEXT-T1",
    );

    if (!dimensionLine || dimensionLine.type !== "line") {
      throw new Error("DIMENSION ölçü çizgisi bulunamadı.");
    }

    if (!dimensionText || dimensionText.type !== "text") {
      throw new Error("DIMENSION ölçü metni bulunamadı.");
    }

    expect(dimensionLine.start).toEqual({ x: 0, y: 0 });
    expect(dimensionLine.end).toEqual({ x: 100, y: 0 });
    expect(dimensionText.position).toEqual({ x: 45, y: 10 });
    expect(dimensionText.text).toBe("100");

    expect(result.drawing.layers).toHaveLength(1);
    expect(result.drawing.layers[0].name).toBe("DIMENSIONS");
    expect(result.drawing.layers[0].entityCount).toBe(6);
  });

  it("DIMENSION yerleştirme noktasını tüm blok geometrisine uygulamalı", () => {
    const result = service.importDrawing(dimensionDxfSource, "dimension.dxf");

    const positionedLine = result.drawing.entities.find(
      (entity) => entity.id === "DIMENSION-D2/LINE-L1",
    );

    const positionedText = result.drawing.entities.find(
      (entity) => entity.id === "DIMENSION-D2/TEXT-T1",
    );

    if (!positionedLine || positionedLine.type !== "line") {
      throw new Error("Yerleştirilen DIMENSION çizgisi bulunamadı.");
    }

    if (!positionedText || positionedText.type !== "text") {
      throw new Error("Yerleştirilen DIMENSION metni bulunamadı.");
    }

    expect(positionedLine.start).toEqual({ x: 200, y: 50 });
    expect(positionedLine.end).toEqual({ x: 300, y: 50 });
    expect(positionedText.position).toEqual({ x: 245, y: 60 });
  });

  it("ATTRIB değerini ATTDEF varsayılanının yerine tek kez göstermeli", () => {
    const result = service.importDrawing(attributedBlockDxfSource, "antet.dxf");

    const firstInsertEntities = result.drawing.entities.filter((entity) =>
      entity.id.startsWith("INSERT-I1[1,1]/"),
    );

    expect(firstInsertEntities).toHaveLength(5);
    expect(
      firstInsertEntities.filter((entity) => entity.type === "text"),
    ).toHaveLength(4);

    const firstInsertTexts = firstInsertEntities
      .filter((entity) => entity.type === "text")
      .map((entity) => entity.text);

    expect(firstInsertTexts).toContain("CAD VIEWER");
    expect(firstInsertTexts).toContain("MERKEZ DEĞER");
    expect(firstInsertTexts).toContain("2026");
    expect(firstInsertTexts).toContain("STATIC");
    expect(firstInsertTexts).not.toContain("DEFAULT PROJECT");
    expect(firstInsertTexts).not.toContain("CENTER DEFAULT");
    expect(firstInsertTexts).not.toContain("GIZLI VARSAYILAN");
    expect(firstInsertTexts).not.toContain("GIZLI GERCEK DEGER");
  });

  it("ATTRIB konumunu tekrar INSERT dönüşümüne sokmamalı ve hizalama noktasını kullanmalı", () => {
    const result = service.importDrawing(attributedBlockDxfSource, "antet.dxf");

    const projectAttribute = result.drawing.entities.find(
      (entity) => entity.id === "INSERT-I1[1,1]/ATTRIB-A1",
    );

    const centeredAttribute = result.drawing.entities.find(
      (entity) => entity.id === "INSERT-I1[1,1]/ATTRIB-A2",
    );

    if (!projectAttribute || projectAttribute.type !== "text") {
      throw new Error("PROJECT ATTRIB metni bulunamadı.");
    }

    if (!centeredAttribute || centeredAttribute.type !== "text") {
      throw new Error("CENTERED ATTRIB metni bulunamadı.");
    }

    expect(projectAttribute.position).toEqual({ x: 120, y: 210 });
    expect(projectAttribute.height).toBe(10);

    expect(centeredAttribute.position).toEqual({ x: 150, y: 225 });
    expect(centeredAttribute.position).not.toEqual({ x: 999, y: 999 });
    expect(centeredAttribute.height).toBe(8);
  });

  it("ATTRIB bulunmayan INSERT için görünür ATTDEF varsayılanlarını dönüştürmeli", () => {
    const result = service.importDrawing(attributedBlockDxfSource, "antet.dxf");

    const secondInsertTexts = result.drawing.entities.filter(
      (entity): entity is CadTextEntity =>
        entity.id.startsWith("INSERT-I2[1,1]/") && entity.type === "text",
    );

    expect(secondInsertTexts).toHaveLength(3);

    const projectDefault = secondInsertTexts.find(
      (entity) => entity.text === "DEFAULT PROJECT",
    );

    const constantDefault = secondInsertTexts.find(
      (entity) => entity.text === "STATIC",
    );
    const centeredDefault = secondInsertTexts.find(
      (entity) => entity.text === "CENTER DEFAULT",
    );

    if (!projectDefault || !constantDefault || !centeredDefault) {
      throw new Error("ATTDEF varsayılan metinleri bulunamadı.");
    }

    expect(projectDefault.position).toEqual({ x: 310, y: 105 });
    expect(constantDefault.position).toEqual({ x: 310, y: 115 });
    expect(centeredDefault.position).toEqual({ x: 320, y: 130 });
  });

  it("blok özniteliklerini doğru katmanda, benzersiz kimliklerle ve hatasız saymalı", () => {
    const result = service.importDrawing(attributedBlockDxfSource, "antet.dxf");

    expect(result.summary.entityCount).toBe(2);
    expect(result.summary.entityTypes["INSERT"]).toBe(2);
    expect(result.drawing.entities).toHaveLength(9);
    expect(result.drawing.unsupportedEntityCount).toBe(0);
    expect(
      result.drawing.entities.every((entity) => entity.layerName === "TITLE"),
    ).toBe(true);

    const ids = result.drawing.entities.map((entity) => entity.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(result.drawing.layers).toHaveLength(1);
    expect(result.drawing.layers[0].name).toBe("TITLE");
    expect(result.drawing.layers[0].entityCount).toBe(9);
  });

  it("çok döngülü solid HATCH sınırlarını ve iç boşluğu korumalı", () => {
    const result = service.importDrawing(hatchDxfSource, "hatch.dxf");

    const hatch = result.drawing.entities.find(
      (entity) => entity.id === "HATCH-H1",
    );

    if (!hatch || hatch.type !== "hatch") {
      throw new Error("Solid HATCH nesnesi bulunamadı.");
    }

    expect(hatch.patternName).toBe("SOLID");
    expect(hatch.solidFill).toBe(true);
    expect(hatch.associative).toBe(false);
    expect(hatch.lineStyle).toEqual({
      name: "CONTINUOUS",
      pattern: [],
      scale: 1,
      lineWeight: 0.25,
    });
    expect(hatch.loops).toHaveLength(2);
    expect(hatch.loops[0].external).toBe(true);
    expect(hatch.loops[0].points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
      { x: 0, y: 80 },
    ]);
    expect(hatch.loops[1].external).toBe(false);
    expect(hatch.loops[1].points).toHaveLength(4);
  });

  it("çizgi kenarlı desenli HATCH verisini dönüştürmeli", () => {
    const result = service.importDrawing(hatchDxfSource, "hatch.dxf");

    const hatch = result.drawing.entities.find(
      (entity) => entity.id === "HATCH-H2",
    );

    if (!hatch || hatch.type !== "hatch") {
      throw new Error("Desenli HATCH nesnesi bulunamadı.");
    }

    expect(hatch.patternName).toBe("ANSI31");
    expect(hatch.solidFill).toBe(false);
    expect(hatch.associative).toBe(true);
    expect(hatch.patternAngle).toBe(45);
    expect(hatch.patternScale).toBe(2);
    expect(hatch.loops).toHaveLength(1);
    expect(hatch.loops[0].points).toEqual([
      { x: 200, y: 0 },
      { x: 260, y: 0 },
      { x: 260, y: 40 },
      { x: 200, y: 40 },
    ]);
  });

  it("yay kenarlı HATCH sınırını örnek noktalara dönüştürmeli", () => {
    const result = service.importDrawing(hatchDxfSource, "hatch.dxf");

    const hatch = result.drawing.entities.find(
      (entity) => entity.id === "HATCH-H3",
    );

    if (!hatch || hatch.type !== "hatch") {
      throw new Error("Yay kenarlı HATCH nesnesi bulunamadı.");
    }

    const points = hatch.loops[0].points;

    expect(points.length).toBeGreaterThanOrEqual(48);
    expect(Math.min(...points.map((point) => point.x))).toBeCloseTo(300, 5);
    expect(Math.max(...points.map((point) => point.x))).toBeCloseTo(340, 5);
    expect(Math.min(...points.map((point) => point.y))).toBeCloseTo(20, 5);
    expect(Math.max(...points.map((point) => point.y))).toBeCloseTo(60, 5);
  });

  it("blok içindeki HATCH nesnesine INSERT dönüşümünü uygulamalı", () => {
    const result = service.importDrawing(
      blockHatchDxfSource,
      "block-hatch.dxf",
    );

    const hatch = result.drawing.entities.find(
      (entity) => entity.id === "INSERT-HI1[1,1]/HATCH-HB1",
    );

    if (!hatch || hatch.type !== "hatch") {
      throw new Error("Blok içindeki HATCH nesnesi bulunamadı.");
    }

    expect(hatch.layerName).toBe("HATCHES");
    expect(hatch.loops[0].points).toHaveLength(4);

    const [first, second, third, fourth] = hatch.loops[0].points;

    expect(first.x).toBeCloseTo(100, 6);
    expect(first.y).toBeCloseTo(200, 6);
    expect(second.x).toBeCloseTo(100, 6);
    expect(second.y).toBeCloseTo(240, 6);
    expect(third.x).toBeCloseTo(80, 6);
    expect(third.y).toBeCloseTo(240, 6);
    expect(fourth.x).toBeCloseTo(80, 6);
    expect(fourth.y).toBeCloseTo(200, 6);
  });

  it("HATCH nesnelerini özete, katmana ve çizim sınırlarına dahil etmeli", () => {
    const result = service.importDrawing(hatchDxfSource, "hatch.dxf");

    expect(result.summary.entityCount).toBe(3);
    expect(result.summary.entityTypes["HATCH"]).toBe(3);
    expect(result.drawing.entities).toHaveLength(3);
    expect(result.drawing.unsupportedEntityCount).toBe(0);
    expect(result.drawing.layers).toHaveLength(1);
    expect(result.drawing.layers[0].name).toBe("HATCHES");
    expect(result.drawing.layers[0].entityCount).toBe(3);
    expect(result.drawing.bounds.minX).toBeCloseTo(0, 5);
    expect(result.drawing.bounds.maxX).toBeCloseTo(340, 5);
    expect(result.drawing.bounds.minY).toBeCloseTo(0, 5);
    expect(result.drawing.bounds.maxY).toBeCloseTo(80, 5);
  });

  it("BYLAYER çizgi tipini, katman kalınlığını ve LTSCALE değerini çözmeli", () => {
    const result = service.importDrawing(lineStyleDxfSource, "line-style.dxf");
    const entity = result.drawing.entities.find(
      (item) => item.id === "LINE-LS1",
    );

    if (!entity || entity.type !== "line") {
      throw new Error("BYLAYER test çizgisi bulunamadı.");
    }

    expect(entity.lineStyle.name).toBe("DASHED");
    expect(entity.lineStyle.pattern).toEqual([0.5, -0.25]);
    expect(entity.lineStyle.scale).toBe(3);
    expect(entity.lineStyle.lineWeight).toBe(0.5);
  });

  it("nesne üzerindeki çizgi tipi ve kalınlık katman değerini ezmeli", () => {
    const result = service.importDrawing(lineStyleDxfSource, "line-style.dxf");
    const entity = result.drawing.entities.find(
      (item) => item.id === "LINE-LS2",
    );

    if (!entity || entity.type !== "line") {
      throw new Error("Açık çizgi stili test çizgisi bulunamadı.");
    }

    expect(entity.lineStyle.name).toBe("CONTINUOUS");
    expect(entity.lineStyle.pattern).toEqual([]);
    expect(entity.lineStyle.scale).toBe(1);
    expect(entity.lineStyle.lineWeight).toBe(1);
  });

  it("LTYPE tablosunda bulunmayan standart çizgi tipi için güvenli desen kullanmalı", () => {
    const result = service.importDrawing(lineStyleDxfSource, "line-style.dxf");
    const entity = result.drawing.entities.find(
      (item) => item.id === "LINE-LS3",
    );

    if (!entity || entity.type !== "line") {
      throw new Error("Yedek HIDDEN test çizgisi bulunamadı.");
    }

    expect(entity.lineStyle.name).toBe("HIDDEN");
    expect(entity.lineStyle.pattern).toEqual([0.25, -0.125]);
    expect(entity.lineStyle.scale).toBe(2);
    expect(entity.lineStyle.lineWeight).toBe(0.5);
  });

  it("BYBLOCK çizgi tipi ve kalınlığını INSERT nesnesinden devralmalı", () => {
    const result = service.importDrawing(lineStyleDxfSource, "line-style.dxf");
    const entity = result.drawing.entities.find(
      (item) => item.id === "INSERT-BI1[1,1]/LINE-SBL1",
    );

    if (!entity || entity.type !== "line") {
      throw new Error("BYBLOCK test çizgisi bulunamadı.");
    }

    expect(entity.layerName).toBe("BLOCK_LAYER");
    expect(entity.lineStyle.name).toBe("CENTER");
    expect(entity.lineStyle.pattern).toEqual([1, -0.2, 0.2, -0.2]);
    expect(entity.lineStyle.lineWeight).toBe(0.9);
  });

  it("çizgi stili bulunmayan eski DXF nesnelerine güvenli varsayılan vermeli", () => {
    const result = service.importDrawing(
      validDxfSource,
      "varsayilan-style.dxf",
    );
    const entity = result.drawing.entities[0];

    expect(entity.lineStyle).toEqual({
      name: "CONTINUOUS",
      pattern: [],
      scale: 1,
      lineWeight: 0.25,
    });
  });

  it("LWPOLYLINE bulge parçasını düz çizgi yerine örneklenmiş yay olarak dönüştürmeli", () => {
    const result = service.importDrawing(bulgedPolylineDxfSource, "bulge.dxf");
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-B1",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Pozitif bulge içeren LWPOLYLINE bulunamadı.");
    }

    expect(entity.points.length).toBeGreaterThan(10);
    expect(entity.points[0]).toEqual({ x: 0, y: 0 });
    expect(entity.points[entity.points.length - 1]).toEqual({ x: 100, y: 0 });

    const maximumArcDistance = Math.max(
      ...entity.points.map((point) => Math.abs(point.y)),
    );

    expect(maximumArcDistance).toBeCloseTo(50, 5);
  });

  it("pozitif ve negatif bulge değerlerini zıt yönlü yaylara dönüştürmeli", () => {
    const result = service.importDrawing(
      bulgedPolylineDxfSource,
      "bulge-direction.dxf",
    );
    const positive = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-B1",
    );
    const negative = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-B2",
    );

    if (
      !positive ||
      positive.type !== "polyline" ||
      !negative ||
      negative.type !== "polyline"
    ) {
      throw new Error("Bulge yön testi için gerekli polylineler bulunamadı.");
    }

    const positiveMiddle =
      positive.points[Math.floor(positive.points.length / 2)];
    const negativeMiddle =
      negative.points[Math.floor(negative.points.length / 2)];

    expect(Math.abs(positiveMiddle.y)).toBeCloseTo(50, 5);
    expect(Math.abs(negativeMiddle.y - 120)).toBeCloseTo(50, 5);
    expect(positiveMiddle.y * (negativeMiddle.y - 120)).toBeLessThan(0);
  });

  it("kapalı LWPOLYLINE son köşesindeki bulge parçasını da örneklemeli", () => {
    const result = service.importDrawing(
      bulgedPolylineDxfSource,
      "closed-bulge.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-B3",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Kapalı bulge polyline bulunamadı.");
    }

    expect(entity.closed).toBe(true);
    expect(entity.points.length).toBeGreaterThan(3);
    expect(entity.points[0]).not.toEqual(
      entity.points[entity.points.length - 1],
    );
  });

  it("klasik POLYLINE VERTEX bulge değerini de yay olarak dönüştürmeli", () => {
    const result = service.importDrawing(
      bulgedPolylineDxfSource,
      "classic-bulge.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "POLYLINE-B4",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Bulge içeren klasik POLYLINE bulunamadı.");
    }

    expect(entity.points.length).toBeGreaterThan(10);
    expect(
      Math.max(...entity.points.map((point) => Math.abs(point.y - 300))),
    ).toBeCloseTo(50, 5);
  });

  it("varsayılan +Z normalinde LWPOLYLINE koordinatlarını değiştirmemeli", () => {
    const result = service.importDrawing(
      ocsPolylineDxfSource,
      "ocs-default.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-D1",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Varsayılan OCS LWPOLYLINE bulunamadı.");
    }

    expect(entity.points).toEqual([
      { x: 10, y: 20 },
      { x: 110, y: 20 },
    ]);
  });

  it("-Z extrusion normalinde LWPOLYLINE X eksenini WCS üzerinde ters çevirmeli", () => {
    const result = service.importDrawing(
      ocsPolylineDxfSource,
      "ocs-negative-z.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-D2",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("-Z OCS LWPOLYLINE bulunamadı.");
    }

    expect(entity.points[0].x).toBeCloseTo(-10, 8);
    expect(entity.points[0].y).toBeCloseTo(120, 8);
    expect(entity.points[1].x).toBeCloseTo(-110, 8);
    expect(entity.points[1].y).toBeCloseTo(120, 8);
  });

  it("LWPOLYLINE elevation değerini eğik OCS normalinde WCS konumuna katmalı", () => {
    const result = service.importDrawing(
      ocsPolylineDxfSource,
      "ocs-elevation.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-D3",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Elevation kullanan OCS LWPOLYLINE bulunamadı.");
    }

    expect(entity.points[0].x).toBeCloseTo(-10, 8);
    expect(entity.points[0].y).toBeCloseTo(30, 8);
    expect(entity.points[1].x).toBeCloseTo(-110, 8);
    expect(entity.points[1].y).toBeCloseTo(30, 8);
  });

  it("klasik 2B POLYLINE extrusion normalini OCS dönüşümüne uygulamalı", () => {
    const result = service.importDrawing(
      ocsPolylineDxfSource,
      "ocs-polyline-2d.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "POLYLINE-D4",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Klasik 2B OCS POLYLINE bulunamadı.");
    }

    expect(entity.points[0].x).toBeCloseTo(-10, 8);
    expect(entity.points[0].y).toBeCloseTo(300, 8);
    expect(entity.points[1].x).toBeCloseTo(-110, 8);
    expect(entity.points[1].y).toBeCloseTo(300, 8);
  });

  it("3B POLYLINE WCS koordinatlarına OCS dönüşümünü ikinci kez uygulamamalı", () => {
    const result = service.importDrawing(
      ocsPolylineDxfSource,
      "ocs-polyline-3d.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "POLYLINE-D5",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("3B WCS POLYLINE bulunamadı.");
    }

    expect(entity.points).toEqual([
      { x: 10, y: 400 },
      { x: 110, y: 400 },
    ]);
  });

  it("LWPOLYLINE başlangıç ve bitiş genişliklerinden trapez gövde üretmeli", () => {
    const result = service.importDrawing(
      polylineWidthDxfSource,
      "variable-width.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-D10",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Değişken genişlikli LWPOLYLINE bulunamadı.");
    }

    expect(entity.widthSegments).toHaveLength(1);
    expect(entity.widthSegments?.[0]).toMatchObject({
      startWidth: 10,
      endWidth: 30,
    });
    expect(entity.widthPolygons).toEqual([
      [
        { x: 0, y: 5 },
        { x: 100, y: 15 },
        { x: 100, y: -15 },
        { x: 0, y: -5 },
      ],
    ]);
  });

  it("LWPOLYLINE grup 43 sabit genişliğini bütün segmente uygulamalı", () => {
    const result = service.importDrawing(
      polylineWidthDxfSource,
      "constant-width.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-D11",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Sabit genişlikli LWPOLYLINE bulunamadı.");
    }

    expect(entity.widthSegments).toHaveLength(1);
    expect(entity.widthSegments?.[0].startWidth).toBe(20);
    expect(entity.widthSegments?.[0].endWidth).toBe(20);
  });

  it("değişken genişlik kodları varsa LWPOLYLINE sabit genişliğini kullanmamalı", () => {
    const result = service.importDrawing(
      polylineWidthDxfSource,
      "width-precedence.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-D12",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Genişlik önceliği test LWPOLYLINE nesnesi bulunamadı.");
    }

    expect(entity.widthSegments?.[0].startWidth).toBe(5);
    expect(entity.widthSegments?.[0].endWidth).toBe(15);
  });

  it("bulge yayı boyunca başlangıç ve bitiş genişliğini enterpole etmeli", () => {
    const result = service.importDrawing(
      polylineWidthDxfSource,
      "wide-bulge.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "LWPOLYLINE-D13",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Genişlikli bulge LWPOLYLINE bulunamadı.");
    }

    const segments = entity.widthSegments ?? [];

    expect(segments.length).toBeGreaterThan(10);
    expect(segments[0].startWidth).toBeCloseTo(10, 8);
    expect(segments[segments.length - 1].endWidth).toBeCloseTo(30, 8);
    expect(entity.widthPolygons?.length ?? 0).toBeGreaterThan(segments.length);

    for (let index = 1; index < segments.length; index += 1) {
      expect(segments[index].startWidth).toBeGreaterThanOrEqual(
        segments[index - 1].startWidth,
      );
    }
  });

  it("klasik POLYLINE başlığındaki varsayılan genişlikleri ham DXF verisinden okumalı", () => {
    const result = service.importDrawing(
      polylineWidthDxfSource,
      "classic-default-width.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "POLYLINE-D14",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("Varsayılan genişlikli klasik POLYLINE bulunamadı.");
    }

    expect(entity.widthSegments?.[0].startWidth).toBe(12);
    expect(entity.widthSegments?.[0].endWidth).toBe(24);
  });

  it("klasik VERTEX genişliklerini POLYLINE başlık varsayılanının önüne almalı", () => {
    const result = service.importDrawing(
      polylineWidthDxfSource,
      "classic-vertex-width.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "POLYLINE-D15",
    );

    if (!entity || entity.type !== "polyline") {
      throw new Error("VERTEX genişlikli klasik POLYLINE bulunamadı.");
    }

    expect(entity.widthSegments?.[0].startWidth).toBe(8);
    expect(entity.widthSegments?.[0].endWidth).toBe(18);
  });

  it("polyline genişlik yüzlerini çizim sınırlarına dahil etmeli", () => {
    const result = service.importDrawing(
      polylineWidthDxfSource,
      "width-bounds.dxf",
    );

    expect(result.drawing.bounds.minY).toBeCloseTo(-15, 8);
    expect(result.drawing.bounds.maxY).toBeCloseTo(509, 8);
  });

  it("TEXT hizalama noktası, stil ve karakter dönüşümlerini korumalı", () => {
    const result = service.importDrawing(textMTextDxfSource, "text-mtext.dxf");
    const entity = result.drawing.entities.find(
      (item) => item.id === "TEXT-T1",
    );

    if (!entity || entity.type !== "text") {
      throw new Error("Merkez hizalı TEXT nesnesi bulunamadı.");
    }

    expect(entity.sourceType).toBe("TEXT");
    expect(entity.position).toEqual({ x: 200, y: 100 });
    expect(entity.horizontalAlignment).toBe("center");
    expect(entity.verticalAlignment).toBe("middle");
    expect(entity.rotation).toBeCloseTo(15, 8);
    expect(entity.widthFactor).toBeCloseTo(1.25, 8);
    expect(entity.obliqueAngle).toBeCloseTo(12, 8);
    expect(entity.styleName).toBe("NOTES");
    expect(entity.mirroredX).toBe(true);
    expect(entity.mirroredY).toBe(false);
  });

  it("FIT TEXT genişliğini iki nokta arasına uydururken yüksekliği sabit tutmalı", () => {
    const result = service.importDrawing(textMTextDxfSource, "text-fit.dxf");
    const entity = result.drawing.entities.find(
      (item) => item.id === "TEXT-T2",
    );

    if (!entity || entity.type !== "text") {
      throw new Error("FIT TEXT nesnesi bulunamadı.");
    }

    expect(entity.position).toEqual({ x: 120, y: 160 });
    expect(entity.horizontalAlignment).toBe("center");
    expect(entity.height).toBeCloseTo(10, 8);
    expect(entity.widthFactor).toBeCloseTo(200 / 18, 8);
    expect(entity.rotation).toBeCloseTo(0, 8);
  });

  it("ALIGNED TEXT yüksekliğini ve dönüşünü hizalama noktalarından hesaplamalı", () => {
    const result = service.importDrawing(
      textMTextDxfSource,
      "text-aligned.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "TEXT-T3",
    );

    if (!entity || entity.type !== "text") {
      throw new Error("ALIGNED TEXT nesnesi bulunamadı.");
    }

    const targetLength = Math.hypot(200, 100);

    expect(entity.position).toEqual({ x: 120, y: 250 });
    expect(entity.height).toBeCloseTo(10 * (targetLength / 42), 8);
    expect(entity.rotation).toBeCloseTo(26.5650511771, 8);
    expect(entity.horizontalAlignment).toBe("center");
  });

  it("MTEXT biçim kodlarını okunabilir metne dönüştürüp referans genişliğine göre sarmalı", () => {
    const result = service.importDrawing(
      textMTextDxfSource,
      "mtext-format.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "MTEXT-M1",
    );

    if (!entity || entity.type !== "text") {
      throw new Error("Biçimlendirilmiş MTEXT nesnesi bulunamadı.");
    }

    expect(entity.sourceType).toBe("MTEXT");
    expect(entity.text).toBe("PROJE\nDETAY 1/2 Ø ° UZUN SATIR TESTI");
    expect(entity.lines).toEqual([
      "PROJE",
      "DETAY 1/2 Ø °",
      "UZUN SATIR TESTI",
    ]);
    expect(entity.referenceWidth).toBe(120);
    expect(entity.lineSpacingFactor).toBeCloseTo(1.5, 8);
    expect(entity.styleName).toBe("NOTES");
  });

  it("MTEXT ek noktası, yön vektörü ve arka plan dolgusunu uygulamalı", () => {
    const result = service.importDrawing(
      textMTextDxfSource,
      "mtext-layout.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "MTEXT-M1",
    );

    if (!entity || entity.type !== "text") {
      throw new Error("Yerleşim testi MTEXT nesnesi bulunamadı.");
    }

    expect(entity.horizontalAlignment).toBe("center");
    expect(entity.verticalAlignment).toBe("middle");
    expect(entity.rotation).toBeCloseTo(90, 8);
    expect(entity.drawingDirection).toBe("left-to-right");
    expect(entity.backgroundFill).toEqual({
      enabled: true,
      useDrawingBackground: false,
      color: "#222222",
      scale: 1.4,
    });
  });

  it("MTEXT içinde en son yazılan dönüşü ve sağ-alt ek noktasını kullanmalı", () => {
    const result = service.importDrawing(
      textMTextDxfSource,
      "mtext-rotation.dxf",
    );
    const entity = result.drawing.entities.find(
      (item) => item.id === "MTEXT-M2",
    );

    if (!entity || entity.type !== "text") {
      throw new Error("Döndürülmüş MTEXT nesnesi bulunamadı.");
    }

    expect(entity.horizontalAlignment).toBe("right");
    expect(entity.verticalAlignment).toBe("bottom");
    expect(entity.rotation).toBeCloseTo(45, 8);
    expect(entity.drawingDirection).toBe("top-to-bottom");
    expect(entity.backgroundFill).toEqual({
      enabled: true,
      useDrawingBackground: true,
      color: null,
      scale: 1.25,
    });
  });

  it("TEXT ve MTEXT nesnelerini desteklenen sayıp metin kutularını sınırlara katmalı", () => {
    const result = service.importDrawing(textMTextDxfSource, "text-bounds.dxf");

    expect(result.summary.entityTypes["TEXT"]).toBe(3);
    expect(result.summary.entityTypes["MTEXT"]).toBe(2);
    expect(result.drawing.entities).toHaveLength(5);
    expect(result.drawing.unsupportedEntityCount).toBe(0);
    expect(result.drawing.bounds.width).toBeGreaterThan(500);
    expect(result.drawing.bounds.height).toBeGreaterThan(290);
  });

  it("geçersiz DXF içeriğinde hata vermeli", () => {
    expect(() =>
      service.importDrawing("geçersiz DXF içeriği", "bozuk.dxf"),
    ).toThrow();
  });
});
