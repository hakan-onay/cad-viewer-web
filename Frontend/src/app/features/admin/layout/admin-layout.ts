import { Component, inject, signal } from "@angular/core";
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from "@angular/router";

import { AdminApiService } from "../../../core/services/admin-mock.service";
import { AuthService } from "../../../core/services/auth";

@Component({
  selector: "app-admin-layout",
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: "./admin-layout.html",
  styleUrl: "./admin-layout.scss",
})
export class AdminLayout {
  readonly admin = inject(AdminApiService);
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly sidebarOpen = signal(false);

  constructor() {
    void this.admin.initialize();
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((value) => !value);
  }

  closeSidebar(): void {
    this.sidebarOpen.set(false);
  }

  async logout(): Promise<void> {
    this.closeSidebar();
    await this.auth.logout();
    await this.router.navigateByUrl("/giris");
  }
}
