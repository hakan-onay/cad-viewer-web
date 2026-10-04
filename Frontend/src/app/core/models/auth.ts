export interface AuthenticatedUser {
  id: string;
  fullName: string;
  username: string;
  role: string;
  mustChangePassword?: boolean;
}

export interface AuthenticatedCompany {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  taxOffice?: string | null;
  taxNumber?: string | null;
  logoUrl?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  accessTokenExpiresAt: string;
  user: AuthenticatedUser;
  company: AuthenticatedCompany;
}

export interface IdentityResponse {
  user: AuthenticatedUser;
  company: AuthenticatedCompany;
}

export interface LoginPayload {
  username: string;
  password: string;
  captchaToken?: string;
}
