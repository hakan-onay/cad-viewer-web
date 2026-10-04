import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/services/auth";
import { CadFileService } from "../../core/services/cad-file";
import { CompanyContextService } from "../../core/services/company-context";
import { OfferApiService } from "../../core/services/offer-api";
import { ProjectSessionService } from "../../core/services/project-session";
import { DashboardHome } from "./dashboard-home";

describe("DashboardHome dosya açma", () => {
  const session = {
    recentProjects: signal([]),
    initializeLastProject: vi.fn(),
    requestLogout: vi.fn(),
    isRestoring: signal(false),
    openLocalFile: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: signal(null) } },
        {
          provide: CadFileService,
          useValue: { hasOpenFile: () => false, isLoading: () => false },
        },
        { provide: CompanyContextService, useValue: {} },
        { provide: ProjectSessionService, useValue: session },
        { provide: OfferApiService, useValue: { load: vi.fn() } },
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
      ],
    });
  });

  it("seçilen DWG dosyasını proje oturumuna aktarmalı", async () => {
    const component = TestBed.runInInjectionContext(() => new DashboardHome());
    const file = new File(["dwg"], "plan.dwg");
    const input = {
      files: [file],
      value: "plan.dwg",
    } as unknown as HTMLInputElement;

    await component.onFileSelected({ target: input } as unknown as Event);

    expect(session.openLocalFile).toHaveBeenCalledWith(file);
    expect(input.value).toBe("");
  });

  it("dosya bırakıldığında da aynı açma akışını kullanmalı", async () => {
    const component = TestBed.runInInjectionContext(() => new DashboardHome());
    const file = new File(["dxf"], "plan.dxf");
    const event = {
      preventDefault: vi.fn(),
      dataTransfer: { files: { item: () => file } },
    } as unknown as DragEvent;

    await component.onDrop(event);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(session.openLocalFile).toHaveBeenCalledWith(file);
  });
});
