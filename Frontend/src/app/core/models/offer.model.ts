import type {
  MaterialEstimateHeader,
  MaterialEstimateItem,
} from "./material-estimate";


export interface SponsorLogo {
  id: string;
  displayName: string;
  sortOrder: number;
  imageUrl: string;
  dataUrl?: string | null;
}

export interface OfferSummary {
  id: string;
  offerNumber: string;
  subject: string;
  related: string;
  offerDate: string;
  itemCount: number;
  grandTotal: number;
  sourceProjectId?: string | null;
  sourceProjectName?: string | null;
  createdBy: string;
  updatedAt: string;
}

export interface OfferDetail {
  id: string;
  offerNumber: string;
  materialEstimate: {
    header: MaterialEstimateHeader;
    items: MaterialEstimateItem[];
  };
  sponsors: SponsorLogo[];
  sourceProjectId?: string | null;
  sourceRevisionNumber?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface OfferSavePayload {
  materialEstimate: {
    header: MaterialEstimateHeader;
    items: MaterialEstimateItem[];
  };
  sponsorIds: string[];
  sourceProjectId?: string | null;
  sourceRevisionNumber?: number | null;
}
