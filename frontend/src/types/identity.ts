export interface Identity {
  id: number;
  display_name: string;
  email: string;
  signature_html: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  /** How mail from this identity is sent; null: Rave's default server. Never holds a password. */
  smtp?: IdentitySmtp | null;
}

export type IdentitySmtpMode = "default" | "account" | "custom";

export interface IdentitySmtp {
  mode: Exclude<IdentitySmtpMode, "default">;
  account_id: number | null;
  host: string;
  port: number;
  security: "tls" | "starttls";
  username: string;
  has_password: boolean;
}

/** What the Send through form saves; a missing password keeps the stored one. */
export interface IdentitySmtpInput {
  mode: IdentitySmtpMode;
  account_id?: number | null;
  host?: string;
  port?: number;
  security?: "tls" | "starttls";
  username?: string;
  password?: string;
}

export interface CreateIdentityRequest {
  email: string;
  display_name?: string;
  signature_html?: string;
  is_default?: boolean;
}

export interface UpdateIdentityRequest {
  email?: string;
  display_name?: string;
  signature_html?: string;
  is_default?: boolean;
}
