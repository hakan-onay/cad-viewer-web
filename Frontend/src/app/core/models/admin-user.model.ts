export type AdminUserRole = "COMPANY_ADMIN" | "COMPANY_USER";

export interface AdminUser {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  phone: string;
  companyId: string;
  role: AdminUserRole;
  isActive: boolean;
  /** Geçici şifre atanmış, kullanıcı henüz kendi şifresini belirlememiş. */
  mustChangePassword: boolean;
  createdAt: string;
}

/**
 * Kullanıcı oluşturma ve geçici şifre atama sonucu.
 *
 * temporaryPassword sunucudan yalnızca bu tek yanıtta açık metin gelir;
 * veritabanında sadece Argon2 özeti tutulur. Ekran kapatıldığında şifre
 * bir daha hiçbir yerden okunamaz.
 */
export interface AdminUserCredential {
  user: AdminUser;
  temporaryPassword: string;
}
