import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from "@angular/core";

import { CadFileService } from "../../core/services/cad-file";
import { CadStateService } from "../../core/services/cad-state";

@Component({
  selector: "app-properties-panel",
  imports: [],
  templateUrl: "./properties-panel.html",
  styleUrl: "./properties-panel.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    "[class.is-open]": "isOpen()",
    "[attr.aria-hidden]": "!isOpen()",
  },
})
export class PropertiesPanel {
  readonly cadState = inject(CadStateService);
  readonly cadFile = inject(CadFileService);

  /**
   * Tek seçili nesne varsa panel açıktır.
   * Tamamen local state; API / DB çağrısı yoktur.
   */
  readonly isOpen = computed(
    () => this.cadState.selectedEntity() !== null,
  );

  clearSelection(): void {
    this.cadState.clearSelectedEntity();
    this.cadState.setMobileSidePanel(null);
  }

  closeMobilePanel(): void {
    this.clearSelection();
  }
}
