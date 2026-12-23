BEGIN;

DROP FUNCTION public.get_chart_overview(uuid, integer, integer, boolean, integer, integer, uuid);
DROP FUNCTION public.get_monthly_income_expense_trend(uuid, integer, uuid);
DROP FUNCTION public.list_transaction_years(uuid);

CREATE FUNCTION public.get_chart_overview(
  p_user_id uuid,
  p_ratio_year integer DEFAULT NULL,
  p_ratio_month integer DEFAULT NULL,
  p_all_time boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_current record;
  v_first record;
  v_start_year integer;
  v_end_year integer;
  v_start_month integer;
  v_end_month integer;
  v_annual jsonb;
BEGIN
  PERFORM public.assert_caller_is(p_user_id);
  SELECT * INTO v_current FROM public.get_current_user_yearmonth(p_user_id);
  IF v_current.year IS NULL THEN
    RAISE EXCEPTION 'Account unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_first FROM public.get_earliest_aggregate_yearmonth(p_user_id);

  IF p_all_time THEN
    v_start_year := COALESCE(v_first.year, v_current.year);
    v_start_month := COALESCE(v_first.month, 1);
    v_end_year := v_current.year;
    v_end_month := v_current.month;
  ELSIF p_ratio_year IS NOT NULL THEN
    v_start_year := p_ratio_year;
    v_end_year := p_ratio_year;
    v_start_month := COALESCE(p_ratio_month, 1);
    v_end_month := COALESCE(p_ratio_month, 12);
  ELSE
    v_start_year := v_current.year;
    v_end_year := v_current.year;
    v_start_month := v_current.month;
    v_end_month := v_current.month;
  END IF;

  SELECT COALESCE(jsonb_agg(t ORDER BY t.year, t.type, t.category_id), '[]') INTO v_annual
  FROM (
    SELECT a.year, a.category_id, a.type, SUM(a.amount) AS total
    FROM public.aggregates a
    WHERE a.user_id = p_user_id AND (a.year, a.month) <= (v_current.year, v_current.month)
    GROUP BY a.year, a.category_id, a.type
  ) t;

  RETURN jsonb_build_object(
    'current', to_jsonb(v_current),
    'earliest', CASE WHEN v_first.year IS NOT NULL THEN to_jsonb(v_first) END,
    'expenses', (SELECT COALESCE(jsonb_agg(e), '[]') FROM public.get_expenses_by_category(
      p_user_id, v_start_year, v_start_month, v_end_year, v_end_month) e),
    'income', (SELECT COALESCE(jsonb_agg(i), '[]') FROM public.get_income_by_category(
      p_user_id, v_start_year, v_start_month, v_end_year, v_end_month) i),
    'annual', v_annual
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_chart_overview(uuid, integer, integer, boolean)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_chart_overview(uuid, integer, integer, boolean)
  TO authenticated;

COMMIT;
