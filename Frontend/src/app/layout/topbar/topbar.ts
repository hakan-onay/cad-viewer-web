import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";

import { RouterLink } from "@angular/router";

import { CadFileService } from "../../core/services/cad-file";
import { ProjectSessionService } from "../../core/services/project-session";
import { ProjectShareService } from "../../core/services/project-share";
import { AppNavigation } from "../app-navigation/app-navigation";

type ToastKind = "success" | "warning" | "error" | "info";

interface TopbarToast {
  id: number;
  kind: ToastKind;
  title: string;
  message: string;
}

@Component({
  selector: "app-topbar",
  imports: [AppNavigation, RouterLink],
  templateUrl: "./topbar.html",
  styleUrl: "./topbar.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Topbar implements OnDestroy {
  readonly cadFile = inject(CadFileService);
  readonly session = inject(ProjectSessionService);
  readonly share = inject(ProjectShareService);

  readonly fileInput =
    viewChild<ElementRef<HTMLInputElement>>("fileInput");

  readonly isFileDragging = signal(false);

  readonly toast = signal<TopbarToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  constructor() {
    /*
     * CadFileService bir hata üretirse üst barda uzun bir hata pill'i
     * göstermek yerine sağ alttaki 5 saniyelik toast sistemine aktar.
     *
     * Burada DB/API çağrısı yoktur; yalnızca mevcut signal okunur.
     */
    effect(() => {
      const message =
        this.cadFile.errorMessage() ||
        this.session.errorMessage();

      if (message) {
        this.showToast(
          "İşlem başarısız",
          message,
          "error",
        );
      }
    });
  }

  ngOnDestroy(): void {
    this.clearToastTimer();
  }

  /* =========================================================
     KLAVYE
     ========================================================= */

  @HostListener("window:keydown", ["$event"])
  onWindowKeydown(event: KeyboardEvent): void {
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === "o"
    ) {
      event.preventDefault();
      this.openFilePicker();
    }
  }

  /* =========================================================
     DRAG / DROP
     ========================================================= */

  @HostListener("window:dragover", ["$event"])
  onWindowDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes("Files")) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";

    if (!this.cadFile.isLoading()) {
      this.isFileDragging.set(true);
    }
  }

  @HostListener("window:dragleave", ["$event"])
  onWindowDragLeave(event: DragEvent): void {
    if (event.relatedTarget === null) {
      this.isFileDragging.set(false);
    }
  }

  @HostListener("window:drop", ["$event"])
  async onWindowDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.isFileDragging.set(false);

    if (this.cadFile.isLoading()) {
      this.showToast(
        "Dosya açılamadı",
        "Mevcut CAD dosyasının okunması tamamlanmadan yeni dosya açılamaz.",
        "warning",
      );
      return;
    }

    const file = event.dataTransfer?.files?.[0];

    if (!file) {
      this.showToast(
        "Dosya bulunamadı",
        "Bırakılan içerikte açılabilir bir dosya bulunamadı.",
        "warning",
      );
      return;
    }

    await this.openCadFile(file);
  }

  /* =========================================================
     DOSYA AÇ
     ========================================================= */

  openFilePicker(): void {
    if (this.cadFile.isLoading()) {
      this.showToast(
        "İşlem devam ediyor",
        "Önce mevcut CAD dosyasının okunmasının tamamlanmasını bekleyin.",
        "warning",
      );
      return;
    }

    this.fileInput()?.nativeElement.click();
  }

  async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    /*
     * Aynı dosyanın tekrar seçilebilmesi için input her durumda temizlenir.
     */
    input.value = "";

    if (!file) {
      return;
    }

    await this.openCadFile(file);
  }

  /**
   * Dosyayı session servisine göndermeden ÖNCE ucuz kontrolleri yapar.
   *
   * Böylece:
   * - yanlış uzantı için backend/DB çağrısı yapılmaz,
   * - 0 byte dosya için backend/DB çağrısı yapılmaz,
   * - kullanıcı yükleme sürerken ikinci işlem başlatamaz.
   */
  private async openCadFile(file: File): Promise<void> {
    if (this.cadFile.isLoading()) {
      this.showToast(
        "İşlem devam ediyor",
        "Aynı anda yalnızca bir CAD dosyası açılabilir.",
        "warning",
      );
      return;
    }

    if (!this.isSupportedCadFile(file)) {
      this.showToast(
        "Desteklenmeyen dosya",
        "Yalnızca .dwg ve .dxf dosyaları açılabilir.",
        "warning",
      );
      return;
    }

    if (file.size <= 0) {
      this.showToast(
        "Boş dosya",
        "0 bayt boyutundaki bir CAD dosyası açılamaz.",
        "warning",
      );
      return;
    }

    this.showToast(
      "Proje açılıyor",
      `${file.name} okunuyor.`,
      "info",
    );

    try {
      /*
       * Topbar burada ayrıca save() çağırmaz.
       * Tek gerçek açma işlemi ProjectSessionService.openLocalFile()'dır.
       *
       * Böylece aynı dosya için Topbar kaynaklı ikinci bir DB kaydı/save
       * isteği oluşturulmaz.
       */
      await this.session.openLocalFile(file);

      if (this.session.closeDialogOpen()) {
        this.showToast(
          "Kaydedilmemiş değişiklikler var",
          "Yeni projeyi açmadan önce mevcut çalışmayla ne yapılacağını seçin.",
          "warning",
        );
        return;
      }

      const serviceError =
        this.cadFile.errorMessage() ||
        this.session.errorMessage();

      if (serviceError) {
        this.showToast(
          "Proje açılamadı",
          serviceError,
          "error",
        );
        return;
      }

      if (this.cadFile.hasOpenFile()) {
        this.showToast(
          "Proje açıldı",
          `${file.name} başarıyla hazırlandı.`,
          "success",
        );
      }
    } catch (error) {
      console.error("CAD dosyası açılırken hata oluştu:", error);

      this.showToast(
        "Proje açılamadı",
        this.errorMessage(
          error,
          "CAD dosyası açılırken beklenmeyen bir hata oluştu.",
        ),
        "error",
      );
    }
  }

  private isSupportedCadFile(file: File): boolean {
    const name = file.name.trim().toLocaleLowerCase("tr-TR");

    return name.endsWith(".dwg") || name.endsWith(".dxf");
  }

  /* =========================================================
     DOSYA / PROJE İŞLEMLERİ
     ========================================================= */

  closeFile(): void {
    if (!this.cadFile.hasOpenFile()) {
      this.showToast(
        "Açık proje yok",
        "Kapatılacak açık bir CAD projesi bulunmuyor.",
        "warning",
      );
      return;
    }

    /*
     * Kaydetme/uyarı kararı session servisinde kalır.
     * Burada ekstra save veya DB isteği yapılmaz.
     */
    this.session.requestCloseFile();
  }

  saveProject(): void {
    if (!this.cadFile.hasOpenFile()) {
      this.showToast(
        "Kaydedilecek proje yok",
        "Önce bir DWG veya DXF projesi açın.",
        "warning",
      );
      return;
    }

    if (!this.session.isDirty()) {
      this.showToast(
        "Değişiklik yok",
        "Projede kaydedilmesi gereken yeni bir değişiklik bulunmuyor.",
        "info",
      );
      return;
    }

    void this.saveCurrentProject();
  }

  private async saveCurrentProject(): Promise<boolean> {
    if (this.session.isSaving()) {
      this.showToast(
        "Kayıt devam ediyor",
        "Proje zaten kaydediliyor.",
        "info",
      );
      return false;
    }

    try {
      const saved = await this.session.save();

      if (saved) {
        this.showToast(
          "Proje kaydedildi",
          "Değişiklikler başarıyla kaydedildi.",
          "success",
        );
        return true;
      }

      this.showToast(
        "Proje kaydedilemedi",
        "Değişiklikler kaydedilemedi. Lütfen tekrar deneyin.",
        "error",
      );

      return false;
    } catch (error) {
      console.error("Proje kaydedilirken hata oluştu:", error);

      this.showToast(
        "Proje kaydedilemedi",
        this.errorMessage(
          error,
          "Proje kaydedilirken beklenmeyen bir hata oluştu.",
        ),
        "error",
      );

      return false;
    }
  }

  async shareProject(): Promise<void> {
    if (!this.cadFile.hasOpenFile()) {
      this.showToast(
        "Paylaşılacak proje yok",
        "Önce bir DWG veya DXF projesi açın.",
        "warning",
      );
      return;
    }

    if (this.cadFile.isLoading()) {
      this.showToast(
        "Proje hazırlanıyor",
        "Dosyanın okunması tamamlandıktan sonra paylaşabilirsiniz.",
        "warning",
      );
      return;
    }

    if (this.session.isSaving()) {
      this.showToast(
        "Kayıt devam ediyor",
        "Kayıt tamamlandıktan sonra paylaşım bağlantısı oluşturabilirsiniz.",
        "info",
      );
      return;
    }

    /*
     * KRİTİK DB OPTİMİZASYONU:
     *
     * Projede değişiklik YOKSA save() ÇAĞRILMAZ.
     * Mevcut kayıtlı project.id doğrudan paylaşım servisine verilir.
     *
     * Sadece gerçekten dirty ise DB güncellemesi yapılır.
     */
    if (this.session.isDirty()) {
      this.showToast(
        "Değişiklikler kaydediliyor",
        "Paylaşmadan önce son değişiklikler kaydediliyor.",
        "info",
      );

      const saved = await this.saveCurrentProject();

      if (!saved) {
        return;
      }
    }

    const project = this.session.currentProject();

    if (!project) {
      this.showToast(
        "Proje kaydı bulunamadı",
        "Paylaşım bağlantısı için kayıtlı bir proje kimliği bulunamadı.",
        "warning",
      );
      return;
    }

    try {
      /*
       * share.open() paylaşım arayüzünü açar.
       * Topbar burada ek save/refresh/list çağrısı yapmaz.
       */
      this.share.open(project.id);

      this.showToast(
        "Paylaşım hazır",
        "Paylaşım ekranı açıldı.",
        "success",
      );
    } catch (error) {
      console.error("Paylaşım ekranı açılamadı:", error);

      this.showToast(
        "Paylaşım açılamadı",
        this.errorMessage(
          error,
          "Paylaşım ekranı açılırken beklenmeyen bir hata oluştu.",
        ),
        "error",
      );
    }
  }

  /* =========================================================
     NAVİGASYON
     ========================================================= */

  openProjectLibrary(): void {
    /*
     * Yalnızca kullanıcı tıklayınca proje kütüphanesi açılır/kapanır.
     * Topbar kendi başına recentProjects için yeni API/DB isteği başlatmaz.
     */
    this.session.toggleProjectLibrary();
  }

  /* =========================================================
     TOAST
     ========================================================= */

  dismissToast(): void {
    this.clearToastTimer();
    this.toast.set(null);
  }

  private showToast(
    title: string,
    message: string,
    kind: ToastKind,
  ): void {
    const cleanTitle = title.trim();
    const cleanMessage = message.trim();

    if (!cleanTitle && !cleanMessage) {
      return;
    }

    this.clearToastTimer();

    this.toast.set({
      id: ++this.toastSequence,
      kind,
      title: cleanTitle,
      message: cleanMessage,
    });

    /*
     * İstenen davranış:
     * toast 5 saniye sonra otomatik kaybolur.
     */
    this.toastTimer = setTimeout(() => {
      this.toast.set(null);
      this.toastTimer = null;
    }, 5000);
  }

  private clearToastTimer(): void {
    if (!this.toastTimer) {
      return;
    }

    clearTimeout(this.toastTimer);
    this.toastTimer = null;
  }

  private errorMessage(
    error: unknown,
    fallback: string,
  ): string {
    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }

    return fallback;
  }
}
