import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { signal } from "@angular/core";
import { describe, expect, it, vi } from "vitest";

import { AuthService } from "./auth";
import { CadFileService } from "./cad-file";
import { CadStateService } from "./cad-state";
import { MaterialEstimateService } from "./material-estimate";
import { MeasurementHistoryService } from "./measurement-history";
import { ProjectApiService } from "./project-api";
import { ProjectCacheService } from "./project-cache";
import { ProjectSessionService } from "./project-session";

describe("ProjectSessionService", () => {
  it("yenilemede proje açmadan listeyi yüklemeli ve sonraki girişte yeniden başlatmalı", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({
        content: [],
        page: 0,
        size: 30,
        totalElements: 0,
        totalPages: 0,
      }),
      lastOpened: vi.fn(),
    };
    const cadFile = {
      hasOpenFile: signal(false),
      selectedFile: signal<File | null>(null),
      clearFile: vi.fn(),
    };
    const cadState = {
      zoom: signal(1),
      panX: signal(0),
      panY: signal(0),
      activeTool: signal("select"),
      layersCollapsed: signal(false),
      layerVisibilitySnapshot: vi.fn().mockReturnValue({}),
    };
    const measurements = {
      measurements: signal([]),
      clearMeasurements: vi.fn(),
    };
    const materials = {
      panelWidth: signal(620),
      createPersistenceSnapshot: vi.fn().mockReturnValue({
        header: {
          subject: "",
          related: "",
          address: "",
          date: "2026-08-29",
          sectionTitle: "",
          note: "",
          vatRate: 20,
        },
        items: [],
      }),
      resetTemplate: vi.fn(),
    };
    const auth = { logout: vi.fn().mockResolvedValue(undefined) };
    const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };

    TestBed.configureTestingModule({
      providers: [
        ProjectSessionService,
        { provide: ProjectApiService, useValue: api },
        { provide: ProjectCacheService, useValue: {} },
        { provide: CadFileService, useValue: cadFile },
        { provide: CadStateService, useValue: cadState },
        { provide: MeasurementHistoryService, useValue: measurements },
        { provide: MaterialEstimateService, useValue: materials },
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });

    const session = TestBed.inject(ProjectSessionService);
    await session.initializeLastProject();
    await session.requestLogout();
    await session.initializeLastProject();

    expect(api.list).toHaveBeenCalledTimes(2);
    expect(api.lastOpened).not.toHaveBeenCalled();
    expect(cadFile.clearFile).toHaveBeenCalledOnce();
    expect(auth.logout).toHaveBeenCalledOnce();
    expect(router.navigateByUrl).toHaveBeenCalledWith("/giris");
  });
});
