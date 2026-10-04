import { Directive, ElementRef, Input, OnDestroy, inject } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";

/**
 * Bearer token gerektiren resimleri görünür olana kadar indirmez. Böylece
 * şirket listesi açılırken bütün logo bytea kayıtları topluca taşınmaz.
 */
@Directive({
  selector: "img[appAuthenticatedSrc]",
  standalone: true,
})
export class AuthenticatedImageDirective implements OnDestroy {
  private readonly element = inject(ElementRef<HTMLImageElement>);
  private readonly http = inject(HttpClient);

  private observer: IntersectionObserver | null = null;
  private objectUrl: string | null = null;
  private source: string | null = null;
  private loadVersion = 0;

  @Input()
  set appAuthenticatedSrc(value: string | null | undefined) {
    const source = value?.trim() || null;
    if (source === this.source) return;

    this.source = source;
    const version = ++this.loadVersion;
    this.stopObserving();
    this.releaseObjectUrl();
    this.element.nativeElement.removeAttribute("src");

    if (!source) return;
    if (!source.startsWith("/api/")) {
      if (this.isSafeDirectSource(source)) {
        this.element.nativeElement.src = source;
      }
      return;
    }

    if (typeof IntersectionObserver === "undefined") {
      void this.load(source, version);
      return;
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        this.stopObserving();
        void this.load(source, version);
      },
      { rootMargin: "160px" },
    );
    this.observer.observe(this.element.nativeElement);
  }

  ngOnDestroy(): void {
    this.loadVersion += 1;
    this.stopObserving();
    this.releaseObjectUrl();
  }

  private async load(source: string, version: number): Promise<void> {
    try {
      const blob = await firstValueFrom(
        this.http.get(source, { responseType: "blob" }),
      );
      const objectUrl = URL.createObjectURL(blob);
      if (version !== this.loadVersion || source !== this.source) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      this.objectUrl = objectUrl;
      this.element.nativeElement.src = objectUrl;
    } catch {
      if (version === this.loadVersion) {
        this.element.nativeElement.removeAttribute("src");
      }
    }
  }

  private stopObserving(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  private releaseObjectUrl(): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  private isSafeDirectSource(source: string): boolean {
    if (source.startsWith("data:image/png;base64,")) return true;
    if (source.startsWith("/") && !source.startsWith("//")) return true;

    try {
      const resolved = new URL(source, globalThis.location?.origin);
      return (
        (resolved.protocol === "https:" || resolved.protocol === "http:") &&
        resolved.origin === globalThis.location?.origin
      );
    } catch {
      return false;
    }
  }
}
