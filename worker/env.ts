export interface Env {
  DB: D1Database;
  EVENTS: DurableObjectNamespace;
  ASSETS: Fetcher;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  OWNER_EMAIL: string;
  TOKEN_ENCRYPTION_KEY: string;
  WEB_PUSH_PUBLIC_KEY: string;
  WEB_PUSH_PRIVATE_KEY: string;
  WEB_PUSH_SUBJECT: string;
  APP_ORIGIN?: string;
}
