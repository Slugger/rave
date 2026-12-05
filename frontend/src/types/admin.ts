/** A user as GET /api/admin/users lists them (times are Unix seconds). */
export interface AdminUser {
  login: string;
  isAdmin: boolean;
  disabled: boolean;
  disabledAt: number | null;
  createdAt: number | null;
  createdBy: string | null;
  lastLoginAt: number | null;
  mustChangePassword: boolean;
  /** Bytes of Rave's own data for the user; null when they have none yet. */
  dataBytes: number | null;
  /** Two-step verification enrolled; null when it could not be read. */
  totp: boolean | null;
}

/** One entry of GET /api/admin/log. */
export interface AdminLogEntry {
  id: number;
  at: number;
  admin: string;
  action: string;
  target: string | null;
  detail: string | null;
}

/** A one-time password, returned once by add and reset. */
export interface OneTimePassword {
  login: string;
  password: string;
}
