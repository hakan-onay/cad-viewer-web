import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from "@angular/core";
import { DatePipe } from "@angular/common";
import { RouterLink } from "@angular/router";

import { AuthenticatedImageDirective } from "../../../core/directives/authenticated-image.directive";
import { AdminApiService } from "../../../core/services/admin-mock.service";

@Component({
  selector: "app-admin-dashboard",
  standalone: true,
  imports: [RouterLink, DatePipe, AuthenticatedImageDirective],
  templateUrl: "./admin-dashboard.html",
  styleUrl: "./admin-dashboard.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminDashboard {
  readonly admin = inject(AdminApiService);

  /*
   * Template içinde aynı signal/metotları tekrar tekrar
   * çalıştırmamak için dashboard özetlerini tek yerde hesaplıyoruz.
   */
  readonly companyCount = computed(() => this.admin.companyCount());
  readonly activeCompanyCount = computed(() => this.admin.activeCompanyCount());
  readonly passiveCompanyCount = computed(
    () => this.companyCount() - this.activeCompanyCount(),
  );

  readonly userCount = computed(() => this.admin.userCount());
  readonly activeUserCount = computed(() => this.admin.activeUserCount());
  readonly passiveUserCount = computed(
    () => this.userCount() - this.activeUserCount(),
  );

  /*
   * Template tarafında her change detection sırasında
   * companies().slice(0, 5) çalıştırmak yerine sadece veri değişince hesaplanır.
   */
  readonly recentCompanies = computed(() => this.admin.companies().slice(0, 5));
}
