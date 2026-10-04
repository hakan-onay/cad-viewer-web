import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from "@angular/core";

import { CadStateService } from "../../core/services/cad-state";

@Component({
  selector: "app-layer-panel",
  imports: [],
  templateUrl: "./layer-panel.html",
  styleUrl: "./layer-panel.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    "[class.is-collapsed]": "cadState.layersCollapsed()",
    "[attr.aria-hidden]": "cadState.layersCollapsed()",
  },
})
export class LayerPanel {
  readonly cadState = inject(CadStateService);

  readonly searchTerm = signal("");

  readonly hasSearchTerm = computed(
    () => this.searchTerm().trim().length > 0,
  );

  readonly filteredLayers = computed(() => {
    const searchValue = this.searchTerm()
      .trim()
      .toLocaleLowerCase("tr-TR");

    const layers = this.cadState.layers();

    if (!searchValue) {
      return layers;
    }

    return layers.filter((layer) =>
      layer.name
        .toLocaleLowerCase("tr-TR")
        .includes(searchValue),
    );
  });

  onSearchInput(event: Event): void {
    this.searchTerm.set(
      (event.target as HTMLInputElement).value,
    );
  }

  clearSearch(): void {
    this.searchTerm.set("");
  }

  toggleLayerVisibility(layerId: string): void {
    this.cadState.toggleLayer(layerId);
  }

  togglePanel(): void {
    if (globalThis.matchMedia?.("(max-width: 900px)").matches) {
      this.cadState.setLayersCollapsed(true);
      this.cadState.setMobileSidePanel(null);
      return;
    }

    this.cadState.setLayersCollapsed(
      !this.cadState.layersCollapsed(),
    );
  }
}
