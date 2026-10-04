import { computed, Injectable, signal } from "@angular/core";

import type {
  AuthenticatedCompanyContext,
  CompanyProfile,
} from "../models/material-estimate";

const PENDING_COMPANY: CompanyProfile = {
  id: "pending-backend-company",
  name: "ŞİRKET BİLGİSİ",
  address: "Şirket adresi üyelik kaydından otomatik gelecektir.",
  phone: "",
  email: "",
  logoUrl: null,
};

/**
 * Raporlardaki şirket kimliğinin tek kaynağıdır. Malzeme panelinde şirket adı
 * için düzenleme alanı bulunmaz. Backend hazır olduğunda oturum/JWT cevabı
 * yalnızca `hydrateFromAuthenticatedUser` üzerinden bu bağlamı doldurur.
 */
@Injectable({
  providedIn: "root",
})
export class CompanyContextService {
  private readonly profileState = signal<CompanyProfile>({
    ...PENDING_COMPANY,
  });

  readonly profile = this.profileState.asReadonly();
  readonly companyName = computed(() => this.profileState().name);
  readonly isBackendCompanyLoaded = computed(
    () => this.profileState().id !== PENDING_COMPANY.id,
  );

  hydrateFromAuthenticatedUser(context: AuthenticatedCompanyContext): void {
    const companyName = context.companyName.trim();

    if (!context.companyId.trim() || !companyName) {
      throw new Error("Oturum şirket bilgisi eksik.");
    }

    this.profileState.set({
      id: context.companyId,
      name: companyName,
      address: context.address?.trim() ?? "",
      phone: context.phone?.trim() ?? "",
      email: context.email?.trim() ?? "",
      taxOffice: context.taxOffice?.trim(),
      taxNumber: context.taxNumber?.trim(),
      logoUrl: context.logoUrl ?? null,
    });
  }

  setLogoUrl(logoUrl: string | null): void {
    this.profileState.update((profile) => ({ ...profile, logoUrl }));
  }

  clearAuthenticatedCompany(): void {
    this.profileState.set({ ...PENDING_COMPANY });
  }
}
