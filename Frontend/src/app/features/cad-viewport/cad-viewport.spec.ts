import { ComponentFixture, TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CadViewport } from "./cad-viewport";

describe("CadViewport paylaşım izinleri", () => {
  let fixture: ComponentFixture<CadViewport>;
  let component: CadViewport;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CadViewport],
    }).compileComponents();

    fixture = TestBed.createComponent(CadViewport);
    component = fixture.componentInstance;
  });

  it("salt okunur inceleme görünümünde izin verildiyse ölçüm araçlarını açmalı", () => {
    fixture.componentRef.setInput("readOnly", true);
    fixture.componentRef.setInput("allowMeasurements", true);
    fixture.detectChanges();

    component.setTool("measure");
    expect(component.activeTool()).toBe("measure");

    component.setTool("area");
    expect(component.activeTool()).toBe("area");

    component.setTool("angle");
    expect(component.activeTool()).toBe("angle");
  });

  it("ölçüm izni olmayan salt okunur görünümde düzenleme araçlarını engellemeli", () => {
    fixture.componentRef.setInput("readOnly", true);
    fixture.componentRef.setInput("allowMeasurements", false);
    fixture.detectChanges();

    component.setTool("measure");

    expect(component.activeTool()).toBe("pan");
  });

  it("telefonda daraltılmış katman rayı yerine kullanılabilir mobil çekmeceyi açmalı", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );
    component.cadState.setLayersCollapsed(true);

    component.toggleLayersPanel();

    expect(component.layersCollapsed()).toBe(false);
    expect(component.mobileSidePanel()).toBe("layers");
    vi.unstubAllGlobals();
  });
});
