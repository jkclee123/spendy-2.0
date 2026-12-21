// The Edge Function tests stub Deno and both npm: imports before loading the handler.
declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

declare module "npm:@supabase/supabase-js@2.120.0" {
  export { createClient, type SupabaseClient } from "@supabase/supabase-js";
}

declare module "npm:web-push@3.6.7" {
  export { default } from "web-push";
}
