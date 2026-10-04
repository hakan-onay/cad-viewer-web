import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from "@angular/core";

import { CadFileService } from "../../core/services/cad-file";
import { CadStateService } from "../../core/services/cad-state";

@Component({
  selector: "app-statusbar",
  imports: [],
  templateUrl: "./statusbar.html",
  styleUrl: "./statusbar.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Statusbar {
  readonly cadState = inject(CadStateService);
  readonly cadFile = inject(CadFileService);

  readonly activeToolLabel = computed(() => {
    switch (this.cadState.activeTool()) {
      case "pan":
        return "Kaydır";

      case "measure":
        return "Ölç";

      case "area":
        return "Alan";

      case "angle":
        return "Açı";

      default:
        return "Seç";
    }
  });

  readonly coordinateUnit = computed(
    () => this.cadFile.drawing()?.unit?.symbol ?? "mm",
  );

  readonly unitName = computed(
    () => this.cadFile.drawing()?.unit?.name ?? "Milimetre",
  );
}
