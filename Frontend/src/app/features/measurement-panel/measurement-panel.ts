import {
  ChangeDetectionStrategy,
  Component,
  inject,
  output,
} from "@angular/core";

import {
  MeasurementHistoryService,
  type MeasurementKind,
  type SavedMeasurement,
} from "../../core/services/measurement-history";

@Component({
  selector: "app-measurement-panel",
  imports: [],
  templateUrl: "./measurement-panel.html",
  styleUrl: "./measurement-panel.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MeasurementPanel {
  readonly history = inject(MeasurementHistoryService);
  readonly clearAll = output<void>();

  updateDraftName(event: Event): void {
    this.history.setDraftName((event.target as HTMLInputElement).value);
  }

  renameMeasurement(id: string, event: Event): void {
    this.history.renameMeasurement(
      id,
      (event.target as HTMLInputElement).value,
    );
  }

  kindLabel(kind: MeasurementKind): string {
    switch (kind) {
      case "distance":
        return "Mesafe";
      case "area":
        return "Alan";
      case "angle":
        return "Açı";
    }
  }

  trackMeasurement(_index: number, measurement: SavedMeasurement): string {
    return measurement.id;
  }
}
