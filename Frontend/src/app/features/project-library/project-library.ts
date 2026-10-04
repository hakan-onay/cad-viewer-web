import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  HostListener,
  inject,
  signal,
  untracked,
} from "@angular/core";

import type { ProjectSummary } from "../../core/models/project-state";
import { ProjectSessionService } from "../../core/services/project-session";

@Component({
  selector: "app-project-library",
  imports: [],
  templateUrl: "./project-library.html",
  styleUrl: "./project-library.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectLibrary {
  readonly session = inject(ProjectSessionService);

  readonly pendingDeleteId = signal<string | null>(null);

  /**
   * Panel her açıldığında yalnızca 1 kez otomatik yenileme
   * yapılmasını takip eder.
   */
  private libraryWasOpen = false;

  /**
   * Aynı DWG / DXF dosyasına ait birden fazla kayıt varsa
   * Proje Merkezi'nde yalnızca tek proje gösterilir.
   */
  readonly projects = computed<ProjectSummary[]>(() => {
    const source = this.session.recentProjects();

    const uniqueProjects = new Map<string, ProjectSummary>();

    for (const project of source) {
      const key = this.getProjectKey(project);

      const existing = uniqueProjects.get(key);

      if (!existing) {
        uniqueProjects.set(key, project);
        continue;
      }

      const existingDate = this.getDateValue(existing.lastOpenedAt);
      const projectDate = this.getDateValue(project.lastOpenedAt);

      /**
       * Aynı proje için en son açılan/kullanılan kayıt tutulur.
       */
      if (projectDate > existingDate) {
        uniqueProjects.set(key, project);
      }
    }

    /**
     * En son kullanılan proje en üstte görünür.
     */
    return Array.from(uniqueProjects.values()).sort(
      (a, b) =>
        this.getDateValue(b.lastOpenedAt) - this.getDateValue(a.lastOpenedAt),
    );
  });

  constructor() {
    /**
     * Proje Merkezi açıldığı anda liste otomatik olarak
     * backend'den güncellenir.
     *
     * Yenile butonuna artık ihtiyaç yok.
     */
    effect(() => {
      const isOpen = this.session.isProjectLibraryOpen();

      if (!isOpen) {
        this.libraryWasOpen = false;
        return;
      }

      /**
       * Panel açık kaldığı sürece tekrar tekrar request atılmasını
       * engelliyoruz.
       */
      if (this.libraryWasOpen) {
        return;
      }

      this.libraryWasOpen = true;

      untracked(() => {
        void this.session.refreshRecentProjects();
      });
    });
  }

  @HostListener("window:keydown.escape")
  closeWithEscape(): void {
    if (this.session.isProjectLibraryOpen()) {
      this.session.closeProjectLibrary();
    }
  }

  /**
   * Kayıtlı projeye tıklandığında paneli ÖNCE kapatıyoruz.
   *
   * Böylece openSavedProject içerisinde loading ekranı açıldığında
   * Proje Merkezi onun üstünde kalmıyor.
   */
  async openProject(project: ProjectSummary): Promise<void> {
    if (this.session.isRestoring()) {
      return;
    }

    this.pendingDeleteId.set(null);

    /**
     * Önce library kapanır.
     */
    this.session.closeProjectLibrary();

    /**
     * Ardından proje açılır.
     */
    await this.session.openSavedProject(project.id);
  }

  async deleteProject(project: ProjectSummary): Promise<void> {
    if (this.pendingDeleteId() !== project.id) {
      this.pendingDeleteId.set(project.id);
      return;
    }

    this.pendingDeleteId.set(null);

    await this.session.deleteSavedProject(project.id);
  }

  /**
   * Gösterilen proje, açık projenin duplicate kayıtlarından
   * biri olsa bile AÇIK etiketi gösterilir.
   */
  isCurrentProject(project: ProjectSummary): boolean {
    const currentProject = this.session.currentProject();

    if (!currentProject) {
      return false;
    }

    return (
      currentProject.id === project.id ||
      this.getProjectKey(currentProject) === this.getProjectKey(project)
    );
  }

  formatSize(bytes: number): string {
    if (bytes < 1024 * 1024) {
      return `${Math.max(bytes / 1024, 0.1).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  formatDate(value: string): string {
    const date = new Date(value);

    return Number.isNaN(date.getTime())
      ? "Tarih yok"
      : new Intl.DateTimeFormat("tr-TR", {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(date);
  }

  /**
   * Aynı projeyi belirleyen anahtar.
   *
   * Öncelik:
   * originalFilename -> name -> id
   */
  private getProjectKey(project: ProjectSummary): string {
    const filename = this.normalizeValue(
      project.originalFilename || project.name || project.id,
    );

    const format = this.normalizeValue(project.format);

    return `${filename}::${format}`;
  }

  private normalizeValue(value: string | null | undefined): string {
    return (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
  }

  private getDateValue(value: string | null | undefined): number {
    if (!value) {
      return 0;
    }

    const timestamp = new Date(value).getTime();

    return Number.isFinite(timestamp) ? timestamp : 0;
  }
}
