BEGIN;

SET LOCAL lock_timeout = '5s';
LOCK TABLE public.users, public.user_categories, public.transactions, public.aggregates
  IN SHARE ROW EXCLUSIVE MODE;

-- Account revocation must apply to data access, not just the browser UI.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'transactions', 'user_categories', 'aggregates', 'push_subscriptions']
  LOOP
    EXECUTE format(
      'CREATE POLICY require_allowlisted_email ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
        USING ((SELECT public.is_email_allowed(auth.jwt()->>''email'')))
        WITH CHECK ((SELECT public.is_email_allowed(auth.jwt()->>''email'')))', t);
  END LOOP;
END;
$$;

REVOKE UPDATE ON public.users FROM PUBLIC, anon, authenticated;
GRANT UPDATE (lang) ON public.users TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.aggregates FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.recompute_category_aggregate(uuid, integer, integer, uuid, text, integer)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.rotate_api_token()
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_token text;
BEGIN
  -- This check is bound to the request's verified JWT, not profile fields.
  IF auth.uid() IS NULL OR NOT public.is_email_allowed(auth.jwt()->>'email') THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.users
  SET api_token = rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=')
  WHERE id = auth.uid()
  RETURNING api_token INTO v_token;
  RETURN v_token;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rotate_api_token() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_api_token() TO authenticated;

-- Aggregate category IDs are maintained by transaction triggers, including
-- during the transactions FK's ON DELETE SET NULL. A second FK action on the
-- aggregates would interfere with this and can collide with the NULL bucket.
ALTER TABLE public.aggregates DROP CONSTRAINT aggregates_category_id_fkey;
DROP INDEX public.idx_aggregates_category_id;
DELETE FROM public.aggregates;
ALTER TABLE public.aggregates ADD CONSTRAINT aggregates_bucket_key
  UNIQUE NULLS NOT DISTINCT (user_id, year, month, category_id, type);

CREATE FUNCTION public.transaction_local_time(p_created_at bigint, p_offset integer)
RETURNS timestamp
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT (to_timestamp(p_created_at / 1000.0) AT TIME ZONE 'UTC') +
    make_interval(mins => COALESCE(p_offset, 0));
$$;

-- Rebuild once from the source of truth, rather than deduplicating stale totals.
-- A zero legacy offset was also the shortcut default; let the first web entry
-- confirm it. NULL continues to mean UTC until that happens.
UPDATE public.users u SET
  timezone_offset_minutes = NULLIF(timezone_offset_minutes, 0),
  earliest_transaction_date = (
    SELECT t.created_at FROM public.transactions t
    WHERE t.user_id = u.id ORDER BY t.created_at LIMIT 1
  );

INSERT INTO public.aggregates (user_id, year, month, category_id, type, amount, count, created_at)
SELECT t.user_id, EXTRACT(YEAR FROM local_time)::integer, EXTRACT(MONTH FROM local_time)::integer,
  t.category_id, t.type, SUM(t.amount), COUNT(*)::integer, (EXTRACT(EPOCH FROM now()) * 1000)::bigint
FROM public.transactions t JOIN public.users u ON u.id = t.user_id
CROSS JOIN LATERAL public.transaction_local_time(t.created_at, u.timezone_offset_minutes) local_time
GROUP BY 1, 2, 3, 4, 5;

CREATE FUNCTION public.apply_aggregate_delta(p_tx public.transactions, p_offset integer, p_delta integer)
RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  v_time timestamp := public.transaction_local_time(p_tx.created_at, p_offset);
  v_year integer := EXTRACT(YEAR FROM v_time);
  v_month integer := EXTRACT(MONTH FROM v_time);
  v_count integer;
BEGIN
  IF p_delta = 1 THEN
    INSERT INTO public.aggregates AS a (user_id, year, month, category_id, type, amount, count, created_at)
    VALUES (p_tx.user_id, v_year, v_month, p_tx.category_id, p_tx.type, p_tx.amount, 1,
      (EXTRACT(EPOCH FROM now()) * 1000)::bigint)
    ON CONFLICT ON CONSTRAINT aggregates_bucket_key
      DO UPDATE SET amount = a.amount + EXCLUDED.amount, count = a.count + 1;
  ELSE
    UPDATE public.aggregates SET amount = amount - p_tx.amount, count = count - 1
    WHERE user_id = p_tx.user_id AND year = v_year AND month = v_month
      AND category_id IS NOT DISTINCT FROM p_tx.category_id AND type = p_tx.type
    RETURNING count INTO v_count;
    IF v_count = 0 THEN
      DELETE FROM public.aggregates
      WHERE user_id = p_tx.user_id AND year = v_year AND month = v_month
        AND category_id IS NOT DISTINCT FROM p_tx.category_id AND type = p_tx.type;
    END IF;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.apply_aggregate_delta(public.transactions, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;

-- Realtime DELETE events cannot reliably be filtered by user. Publish a
-- user-scoped revision instead, with no financial data in the event.
CREATE TABLE public.transaction_revisions (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  revision bigint NOT NULL
);
ALTER TABLE public.transaction_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.transaction_revisions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.transaction_revisions TO authenticated;
CREATE POLICY transaction_revisions_read_own ON public.transaction_revisions FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()) AND (select public.is_email_allowed(auth.jwt()->>'email')));
ALTER PUBLICATION supabase_realtime ADD TABLE public.transaction_revisions;

CREATE FUNCTION public.maintain_transaction_summary()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  v_offset integer;
  v_earliest bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'Transaction owner is immutable' USING ERRCODE = '23514';
  END IF;
  -- Serialize changes for this account, including timezone initialization.
  SELECT timezone_offset_minutes INTO v_offset FROM public.users WHERE id = v_user FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF; -- Account deletion cascades both tables.
  IF TG_OP <> 'UPDATE' OR (NEW.created_at, NEW.category_id, NEW.type, NEW.amount)
    IS DISTINCT FROM (OLD.created_at, OLD.category_id, OLD.type, OLD.amount) THEN
    IF TG_OP <> 'INSERT' THEN PERFORM public.apply_aggregate_delta(OLD, v_offset, -1); END IF;
    IF TG_OP <> 'DELETE' THEN PERFORM public.apply_aggregate_delta(NEW, v_offset, 1); END IF;
  END IF;

  IF TG_OP <> 'UPDATE' OR OLD.created_at <> NEW.created_at THEN
    SELECT created_at INTO v_earliest FROM public.transactions
    WHERE user_id = v_user ORDER BY created_at LIMIT 1;
    UPDATE public.users SET earliest_transaction_date = v_earliest
    WHERE id = v_user AND earliest_transaction_date IS DISTINCT FROM v_earliest;
  END IF;
  INSERT INTO public.transaction_revisions AS r (user_id, revision) VALUES (v_user, 1)
  ON CONFLICT (user_id) DO UPDATE SET revision = r.revision + 1;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.maintain_transaction_summary() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER maintain_transaction_summary
AFTER INSERT OR UPDATE OR DELETE ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.maintain_transaction_summary();

CREATE OR REPLACE FUNCTION public.detach_incompatible_category_transactions()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF OLD.type IS DISTINCT FROM NEW.type OR OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    UPDATE public.transactions SET category_id = NULL
    WHERE category_id = NEW.id AND (type <> NEW.type OR user_id <> NEW.user_id);
  END IF;
  RETURN NEW;
END;
$$;

-- An explicitly supplied browser offset initializes the account once. Keep
-- the existing write RPC signatures so installed clients continue to work.
CREATE FUNCTION public.initialize_transaction_timezone(p_offset integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL OR NOT public.is_email_allowed(auth.jwt()->>'email') THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_offset IS NULL OR p_offset NOT BETWEEN -720 AND 840 THEN RETURN; END IF;
  UPDATE public.users SET timezone_offset_minutes = p_offset
  WHERE id = v_user AND timezone_offset_minutes IS NULL;
  IF NOT FOUND OR p_offset = 0 THEN RETURN; END IF;

  DELETE FROM public.aggregates WHERE user_id = v_user;
  INSERT INTO public.aggregates (user_id, year, month, category_id, type, amount, count, created_at)
  SELECT v_user, EXTRACT(YEAR FROM local_time)::integer, EXTRACT(MONTH FROM local_time)::integer,
    t.category_id, t.type, SUM(t.amount), COUNT(*)::integer, (EXTRACT(EPOCH FROM now()) * 1000)::bigint
  FROM public.transactions t
  CROSS JOIN LATERAL public.transaction_local_time(t.created_at, p_offset) local_time
  WHERE t.user_id = v_user GROUP BY 2, 3, 4, 5;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.initialize_transaction_timezone(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.initialize_transaction_timezone(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_transaction_from_web(
  p_user_id uuid, p_amount numeric, p_name text, p_category_id uuid,
  p_type text, p_created_at bigint, p_timezone_offset integer DEFAULT 0
)
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.assert_caller_is(p_user_id);
  INSERT INTO public.transactions (user_id, amount, name, category_id, type, created_at)
  VALUES (p_user_id, p_amount, p_name, p_category_id, p_type, p_created_at)
  RETURNING id INTO v_id;
  IF current_user = 'authenticated' THEN
    PERFORM public.initialize_transaction_timezone(p_timezone_offset);
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_transaction(
  p_id uuid, p_user_id uuid, p_amount numeric, p_name text, p_category_id uuid,
  p_type text, p_created_at bigint, p_timezone_offset integer DEFAULT 0
)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.assert_caller_is(p_user_id);
  UPDATE public.transactions SET amount = p_amount, name = p_name,
    category_id = p_category_id, type = p_type, created_at = p_created_at
  WHERE id = p_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaction not found'; END IF;
  IF current_user = 'authenticated' THEN
    PERFORM public.initialize_transaction_timezone(p_timezone_offset);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_transaction(
  p_id uuid, p_user_id uuid, p_timezone_offset integer DEFAULT 0
)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.assert_caller_is(p_user_id);
  DELETE FROM public.transactions WHERE id = p_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaction not found'; END IF;
END;
$$;

DROP INDEX public.idx_users_api_token;
DROP INDEX public.idx_allowed_emails_normalized_email;
CREATE INDEX idx_transactions_user_created_id ON public.transactions (user_id, created_at DESC, id DESC);
DROP INDEX public.idx_transactions_user_id_created_at;

CREATE FUNCTION public.list_transaction_years(p_user_id uuid)
RETURNS SETOF integer
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT DISTINCT year FROM public.aggregates WHERE user_id = p_user_id ORDER BY year;
$$;
CREATE FUNCTION public.get_income_total(
  p_user_id uuid, p_start_year integer, p_start_month integer, p_end_year integer, p_end_month integer
)
RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT COALESCE(SUM(amount), 0) FROM public.aggregates
  WHERE user_id = p_user_id AND type = 'income'
    AND (year, month) BETWEEN (p_start_year, p_start_month) AND (p_end_year, p_end_month);
$$;
REVOKE EXECUTE ON FUNCTION public.list_transaction_years(uuid),
  public.get_income_total(uuid, integer, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_transaction_years(uuid),
  public.get_income_total(uuid, integer, integer, integer, integer) TO authenticated;

-- Keep existing shortcut tokens, but use a single counter per account regardless
-- of token rotation. The old Edge Function can still use its old table until
-- the new function has been deployed.
CREATE TABLE public.shortcut_rate_limits (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  window_start bigint NOT NULL,
  request_count integer NOT NULL
);
ALTER TABLE public.shortcut_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shortcut_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.shortcut_rate_limits TO service_role;

CREATE FUNCTION public.authorize_shortcut_request(p_token text)
RETURNS TABLE(user_id uuid, lang text, request_count integer, window_start bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user uuid;
  v_lang text;
  v_now bigint := (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint;
BEGIN
  SELECT u.id, u.lang INTO v_user, v_lang
  FROM public.users u
  JOIN auth.users a ON a.id = u.id
  JOIN public.allowed_emails e ON e.normalized_email = lower(trim(a.email))
  WHERE u.api_token = p_token AND p_token ~ '^[A-Za-z0-9+/_-]{43}=?$';
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
  INSERT INTO public.shortcut_rate_limits AS r VALUES (v_user, v_now, 1)
  ON CONFLICT ON CONSTRAINT shortcut_rate_limits_pkey DO UPDATE SET
    request_count = CASE WHEN r.window_start <= v_now - 60000 THEN 1 ELSE least(61, r.request_count + 1) END,
    window_start = CASE WHEN r.window_start <= v_now - 60000 THEN v_now ELSE r.window_start END
  RETURNING r.user_id, v_lang, r.request_count, r.window_start;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.authorize_shortcut_request(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_shortcut_request(text) TO service_role;

CREATE FUNCTION public.create_shortcut_transaction(
  p_user_id uuid, p_amount numeric, p_name text, p_category text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE v_category uuid;
BEGIN
  IF p_amount IS NULL OR NOT (p_amount > 0 AND p_amount <= 1000000000)
    OR char_length(p_name) > 200 OR p_category IS NULL
    OR char_length(trim(p_category)) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid transaction input' USING ERRCODE = '22023';
  END IF;
  v_category := public.find_category_by_name(p_user_id, p_category);
  IF v_category IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('shortcut-category:' || p_user_id::text, 0));
    v_category := public.find_category_by_name(p_user_id, p_category);
    IF v_category IS NULL THEN
      IF (SELECT count(*) FROM public.user_categories WHERE user_id = p_user_id) >= 250 THEN
        RAISE EXCEPTION 'Category limit reached' USING ERRCODE = '23514';
      END IF;
      INSERT INTO public.user_categories (user_id, emoji, en_name, zh_name, created_at)
      VALUES (p_user_id, '❓', p_category, p_category, (EXTRACT(EPOCH FROM now()) * 1000)::bigint)
      RETURNING id INTO v_category;
    END IF;
  END IF;
  RETURN public.create_transaction_from_web(
    p_user_id, p_amount, p_name, v_category, 'expense',
    (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint, NULL
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_shortcut_transaction(uuid, numeric, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_shortcut_transaction(uuid, numeric, text, text) TO service_role;
GRANT INSERT ON public.user_categories TO service_role;

COMMIT;
