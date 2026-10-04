import { computed, Injectable, signal } from "@angular/core";

import type { CadPoint } from "../models/cad-drawing";

export type MeasurementKind = "distance" | "area" | "angle";

export interface SavedMeasurement {
  id: string;
  kind: MeasurementKind;
  /** v5 ölçüm paneliyle geriye dönük alan adı. */
  type: MeasurementKind;
  name: string;
  value: string;
  /** v5 ölçüm testleri ve dış tüketicileri için değer takma adı. */
  label: string;
  secondaryValue: string | null;
  secondaryLabel: string | null;
  points: readonly CadPoint[];
  createdAt: number;
}

const MEASUREMENT_PREFIX: Record<MeasurementKind, string> = {
  distance: "Mesafe",
  area: "Alan",
  angle: "Açı",
};

@Injectable({ providedIn: "root" })
export class MeasurementHistoryService {
  private nextId = 1;

  /** Sayfa ilk açıldığında yalnız kompakt başlık görünür. */
  readonly isPanelOpen = signal(false);
  readonly draftName = signal("");
  readonly measurements = signal<SavedMeasurement[]>([]);
  readonly measurementCount = computed(() => this.measurements().length);

  togglePanel(): void {
    this.isPanelOpen.update((open) => !open);
  }

  openPanel(): void {
    this.isPanelOpen.set(true);
  }

  closePanel(): void {
    this.isPanelOpen.set(false);
  }

  setDraftName(value: string): void {
    this.draftName.set(value.slice(0, 80));
  }

  suggestedName(kind: MeasurementKind): string {
    const nextNumber =
      this.measurements().filter((measurement) => measurement.kind === kind)
        .length + 1;
    return `${MEASUREMENT_PREFIX[kind]} ${nextNumber}`;
  }

  addDistance(
    value: string,
    points: readonly CadPoint[] = [],
  ): SavedMeasurement {
    return this.addMeasurement("distance", value, null, points);
  }

  addArea(
    area: string,
    perimeter: string,
    points: readonly CadPoint[] = [],
  ): SavedMeasurement {
    return this.addMeasurement("area", area, perimeter, points);
  }

  addAngle(value: string, points: readonly CadPoint[] = []): SavedMeasurement {
    return this.addMeasurement("angle", value, null, points);
  }

  renameMeasurement(id: string, name: string): void {
    const normalizedName = name.trim().slice(0, 80);
    if (!normalizedName) return;

    this.measurements.update((measurements) =>
      measurements.map((measurement) =>
        measurement.id === id
          ? { ...measurement, name: normalizedName }
          : measurement,
      ),
    );
  }

  removeMeasurement(id: string): void {
    this.measurements.update((measurements) =>
      measurements.filter((measurement) => measurement.id !== id),
    );
  }

  clearMeasurements(): void {
    this.measurements.set([]);
    this.draftName.set("");
  }

  hydrateMeasurements(measurements: readonly SavedMeasurementInput[]): void {
    this.measurements.set(
      measurements.map((measurement) => ({
        ...measurement,
        type: measurement.kind,
        label: measurement.value,
        secondaryLabel: measurement.secondaryValue,
        points: measurement.points.map((point) => ({ ...point })),
      })),
    );
    const highestId = measurements.reduce((highest, measurement) => {
      const match = /^measurement-(\d+)$/.exec(measurement.id);
      return Math.max(highest, match ? Number(match[1]) : 0);
    }, 0);
    this.nextId = highestId + 1;
    this.draftName.set("");
  }

  private addMeasurement(
    kind: MeasurementKind,
    value: string,
    secondaryValue: string | null,
    points: readonly CadPoint[],
  ): SavedMeasurement {
    const explicitName = this.draftName().trim();
    const measurement: SavedMeasurement = {
      id: `measurement-${this.nextId++}`,
      kind,
      type: kind,
      name: explicitName || this.suggestedName(kind),
      value,
      label: value,
      secondaryValue,
      secondaryLabel: secondaryValue,
      points: points.map((point) => ({ x: point.x, y: point.y })),
      createdAt: Date.now(),
    };

    this.measurements.update((measurements) => [...measurements, measurement]);
    this.draftName.set("");

    return measurement;
  }
}

export type SavedMeasurementInput = Omit<
  SavedMeasurement,
  "type" | "label" | "secondaryLabel"
>;
