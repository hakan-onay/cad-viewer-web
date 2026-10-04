import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";

import { CompanyContextService } from "./company-context";
import { MaterialEstimateService } from "./material-estimate";

describe("MaterialEstimateService", () => {
  let service: MaterialEstimateService;
  let company: CompanyContextService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(MaterialEstimateService);
    company = TestBed.inject(CompanyContextService);
  });

  it("örnek veri olmadan boş listeyle başlamalı", () => {
    expect(service.items()).toHaveLength(1);
    expect(service.items()[0].description).toBe("");
    expect(service.createPersistenceSnapshot().items).toEqual([]);
    expect(service.totals()).toEqual({
      selectedItemCount: 0,
      materialSubtotal: 0,
      laborSubtotal: 0,
      subtotal: 0,
      vatAmount: 0,
      grandTotal: 0,
    });
  });

  it("yalnız seçilen satırları toplamalı", () => {
    service.addItem();
    const [first, second] = service.items();
    service.updateItem(first.id, "description", "Vana");
    service.updateItem(second.id, "description", "Boru");
    service.updateItem(first.id, "quantity", 2);
    service.updateItem(first.id, "materialUnitPrice", 10);
    service.updateItem(first.id, "laborUnitPrice", 5);
    service.toggleItem(second.id);

    expect(service.totals()).toEqual({
      selectedItemCount: 1,
      materialSubtotal: 20,
      laborSubtotal: 10,
      subtotal: 30,
      vatAmount: 6,
      grandTotal: 36,
    });
  });

  it("miktar ve fiyat güncellemelerini negatif olmayan sayılara çevirmeli", () => {
    service.addItem();
    const first = service.items()[0];
    service.updateItem(first.id, "quantity", -10);
    service.updateItem(first.id, "materialUnitPrice", 12.5);

    const updated = service.items()[0];
    expect(updated.quantity).toBe(0);
    expect(updated.materialUnitPrice).toBe(12.5);
    expect(service.materialPrice(updated)).toBe(0);
  });

  it("ADET miktarını tam sayıya yuvarlarken diğer birimlerde ondalığı korumalı", () => {
    service.addItem();
    const first = service.items()[0];

    service.updateItem(first.id, "quantity", 10.6);
    expect(service.items()[0].quantity).toBe(11);

    service.updateItem(first.id, "unit", "METRE");
    service.updateItem(first.id, "quantity", 10.6);
    expect(service.items()[0].quantity).toBe(10.6);

    service.updateItem(first.id, "unit", "ADET");
    expect(service.items()[0].quantity).toBe(11);
  });

  it("rapor anlık görüntüsünde şirket adını oturum bağlamından almalı", () => {
    company.hydrateFromAuthenticatedUser({
      companyId: "tenant-1",
      companyName: "Çelik Isı Sistemleri",
    });
    const first = service.items()[0];
    service.updateItem(first.id, "description", "Vana");

    const snapshot = service.createSnapshot();
    expect(snapshot.company.name).toBe("Çelik Isı Sistemleri");
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0].order).toBe(1);
  });

  it("farklı satırlardaki uyumlu para hücrelerini birlikte toplamalı", () => {
    service.addItem();
    service.addItem();
    const [first, second] = service.items();
    service.updateItem(first.id, "materialUnitPrice", 12.5);
    service.updateItem(second.id, "quantity", 2);
    service.updateItem(second.id, "laborUnitPrice", 8);
    service.toggleCellSelectionMode();

    service.selectNumericCell(first, "materialUnitPrice");
    service.selectNumericCell(service.items()[1], "laborPrice");

    expect(service.selectedCellSummary()).toEqual({
      count: 2,
      sum: 28.5,
      kind: "currency",
      ready: true,
    });
  });

  it("miktar hücrelerinde farklı birimleri aynı toplama dahil etmemeli", () => {
    service.addItem();
    service.addItem();
    const [first, second] = service.items();
    service.updateItem(second.id, "unit", "METRE");
    service.toggleCellSelectionMode();

    service.selectNumericCell(first, "quantity");
    service.selectNumericCell(service.items()[1], "quantity");

    expect(service.selectedCellSummary().count).toBe(1);
    expect(service.cellSelectionMessage()).toContain("aynı birimdeki");
  });

  it("panel genişliğini masaüstü sınırları içinde ayarlamalı", () => {
    service.setPanelWidth(780, 1920);
    expect(service.panelWidth()).toBe(780);

    service.setPanelWidth(100, 1920);
    expect(service.panelWidth()).toBe(420);

    service.setPanelWidth(1500, 1366);
    expect(service.panelWidth()).toBe(920);
  });
});
