import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from "@angular/core";

import { CadFileService } from "../../core/services/cad-file";
import { CadStateService } from "../../core/services/cad-state";
import { ProjectSessionService } from "../../core/services/project-session";
import { MaterialEstimateService } from "../../core/services/material-estimate";

import { CadViewport } from "../cad-viewport/cad-viewport";
import { LayerPanel } from "../layer-panel/layer-panel";
import { PropertiesPanel } from "../properties-panel/properties-panel";
import { ProjectLibrary } from "../project-library/project-library";
import { ShareDialog } from "../share-dialog/share-dialog";

import { Statusbar } from "../../layout/statusbar/statusbar";
import { Topbar } from "../../layout/topbar/topbar";

@Component({
  selector: "app-cad-workspace",
  imports: [
    Topbar,
    Statusbar,
    LayerPanel,
    CadViewport,
    PropertiesPanel,
    ProjectLibrary,
    ShareDialog,
  ],
  templateUrl: "../../app.html",
  styleUrl: "../../app.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CadWorkspace {
  readonly cadFile = inject(CadFileService);
  readonly cadState = inject(CadStateService);
  readonly session = inject(ProjectSessionService);
  readonly materialEstimate = inject(MaterialEstimateService);

  readonly isFileDragging = signal(false);

  constructor() {
    void this.initializeWorkspace();
  }

  onDragEnter(event: DragEvent): void {
    if (!this.containsFiles(event)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    this.isFileDragging.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (!this.containsFiles(event)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    this.isFileDragging.set(true);

    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();

    const container =
      event.currentTarget as HTMLElement | null;

    const nextTarget =
      event.relatedTarget as Node | null;

    if (
      container &&
      nextTarget &&
      container.contains(nextTarget)
    ) {
      return;
    }

    this.isFileDragging.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();

    this.isFileDragging.set(false);

    const file =
      event.dataTransfer?.files.item(0);

    if (file) {
      void this.session.openLocalFile(file);
    }
  }

  onDragEnd(): void {
    this.isFileDragging.set(false);
  }

  private containsFiles(
    event: DragEvent,
  ): boolean {
    return Array.from(
      event.dataTransfer?.types ?? [],
    ).includes("Files");
  }

  private async initializeWorkspace(): Promise<void> {
    /*
     * Viewer her açıldığında Malzeme Listesi kapalı başlasın.
     *
     * MaterialEstimateService uygulama genelinde kullanıldığı için
     * başka bir ekranda açık kalan panel durumu viewer'a taşınmasın.
     */
    this.materialEstimate.closePanel();

    /*
     * Önceki ekrandan aşırı büyük bir drawer genişliği kaldıysa
     * CAD alanını ezmesini engelle.
     */
    if (
      typeof window !== "undefined" &&
      this.materialEstimate.panelWidth() > 720
    ) {
      this.materialEstimate.setPanelWidth(
        620,
        window.innerWidth,
      );
    }

    /*
     * Son projeyi geri yüklemeyi dene.
     * Proje yoksa viewer'da kal; dashboard'a geri gönderme.
     */
    await this.session.initializeLastProject();
  }
}