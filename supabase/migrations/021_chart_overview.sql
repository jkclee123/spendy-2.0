BEGIN;

-- Resolve the account calendar and both cards in one request, including deep links.
CREATE FUNCTION public.get_chart_overview(
  p_user_id uuid,
  p_ratio_year integer DEFAULT NULL,
  p_ratio_month integer DEFAULT NULL,
  p_all_time boolean DEFAULT false,
  p_trend_year integer DEFAULT NULL,
  p_comparison_year integer DEFAULT NULL,
  p_category_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_current record;
  v_first record;
  v_year integer;
  v_start_year integer;
  v_end_year integer;
  v_start_month integer;
  v_end_month integer;
  v_trend jsonb;
  v_comparison jsonb := '[]';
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

  v_year := COALESCE(p_trend_year, v_current.year);
  SELECT COALESCE(jsonb_agg(t), '[]') INTO v_trend
    FROM public.get_monthly_income_expense_trend(p_user_id, v_year, p_category_id) t;
  IF p_comparison_year = v_year THEN
    v_comparison := v_trend;
  ELSIF p_comparison_year IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(t), '[]') INTO v_comparison
      FROM public.get_monthly_income_expense_trend(p_user_id, p_comparison_year, p_category_id) t;
  END IF;

  RETURN jsonb_build_object(
    'current', to_jsonb(v_current),
    'earliest', CASE WHEN v_first.year IS NOT NULL THEN to_jsonb(v_first) END,
    'earliestTransactionDate', (SELECT earliest_transaction_date FROM public.users WHERE id = p_user_id),
    'years', ARRAY(SELECT public.list_transaction_years(p_user_id)),
    'expenses', (SELECT COALESCE(jsonb_agg(e), '[]') FROM public.get_expenses_by_category(
      p_user_id, v_start_year, v_start_month, v_end_year, v_end_month) e),
    'income', (SELECT COALESCE(jsonb_agg(i), '[]') FROM public.get_income_by_category(
      p_user_id, v_start_year, v_start_month, v_end_year, v_end_month) i),
    'trend', v_trend,
    'comparison', v_comparison
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_chart_overview(uuid, integer, integer, boolean, integer, integer, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_chart_overview(uuid, integer, integer, boolean, integer, integer, uuid)
  TO authenticated;

COMMIT;
