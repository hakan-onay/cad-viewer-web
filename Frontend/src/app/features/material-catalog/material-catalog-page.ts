import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  OnDestroy,
  signal,
} from "@angular/core";
import { RouterLink } from "@angular/router";

import type { MaterialUnit } from "../../core/models/material-estimate";
import { CompanyContextService } from "../../core/services/company-context";
import {
  MaterialCatalogService,
  type MaterialSuggestion,
} from "../../core/services/material-catalog";
import { MaterialEstimateService } from "../../core/services/material-estimate";
import { AppNavigation } from "../../layout/app-navigation/app-navigation";

type ToastType = "success" | "error" | "warning" | "info";

interface MaterialCatalogToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

@Component({
  selector: "app-material-catalog-page",
  imports: [RouterLink, AppNavigation],
  templateUrl: "./material-catalog-page.html",
  styleUrl: "./material-catalog-page.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MaterialCatalogPage implements OnDestroy {
  readonly catalog = inject(MaterialCatalogService);
  readonly company = inject(CompanyContextService);
  readonly estimate = inject(MaterialEstimateService);

  readonly searchQuery = signal("");
  readonly editorOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly formName = signal("");
  readonly formUnit = signal<MaterialUnit>(this.estimate.units[0]);
  readonly confirmDeleteId = signal<string | null>(null);

  /*
   * Ortak malzeme yönetim ekranındaki indeksleme ile aynı:
   * her sayfada 100 kayıt.
   */
  readonly pageSize = 100;
  readonly currentPage = signal(0);

  readonly toast = signal<MaterialCatalogToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  readonly filteredMaterials = computed(() => {
    const query = this.searchQuery().trim().toLocaleLowerCase("tr-TR");
    const materials = this.catalog.companyMaterials();

    if (!query) {
      return materials;
    }

    return materials.filter((item) =>
      `${item.name} ${item.defaultUnit}`
        .toLocaleLowerCase("tr-TR")
        .includes(query),
    );
  });

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredMaterials().length / this.pageSize)),
  );

  readonly pageNumber = computed(() => this.currentPage() + 1);

  readonly pagedMaterials = computed(() => {
    const page = Math.min(
      this.currentPage(),
      Math.max(0, this.totalPages() - 1),
    );
    const start = page * this.pageSize;

    return this.filteredMaterials().slice(start, start + this.pageSize);
  });

  constructor() {
    void this.catalog.loadCompanyMaterials();

    /*
     * MaterialCatalogService içindeki tüm hataları uygulamanın ortak
     * 5 saniyelik toast sistemine taşır.
     */
    effect(() => {
      const message = this.catalog.errorMessage();

      if (!message) {
        return;
      }

      this.showToast("error", message);

      /*
       * Aynı hata metni sonraki işlemde tekrar oluşursa signal değişikliğinin
       * yeniden algılanabilmesi için servis mesajını toast'a aktardıktan sonra temizle.
       */
      queueMicrotask(() => {
        if (this.catalog.errorMessage() === message) {
          this.catalog.errorMessage.set(null);
        }
      });
    });

    /*
     * Arama / silme sonrası mevcut sayfa artık yoksa son geçerli sayfaya dön.
     */
    effect(() => {
      const maxPage = Math.max(0, this.totalPages() - 1);

      if (this.currentPage() > maxPage) {
        this.currentPage.set(maxPage);
      }
    });
  }

  ngOnDestroy(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  updateSearch(event: Event): void {
    this.searchQuery.set((event.target as HTMLInputElement).value);
    this.currentPage.set(0);
  }

  previousPage(): void {
    if (this.currentPage() <= 0) {
      return;
    }

    this.currentPage.update((page) => page - 1);
  }

  nextPage(): void {
    if (this.currentPage() + 1 >= this.totalPages()) {
      return;
    }

    this.currentPage.update((page) => page + 1);
  }

  openCreate(): void {
    this.editingId.set(null);
    this.formName.set("");
    this.formUnit.set(this.estimate.units[0]);
    this.editorOpen.set(true);
  }

  openEdit(item: MaterialSuggestion): void {
    if (item.scope !== "COMPANY") {
      return;
    }

    this.editingId.set(item.id);
    this.formName.set(item.name);
    this.formUnit.set(item.defaultUnit);
    this.editorOpen.set(true);
  }

  closeEditor(): void {
    if (this.catalog.isSaving()) {
      return;
    }
    this.editorOpen.set(false);
  }

  updateName(event: Event): void {
    this.formName.set((event.target as HTMLInputElement).value);
  }

  updateUnit(event: Event): void {
    this.formUnit.set((event.target as HTMLSelectElement).value as MaterialUnit);
  }

  async save(): Promise<void> {
    const name = this.formName().trim();

    if (!name) {
      this.catalog.errorMessage.set("Malzeme adı boş olamaz.");
      return;
    }

    const editingId = this.editingId();
    const result = editingId
      ? await this.catalog.update(editingId, name, this.formUnit())
      : await this.catalog.add(name, this.formUnit());

    if (!result) {
      return;
    }

    this.editorOpen.set(false);

    this.showToast(
      "success",
      editingId
        ? "Malzeme başarıyla güncellendi."
        : "Malzeme şirket kataloğuna eklendi.",
      editingId ? "Malzeme güncellendi" : "Malzeme eklendi",
    );

    if (!editingId) {
      this.currentPage.set(0);
    }
  }

  requestDelete(id: string): void {
    this.confirmDeleteId.set(id);
  }

  cancelDelete(): void {
    if (this.catalog.isSaving()) {
      return;
    }
    this.confirmDeleteId.set(null);
  }

  async confirmDelete(): Promise<void> {
    const id = this.confirmDeleteId();
    if (!id) return;

    const removed = await this.catalog.remove(id);
    if (!removed) return;

    this.confirmDeleteId.set(null);

    this.showToast(
      "success",
      "Malzeme şirket kataloğundan kaldırıldı.",
      "Malzeme kaldırıldı",
    );
  }
  showToast(
    type: ToastType,
    message: string,
    title = this.defaultToastTitle(type),
  ): void {
    const cleanTitle = title.trim();
    const cleanMessage = message.trim();

    if (!cleanTitle && !cleanMessage) {
      return;
    }

    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set({
      id: ++this.toastSequence,
      type,
      title: cleanTitle,
      message: cleanMessage,
    });

    this.toastTimer = window.setTimeout(() => {
      this.toast.set(null);
      this.toastTimer = null;
    }, 5000);
  }

  closeToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set(null);
  }

  private defaultToastTitle(type: ToastType): string {
    switch (type) {
      case "success":
        return "İşlem tamamlandı";
      case "warning":
        return "Dikkat";
      case "error":
        return "İşlem başarısız";
      default:
        return "Bilgi";
    }
  }

}
