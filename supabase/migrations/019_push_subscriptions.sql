BEGIN;

CREATE TABLE public.push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 2048),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth_key text NOT NULL CHECK (auth_key ~ '^[A-Za-z0-9_-]{22}$'),
  device_language text NOT NULL CHECK (device_language IN ('en', 'zh-HK'))
);

CREATE INDEX idx_push_subscriptions_user_id ON public.push_subscriptions(user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT SELECT, DELETE ON public.push_subscriptions TO service_role;

CREATE POLICY push_subscriptions_own ON public.push_subscriptions
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

COMMIT;
