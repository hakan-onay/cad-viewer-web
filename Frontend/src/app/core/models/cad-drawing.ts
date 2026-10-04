export interface CadPoint {
  x: number;
  y: number;
}

export interface CadBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface CadDrawingUnit {
  code: number;
  name: string;
  symbol: string;
  millimetersPerUnit: number | null;
}

export interface CadDrawingLayer {
  name: string;
  color: string;
  visible: boolean;
  entityCount: number;
}

/** Worker içinde hazırlanıp ana iş parçacığına kompakt olarak aktarılan çizgi grubu. */
export interface CadPreparedStrokeBatch {
  id: string;
  layerName: string;
  color: string;
  strokeWidth: number;
  dashArray: string | null;
  path: string;
  entityCount: number;
  /** Görünmeyen büyük path gruplarının viewport dışında bırakılması için yerel sınır. */
  bounds?: CadBounds;
}

/** Geniş polyline ve hatch yüzlerini tek SVG path altında birleştirir. */
export interface CadPreparedFillBatch {
  id: string;
  layerName: string;
  color: string;
  path: string;
  entityCount: number;
  fillRule: "nonzero" | "evenodd";
  bounds?: CadBounds;
  pattern?: {
    name: string;
    angle: number;
    scale: number;
  };
}

/** Büyük DWG'lerde yüz binlerce DOM öğesi yerine kullanılan seri hale getirilebilir sahne. */
export interface CadPreparedRenderScene {
  strokeBatches: CadPreparedStrokeBatch[];
  fillBatches: CadPreparedFillBatch[];
  /** Çizgilerin üstünde, açıklama metinlerinin altında çizilen WIPEOUT maskeleri. */
  maskBatches?: CadPreparedFillBatch[];
  detailEntities: CadDrawingEntity[];
  batchedEntityCount: number;
  sourceEntityCount: number;
}

export interface CadEntityLineStyle {
  /** DXF LTYPE tablosundaki etkin çizgi tipi adı. */
  name: string;

  /** Pozitif değer çizgi, negatif değer boşluk, sıfır değer nokta oluşturur. */
  pattern: number[];

  /** Nesne ölçeği ile çizimin $LTSCALE değerinin birleşimi. */
  scale: number;

  /** Çözülmüş çizgi kalınlığı, milimetre cinsinden. */
  lineWeight: number;
}

export type CadDrawingEntityType =
  | "line"
  | "polyline"
  | "circle"
  | "arc"
  | "text"
  | "point"
  | "ellipse"
  | "spline"
  | "hatch";

export interface CadBaseDrawingEntity {
  id: string;
  type: CadDrawingEntityType;
  layerName: string;
  color: string;
  lineStyle: CadEntityLineStyle;
}

export interface CadLineEntity extends CadBaseDrawingEntity {
  type: "line";
  start: CadPoint;
  end: CadPoint;
}

export interface CadPolylineWidthSegment {
  /** Örneklenmiş merkez çizgisindeki segment başlangıcı. */
  start: CadPoint;

  /** Örneklenmiş merkez çizgisindeki segment bitişi. */
  end: CadPoint;

  /** Segment başlangıcındaki tam polyline genişliği. */
  startWidth: number;

  /** Segment bitişindeki tam polyline genişliği. */
  endWidth: number;
}

export interface CadPolylineEntity extends CadBaseDrawingEntity {
  type: "polyline";
  points: CadPoint[];
  closed: boolean;

  /** Bulge örneklemesiyle hizalı, genişlik bilgisi taşıyan segmentler. */
  widthSegments?: CadPolylineWidthSegment[];

  /** Değişken genişliğin SVG'de doldurulması için üretilmiş yüzler. */
  widthPolygons?: CadPoint[][];
}

export interface CadCircleEntity extends CadBaseDrawingEntity {
  type: "circle";
  center: CadPoint;
  radius: number;
}

export interface CadArcEntity extends CadBaseDrawingEntity {
  type: "arc";
  center: CadPoint;
  radius: number;
  startAngle: number;
  endAngle: number;
}

export type CadTextSourceType = "TEXT" | "MTEXT" | "ATTRIB" | "ATTDEF";

export type CadTextHorizontalAlignment = "left" | "center" | "right";

export type CadTextVerticalAlignment = "baseline" | "bottom" | "middle" | "top";

export type CadTextDrawingDirection =
  "left-to-right" | "top-to-bottom" | "by-style";

export interface CadTextBackgroundFill {
  enabled: boolean;
  useDrawingBackground: boolean;
  color: string | null;
  scale: number;
}

export interface CadTextEntity extends CadBaseDrawingEntity {
  type: "text";
  position: CadPoint;
  text: string;
  height: number;
  rotation: number;

  /** Kaynak DXF nesne türü. Eski çizim modelleriyle uyumluluk için opsiyoneldir. */
  sourceType?: CadTextSourceType;

  /** MTEXT paragraf ve yaklaşık kelime kaydırma işleminden sonraki satırlar. */
  lines?: string[];

  horizontalAlignment?: CadTextHorizontalAlignment;
  verticalAlignment?: CadTextVerticalAlignment;
  drawingDirection?: CadTextDrawingDirection;

  /** TEXT grup 41 veya hizalanmış/fit metinden çözülen yatay ölçek. */
  widthFactor?: number;

  /** TEXT grup 51 eğiklik açısı, derece cinsinden. */
  obliqueAngle?: number;

  styleName?: string;

  /** DWG/DXF STYLE kaydından çözülen tarayıcı font ailesi ve kaynak font dosyası. */
  fontFamily?: string;
  fontFileName?: string | null;
  fontWeight?: 400 | 700;
  fontStyle?: "normal" | "italic";

  referenceWidth?: number | null;
  lineSpacingFactor?: number;

  /** LibreDWG tarafından bildirilen gerçek MTEXT sınırları varsa korunur. */
  actualWidth?: number | null;
  actualHeight?: number | null;

  mirroredX?: boolean;
  mirroredY?: boolean;
  backgroundFill?: CadTextBackgroundFill;
}

export interface CadPointDrawingEntity extends CadBaseDrawingEntity {
  type: "point";
  position: CadPoint;
}

export interface CadEllipseEntity extends CadBaseDrawingEntity {
  type: "ellipse";
  center: CadPoint;
  majorAxisVector: CadPoint;
  axisRatio: number;
  startParameter: number;
  endParameter: number;
  points: CadPoint[];
  closed: boolean;
}

export interface CadSplineEntity extends CadBaseDrawingEntity {
  type: "spline";
  degree: number;
  controlPoints: CadPoint[];
  knots: number[];
  weights: number[];
  points: CadPoint[];
  closed: boolean;
}

export interface CadHatchLoop {
  points: CadPoint[];
  external: boolean;
  outermost: boolean;
}

export interface CadHatchEntity extends CadBaseDrawingEntity {
  type: "hatch";
  patternName: string;
  solidFill: boolean;
  associative: boolean;
  style: 0 | 1 | 2;
  patternAngle: number;
  patternScale: number;
  loops: CadHatchLoop[];
  /** AutoCAD WIPEOUT nesnesinden üretilen arka plan maskesi. */
  isWipeout?: boolean;
}

export type CadDrawingEntity =
  | CadLineEntity
  | CadPolylineEntity
  | CadCircleEntity
  | CadArcEntity
  | CadTextEntity
  | CadPointDrawingEntity
  | CadEllipseEntity
  | CadSplineEntity
  | CadHatchEntity;

export interface CadDrawing {
  fileName: string;
  entities: CadDrawingEntity[];
  layers: CadDrawingLayer[];
  bounds: CadBounds;
  unsupportedEntityCount: number;
  unit?: CadDrawingUnit;

  /** Hassasiyet için çıkarılan gerçek dünya koordinat başlangıcı. */
  coordinateOffset?: CadPoint;

  /** entities dizisi kompaktlaştırıldığında çizimin gerçek toplam nesne sayısı. */
  totalEntityCount?: number;

  /** DWG Worker'ında hazırlanmış, structured-clone için kompakt render sahnesi. */
  preparedRenderScene?: CadPreparedRenderScene;
}
