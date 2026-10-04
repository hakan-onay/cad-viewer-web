import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ProjectShareService } from "./project-share";

describe("ProjectShareService", () => {
  let service: ProjectShareService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ProjectShareService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("pencere açılırken önceki bağlantıları yükleyip etkin sayısını hesaplamalı", async () => {
    service.open("project-1");
    http.expectOne("/api/projects/project-1/share").flush([
      {
        id: "active-1",
        createdAt: "2026-08-30T10:00:00Z",
        expiresAt: null,
        revokedAt: null,
        status: "ACTIVE",
      },
      {
        id: "revoked-1",
        createdAt: "2026-08-29T10:00:00Z",
        expiresAt: null,
        revokedAt: "2026-08-30T11:00:00Z",
        status: "REVOKED",
      },
    ]);
    await Promise.resolve();

    expect(service.links()).toHaveLength(2);
    expect(service.activeLinkCount()).toBe(1);
  });

  it("yalnız seçilen bağlantıyı kapatıp listeyi yenilemeli", async () => {
    service.open("project-2");
    http.expectOne("/api/projects/project-2/share").flush([]);
    await Promise.resolve();

    const pending = service.revoke("share-7");
    http.expectOne("/api/projects/project-2/share/share-7").flush(null);
    await Promise.resolve();
    http.expectOne("/api/projects/project-2/share").flush([
      {
        id: "share-7",
        createdAt: "2026-08-30T10:00:00Z",
        expiresAt: null,
        revokedAt: "2026-08-30T11:00:00Z",
        status: "REVOKED",
      },
    ]);
    await pending;

    expect(service.links()[0].status).toBe("REVOKED");
    expect(service.copyMessage()).toContain("kapatıldı");
  });
});
