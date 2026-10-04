import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  inject,
  OnDestroy,
  signal,
  viewChild,
} from "@angular/core";

import { RouterLink } from "@angular/router";

import { AuthService } from "../../core/services/auth";
import { CadFileService } from "../../core/services/cad-file";
import { CompanyContextService } from "../../core/services/company-context";
import { ProjectSessionService } from "../../core/services/project-session";
import { OfferApiService } from "../../core/services/offer-api";
import { ProjectLibrary } from "../project-library/project-library";
import { AppNavigation } from "../../layout/app-navigation/app-navigation";

type ToastType = "success" | "error" | "warning" | "info";

interface DashboardToast {
  id: number;
  type: ToastType;
  title: string;
  message: string;
}

@Component({
  selector: "app-dashboard-home",
  imports: [ProjectLibrary, AppNavigation, RouterLink],
  templateUrl: "./dashboard-home.html",
  styleUrl: "./dashboard-home.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardHome implements OnDestroy {
  /*
   * Dashboard'a kısa aralıklarla tekrar girildiğinde aynı teklif listesini
   * tekrar tekrar GET etmeyelim.
   *
   * Bu DB'yi "şişiren" bir write değildir; yalnızca gereksiz DB read yükünü
   * azaltmak içindir.
   */
  private static readonly OFFER_CACHE_TTL_MS = 15_000;
  private static lastOfferLoadAt = 0;

  readonly auth = inject(AuthService);
  readonly cadFile = inject(CadFileService);
  readonly company = inject(CompanyContextService);
  readonly session = inject(ProjectSessionService);
  readonly offers = inject(OfferApiService);

  readonly fileInput =
    viewChild<ElementRef<HTMLInputElement>>("fileInput");

  readonly isFileDragging = signal(false);

  /**
   * Sadece kullanıcının gerçekten açtığı dosya/proje için
   * tam ekran yükleme gösterilir. Dashboard ilk açılışındaki
   * arka plan veri hazırlığı ekranı artık bloklamaz.
   */
  readonly isOpeningProject = signal(false);

  /*
   * Topbar ve Offer Editor ile aynı toast state'i.
   */
  readonly toast = signal<DashboardToast | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSequence = 0;

  private readonly currencyFormatter = new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 0,
  });

  private readonly dateFormatter = new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "medium",
  });

  /* =========================================================
     PROJELER
     ========================================================= */

  /**
   * Aynı dosya birden fazla kayıt olarak dönmüşse yalnızca
   * en son açılan kayıt dashboard üzerinde gösterilir.
   *
   * Bu sadece UI tarafı güvenlik ağıdır. ProjectSession / backend
   * duplicate kontrolü yine asıl kayıt korumasıdır.
   */
  readonly projects = computed(() => {
    const projects = this.session.recentProjects();

    const uniqueProjects = new Map<string, (typeof projects)[number]>();

    for (const project of projects) {
      const filename = (
        project.originalFilename ||
        project.name ||
        project.id
      )
        .trim()
        .toLocaleLowerCase("tr-TR");

      const format = (project.format ?? "")
        .trim()
        .toLocaleLowerCase("tr-TR");

      const key = `${filename}::${format}`;

      const existing = uniqueProjects.get(key);

      if (!existing) {
        uniqueProjects.set(key, project);
        continue;
      }

      const existingTime =
        new Date(existing.lastOpenedAt ?? 0).getTime();

      const projectTime =
        new Date(project.lastOpenedAt ?? 0).getTime();

      if (projectTime > existingTime) {
        uniqueProjects.set(key, project);
      }
    }

    return Array.from(uniqueProjects.values()).sort(
      (a, b) =>
        new Date(b.lastOpenedAt ?? 0).getTime() -
        new Date(a.lastOpenedAt ?? 0).getTime(),
    );
  });

  readonly projectCount = computed(() => this.projects().length);

  readonly dwgCount = computed(
    () =>
      this.projects().filter(
        (project) => project.format?.toLowerCase() === "dwg",
      ).length,
  );

  readonly dxfCount = computed(
    () =>
      this.projects().filter(
        (project) => project.format?.toLowerCase() === "dxf",
      ).length,
  );

  readonly recentProjects = computed(() => this.projects().slice(0, 6));

  readonly latestProject = computed(
    () => this.recentProjects()[0] ?? null,
  );

  /* =========================================================
     TEKLİFLER
     ========================================================= */

  readonly offerList = computed(() => this.offers.offers());

  readonly offerCount = computed(() => this.offerList().length);

  readonly offerTotal = computed(() =>
    this.offerList().reduce(
      (sum, offer) => sum + (offer.grandTotal ?? 0),
      0,
    ),
  );

  readonly recentOffers = computed(
    () => this.offerList().slice(0, 6),
  );

  /* =========================================================
     KULLANICI
     ========================================================= */

  readonly firstName = computed(() => {
    const name = this.auth.currentUser()?.fullName?.trim();

    return name ? name.split(/\s+/)[0] : "Hoş geldiniz";
  });

  readonly greeting = computed(() => {
    const hour = new Date().getHours();

    if (hour < 6) {
      return "İyi geceler";
    }

    if (hour < 12) {
      return "Günaydın";
    }

    if (hour < 18) {
      return "İyi günler";
    }

    return "İyi akşamlar";
  });

  /* =========================================================
     DURUM
     ========================================================= */

  readonly isBusy = computed(() => this.isOpeningProject());

  constructor() {
    /*
     * Servislerden gelen hatalar artık eski dash-error kartına değil,
     * ortak sağ-alt toast sistemine düşer.
     *
     * Gösterildikten sonra servis error signal'i temizlenir; böylece
     * eski bir hata yeni bir işlemde tekrar gösterilmez.
     */
    effect(() => {
      const cadError = this.cadFile.errorMessage();
      const sessionError = this.session.errorMessage();
      const offerError = this.offers.errorMessage();

      if (cadError) {
        this.showToast(
          "error",
          cadError,
          "CAD işlemi başarısız",
        );

        queueMicrotask(() => {
          if (this.cadFile.errorMessage() === cadError) {
            this.cadFile.clearError();
          }
        });

        return;
      }

      if (sessionError) {
        this.showToast(
          "error",
          sessionError,
          "Proje işlemi başarısız",
        );

        queueMicrotask(() => {
          if (this.session.errorMessage() === sessionError) {
            this.session.clearError();
          }
        });

        return;
      }

      if (offerError) {
        this.showToast(
          "error",
          offerError,
          "Teklifler yüklenemedi",
        );

        queueMicrotask(() => {
          if (this.offers.errorMessage() === offerError) {
            this.offers.errorMessage.set(null);
          }
        });
      }
    });

    /*
     * Teklifleri her dashboard component oluşumunda koşulsuz tekrar GET etme.
     * 15 saniyelik küçük TTL, art arda sayfa geçişlerinde gereksiz DB read
     * yükünü azaltır.
     */
    void this.loadOffersIfNeeded();

    /*
     * ProjectSession zaten kendi recent-project TTL / concurrent request
     * korumasına sahip. İlk render'dan sonra başlatıyoruz.
     */
    afterNextRender(() => {
      void this.session.initializeLastProject();
    });
  }

  ngOnDestroy(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  private async loadOffersIfNeeded(): Promise<void> {
    const cacheFresh =
      Date.now() - DashboardHome.lastOfferLoadAt <
      DashboardHome.OFFER_CACHE_TTL_MS;

    if (cacheFresh) {
      return;
    }

    try {
      await this.offers.load();
      DashboardHome.lastOfferLoadAt = Date.now();
    } catch (error) {
      /*
       * OfferApiService kendi errorMessage signal'ini dolduruyorsa
       * effect toast'a aktarır. Burada ikinci hata mesajı üretmiyoruz.
       */
      console.error("Dashboard teklifleri yüklenemedi:", error);
    }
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
     DOSYA AÇMA
     ========================================================= */

  openFilePicker(): void {
    if (this.isOpeningProject()) {
      this.showToast(
        "warning",
        "Mevcut proje açma işlemi tamamlanmadan yeni dosya seçilemez.",
        "İşlem devam ediyor",
      );
      return;
    }

    this.fileInput()?.nativeElement.click();
  }

  async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    /*
     * Aynı dosyanın tekrar seçilebilmesi için her durumda temizle.
     */
    input.value = "";

    if (!file) {
      return;
    }

    await this.openLocalCadFile(file);
  }

  async openSavedProject(projectId: string): Promise<void> {
    if (!projectId.trim()) {
      this.showToast(
        "warning",
        "Açılacak proje kimliği bulunamadı.",
        "Proje açılamadı",
      );
      return;
    }

    await this.runProjectOpen(
      () => this.session.openSavedProject(projectId),
      "Kayıtlı proje açılıyor.",
    );
  }

  private async openLocalCadFile(file: File): Promise<void> {
    if (!this.isSupportedCadFile(file)) {
      this.showToast(
        "warning",
        "Yalnızca .dwg ve .dxf dosyaları açılabilir.",
        "Desteklenmeyen dosya",
      );
      return;
    }

    if (file.size <= 0) {
      this.showToast(
        "warning",
        "0 bayt boyutundaki CAD dosyası açılamaz.",
        "Boş dosya",
      );
      return;
    }

    /*
     * Yanlış/boş dosya ProjectSession'a hiç gitmediği için gereksiz
     * hash, proje listesi API'si ve olası DB işlemi başlamaz.
     */
    await this.runProjectOpen(
      () => this.session.openLocalFile(file),
      `${file.name} açılıyor.`,
    );
  }

  private isSupportedCadFile(file: File): boolean {
    const name = file.name
      .trim()
      .toLocaleLowerCase("tr-TR");

    return name.endsWith(".dwg") || name.endsWith(".dxf");
  }

  private async runProjectOpen(
    action: () => Promise<void>,
    loadingMessage: string,
  ): Promise<void> {
    if (this.isOpeningProject()) {
      this.showToast(
        "warning",
        "Önce devam eden proje açma işleminin tamamlanmasını bekleyin.",
        "İşlem devam ediyor",
      );
      return;
    }

    this.isOpeningProject.set(true);

    this.showToast(
      "info",
      loadingMessage,
      "Proje hazırlanıyor",
    );

    try {
      await action();

      /*
       * ProjectSession dirty çalışma için onay dialogu açtıysa
       * proje henüz açılmadı; yanlış başarı mesajı göstermiyoruz.
       */
      if (this.session.closeDialogOpen()) {
        this.showToast(
          "warning",
          "Mevcut projede kaydedilmemiş değişiklikler var. Önce nasıl devam edeceğinizi seçin.",
          "Kaydedilmemiş değişiklikler",
        );
        return;
      }

      const error =
        this.cadFile.errorMessage() ||
        this.session.errorMessage();

      if (error) {
        /*
         * Servis effect'i aynı hatayı toast'a taşıyacak.
         */
        return;
      }

      if (this.cadFile.hasOpenFile()) {
        this.showToast(
          "success",
          "CAD projesi başarıyla hazırlandı.",
          "Proje açıldı",
        );
      }
    } catch (error) {
      console.error("Dashboard proje açma hatası:", error);

      this.showToast(
        "error",
        this.readError(
          error,
          "Proje açılırken beklenmeyen bir hata oluştu.",
        ),
        "Proje açılamadı",
      );
    } finally {
      this.isOpeningProject.set(false);
    }
  }

  /* =========================================================
     DRAG & DROP
     ========================================================= */

  onDragOver(event: DragEvent): void {
    if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) {
      return;
    }

    event.preventDefault();

    if (!this.isOpeningProject()) {
      this.isFileDragging.set(true);
    }

    if (event.dataTransfer) {
      event.dataTransfer.dropEffect =
        this.isOpeningProject() ? "none" : "copy";
    }
  }

  onDragLeave(event: DragEvent): void {
    const nextTarget = event.relatedTarget as Node | null;
    const currentTarget = event.currentTarget as HTMLElement | null;

    if (nextTarget && currentTarget?.contains(nextTarget)) {
      return;
    }

    this.isFileDragging.set(false);
  }

  async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.isFileDragging.set(false);

    if (this.isOpeningProject()) {
      this.showToast(
        "warning",
        "Mevcut proje açma işlemi tamamlanmadan yeni dosya bırakılamaz.",
        "İşlem devam ediyor",
      );
      return;
    }

    const file = event.dataTransfer?.files.item(0);

    if (!file) {
      this.showToast(
        "warning",
        "Bırakılan içerikte açılabilir bir dosya bulunamadı.",
        "Dosya bulunamadı",
      );
      return;
    }

    await this.openLocalCadFile(file);
  }

  /* =========================================================
     FORMATLAMA
     ========================================================= */

  formatRecentDate(value: string): string {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Tarih yok";
    }

    const minutes =
      Math.round((Date.now() - date.getTime()) / 60000);

    if (minutes < 1) {
      return "Az önce";
    }

    if (minutes < 60) {
      return `${minutes} dk önce`;
    }

    if (minutes < 1440) {
      return `${Math.floor(minutes / 60)} sa önce`;
    }

    if (minutes < 10080) {
      return `${Math.floor(minutes / 1440)} gün önce`;
    }

    return this.dateFormatter.format(date);
  }

  formatCurrency(value: number): string {
    return this.currencyFormatter.format(value ?? 0);
  }

  /* =========================================================
     TOAST
     ========================================================= */

  closeToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toast.set(null);
  }

  private showToast(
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

  private readError(
    error: unknown,
    fallback: string,
  ): string {
    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }

    return fallback;
  }
}
