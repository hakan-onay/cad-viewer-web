export interface AdminCompany {
  id: string;
  name: string;
  taxNumber: string;
  taxOffice: string;
  phone: string;
  email: string;
  address: string;
  logoUrl: string | null;
  isActive: boolean;
  createdAt: string;
}
