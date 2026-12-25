-- Run with psql on the source database, after applying the original 022 migration.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT json_build_object(
 'version', 1,
 'users', (SELECT coalesce(json_agg(r),'[]') FROM (
   SELECT u.id, (SELECT i.provider_id FROM auth.identities i WHERE i.user_id=u.id AND i.provider='google') google_sub,
     lower(trim(a.email)) email,u.name,u.image,u.lang,u.created_at,u.timezone_offset_minutes,u.api_token
   FROM public.users u LEFT JOIN auth.users a ON a.id=u.id
 ) r),
 'allowed_emails', (SELECT coalesce(json_agg(r),'[]') FROM (SELECT normalized_email FROM public.allowed_emails) r),
 'user_categories', (SELECT coalesce(json_agg(r),'[]') FROM public.user_categories r),
 'transactions', (SELECT coalesce(json_agg(r),'[]') FROM (
    SELECT id,user_id,name,category_id,amount::text,type,created_at FROM public.transactions
 ) r),
 'aggregates', (SELECT coalesce(json_agg(r),'[]') FROM (
    SELECT user_id,year,month,category_id,type,amount::text,count FROM public.aggregates
 ) r),
 'shortcut_rate_limits', (SELECT coalesce(json_agg(r),'[]') FROM public.shortcut_rate_limits r),
 'push_subscriptions', (SELECT coalesce(json_agg(r),'[]') FROM public.push_subscriptions r)
);
COMMIT;
