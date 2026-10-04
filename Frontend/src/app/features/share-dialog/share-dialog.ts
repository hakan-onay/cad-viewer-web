import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  inject,
} from "@angular/core";

import { ProjectSessionService } from "../../core/services/project-session";
import {
  type ProjectShareListItem,
  ProjectShareService,
} from "../../core/services/project-share";

@Component({
  selector: "app-share-dialog",
  imports: [],
  templateUrl: "./share-dialog.html",
  styleUrl: "./share-dialog.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShareDialog {
  readonly share = inject(ProjectShareService);
  readonly session = inject(ProjectSessionService);

  @HostListener("window:keydown.escape")
  closeWithEscape(): void {
    if (this.share.isOpen()) this.share.close();
  }

  closeOnBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.share.close();
  }

  updateExpiry(event: Event): void {
    this.share.expiresInDays.set(
      Number((event.target as HTMLSelectElement).value),
    );
  }

  formatExpiry(value: string | null): string {
    if (!value) return "Süresiz";
    const date = new Date(value);
    return new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "long",
      timeStyle: "short",
    }).format(date);
  }

  formatCreated(value: string): string {
    const date = new Date(value);
    return new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  }

  statusLabel(link: ProjectShareListItem): string {
    if (link.status === "ACTIVE") return "Etkin";
    if (link.status === "EXPIRED") return "Süresi doldu";
    return "Kapatıldı";
  }
}
