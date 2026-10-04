import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { RouterLink, RouterLinkActive } from "@angular/router";

import { AuthService } from "../../core/services/auth";
import { CompanyContextService } from "../../core/services/company-context";
import { ProfileApiService } from "../../core/services/profile-api";
import { ProjectSessionService } from "../../core/services/project-session";
import { ProfileSettings } from "../../features/profile-settings/profile-settings";

@Component({
  selector: "app-navigation",
  imports: [RouterLink, RouterLinkActive, ProfileSettings],
  templateUrl: "./app-navigation.html",
  styleUrl: "./app-navigation.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppNavigation {
  readonly auth = inject(AuthService);
  readonly company = inject(CompanyContextService);
  readonly profile = inject(ProfileApiService);
  readonly session = inject(ProjectSessionService);

  /**
   * Viewer topbar bu menüyü kullandığında proje aksiyonları burada görünür.
   * Diğer sayfalarda menü eski genel navigasyon davranışını korur.
   */
  readonly viewerActions = input(false);
  readonly fileOpen = input(false);
  readonly fileLoading = input(false);
  readonly saving = input(false);

  readonly projectLibraryRequested = output<void>();
  readonly openFileRequested = output<void>();
  readonly shareProjectRequested = output<void>();
  readonly closeFileRequested = output<void>();

  readonly menuOpen = signal(false);

  toggleMenu(): void {
    this.menuOpen.update((value) => !value);
  }

  openMenu(): void {
    this.menuOpen.set(true);
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  openProjectLibrary(): void {
    this.closeMenu();
    this.projectLibraryRequested.emit();
  }

  openFilePicker(): void {
    if (this.fileLoading()) {
      return;
    }

    this.closeMenu();
    this.openFileRequested.emit();
  }

  shareProject(): void {
    if (!this.fileOpen() || this.fileLoading() || this.saving()) {
      return;
    }

    this.closeMenu();
    this.shareProjectRequested.emit();
  }

  closeCurrentFile(): void {
    if (!this.fileOpen()) {
      return;
    }

    this.closeMenu();
    this.closeFileRequested.emit();
  }

  openSettings(): void {
    this.closeMenu();
    void this.profile.open();
  }

  logout(): void {
    this.closeMenu();
    void this.session.requestLogout();
  }

  @HostListener("document:keydown.escape")
  handleEscape(): void {
    if (this.menuOpen()) {
      this.closeMenu();
    }
  }
}
