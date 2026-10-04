import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";

import type { MaterialUnit } from "../../../core/models/material-estimate";
import {
  MaterialCatalogService,
  type MaterialSuggestion,
} from "../../../core/services/material-catalog";
import { MaterialEstimateService } from "../../../core/services/material-estimate";


type ToastType = "success" | "error" | "warning" | "info";

interface AdminMaterialToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

@Component({
  selector: "app-admin-material-catalog-page",
  imports: [],
  templateUrl: "./admin-material-catalog-page.html",
  styleUrl: "./admin-material-catalog-page.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminMaterialCatalogPage implements OnDestroy {
  readonly catalog = inject(MaterialCatalogService);
  readonly estimate = inject(MaterialEstimateService);

  readonly searchQuery = signal("");
  readonly editorOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly formName = signal("");
  readonly formUnit = signal<MaterialUnit>(this.estimate.units[0]);
  readonly confirmDeleteId = signal<string | null>(null);
  readonly toast = signal<AdminMaterialToast | null>(null);

  readonly materials = computed(() => this.catalog.adminSystemMaterials());
  readonly pageNumber = computed(() => this.catalog.adminSystemPage() + 1);
  readonly totalPages = computed(() => Math.max(1, this.catalog.adminSystemTotalPages()));

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  constructor() {
    void this.catalog.loadAdminSystemMaterials(0, "");

    effect(() => {
      const message = this.catalog.errorMessage();

      if (!message) {
        return;
      }

      this.showToast("error", message);

      queueMicrotask(() => {
        if (this.catalog.errorMessage() === message) {
              }
      });
    });
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);

    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  updateSearch(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchQuery.set(value);

    if (this.searchTimer) clearTimeout(this.searchTimer);

    this.searchTimer = setTimeout(
      () => void this.catalog.loadAdminSystemMaterials(0, value),
      300,
    );
  }

  previousPage(): void {
    const page = this.catalog.adminSystemPage();
    if (page <= 0 || this.catalog.isAdminSystemLoading()) return;
    void this.catalog.loadAdminSystemMaterials(page - 1, this.searchQuery());
  }

  nextPage(): void {
    const page = this.catalog.adminSystemPage();
    const totalPages = this.catalog.adminSystemTotalPages();
    if (page + 1 >= totalPages || this.catalog.isAdminSystemLoading()) return;
    void this.catalog.loadAdminSystemMaterials(page + 1, this.searchQuery());
  }

  openCreate(): void {
    this.editingId.set(null);
    this.formName.set("");
    this.formUnit.set(this.estimate.units[0]);
    this.editorOpen.set(true);
  }

  openEdit(item: MaterialSuggestion): void {
    this.editingId.set(item.id);
    this.formName.set(item.name);
    this.formUnit.set(item.defaultUnit);
    this.editorOpen.set(true);
  }

  closeEditor(): void {
    if (this.catalog.isSaving()) return;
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
      ? await this.catalog.updateSystem(editingId, name, this.formUnit())
      : await this.catalog.addSystem(name, this.formUnit());

    if (!result) return;

    this.editorOpen.set(false);

    this.showToast(
      "success",
      editingId
        ? "Ortak malzeme başarıyla güncellendi."
        : "Ortak malzeme bütün şirketlerin kataloğuna eklendi.",
      editingId ? "Malzeme güncellendi" : "Malzeme eklendi",
    );

    if (!editingId) {
      void this.catalog.loadAdminSystemMaterials(
        this.catalog.adminSystemPage(),
        this.searchQuery(),
      );
    }
  }

  requestDelete(id: string): void {
    this.confirmDeleteId.set(id);
  }

  cancelDelete(): void {
    if (this.catalog.isSaving()) return;
    this.confirmDeleteId.set(null);
  }

  async confirmDelete(): Promise<void> {
    const id = this.confirmDeleteId();
    if (!id) return;

    const removed = await this.catalog.removeSystem(id);
    if (!removed) return;

    this.confirmDeleteId.set(null);

    this.showToast(
      "success",
      "Ortak malzeme sistem kataloğundan kaldırıldı.",
      "Malzeme kaldırıldı",
    );

    if (this.materials().length === 0 && this.catalog.adminSystemPage() > 0) {
      void this.catalog.loadAdminSystemMaterials(
        this.catalog.adminSystemPage() - 1,
        this.searchQuery(),
      );
    }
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
