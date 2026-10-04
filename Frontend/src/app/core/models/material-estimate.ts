export type MaterialUnit =
  "ADET" | "METRE" | "KG" | "M²" | "M³" | "LİTRE" | "TAKIM" | "PAKET";

export interface CompanyProfile {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  taxOffice?: string;
  taxNumber?: string;
  logoUrl?: string | null;
  sponsorLogoUrls?: string[];
}

/** JWT/oturum cevabından uygulamaya aktarılacak tenant bilgisi. */
export interface AuthenticatedCompanyContext {
  companyId: string;
  companyName: string;
  address?: string;
  phone?: string;
  email?: string;
  taxOffice?: string;
  taxNumber?: string;
  logoUrl?: string | null;
}

export interface MaterialEstimateHeader {
  subject: string;
  related: string;
  address: string;
  date: string;
  sectionTitle: string;
  note: string;
  vatRate: number;
}

export interface MaterialEstimateItem {
  id: string;
  order: number;
  selected: boolean;
  description: string;
  unit: MaterialUnit;
  quantity: number;
  brand: string;
  materialUnitPrice: number;
  laborUnitPrice: number;
}

export interface MaterialEstimateTotals {
  selectedItemCount: number;
  materialSubtotal: number;
  laborSubtotal: number;
  subtotal: number;
  vatAmount: number;
  grandTotal: number;
}

export interface MaterialEstimateSnapshot {
  company: CompanyProfile;
  header: MaterialEstimateHeader;
  items: MaterialEstimateItem[];
  totals: MaterialEstimateTotals;
  exportedAt: string;
}
