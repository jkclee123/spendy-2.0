import { prepareImport, type Snapshot } from "../../scripts/migrate";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import type { ChartOverview } from "@/lib/services/aggregates";
import { postgresTest as it } from "./postgres";

it("enforces RLS, rate limits and transaction summary integrity in PostgreSQL", async () => {
  const dir = mkdtempSync(join(tmpdir(), "spendy-security-pg-"));
  const dataDir = join(dir, "data");
  let started = false;
  const args = [
    "-h",
    dir,
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-X",
    "-A",
    "-t",
    "-v",
    "ON_ERROR_STOP=1",
  ];
  const sql = (input: string) =>
    execFileSync("psql", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  const concurrentSql = (input: string) =>
    new Promise<string>((resolve, reject) => {
      execFile("psql", [...args, "-c", input], (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout.trim());
      });
    });
  const user = "00000000-0000-0000-0000-000000000001";
  const other = "00000000-0000-0000-0000-000000000002";
  const category = "00000000-0000-0000-0000-000000000003";
  const auth = `SET ROLE authenticated; SET request.jwt.claims='{"role":"authenticated","sub":"${user}","email":"a@test"}';`;
  const run = (input: string) =>
    sql(auth + input)
      .split("\n")
      .at(-1);
  const create = (id = user, cat = "NULL", time = 1769889600000) =>
    `SELECT public.create_transaction_from_web('${id}',10,'Pay',${cat},'income',${time},480);`;
  try {
    execFileSync("initdb", ["-D", dataDir, "-U", "postgres", "-A", "trust", "--no-locale"], {
      stdio: "pipe",
    });
    execFileSync(
      "pg_ctl",
      [
        "-D",
        dataDir,
        "-l",
        join(dir, "server.log"),
        "-o",
        `-F -k ${dir} -h '' -c wal_level=logical`,
        "-w",
        "start",
      ],
      { stdio: "pipe" }
    );
    started = true;
    sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth; CREATE SCHEMA extensions;
      CREATE PUBLICATION supabase_realtime;
      CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
      CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb DEFAULT '{}');
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT NULLIF(current_setting('request.jwt.claims',true),'')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;`);
    for (const name of [
      "001_initial_schema.sql",
      "002_rls_policies.sql",
      "003_rpc_functions.sql",
      "004_aggregate_queries.sql",
      "005_auth_trigger.sql",
      "008_recompute_aggregate_for_user.sql",
      "009_secure_definer_functions.sql",
      "011_email_allowlist.sql",
      "012_income_by_name.sql",
      "013_rpc_caller_guard.sql",
      "014_rpc_execute_permissions.sql",
      "015_income_categories.sql",
      "016_income_category_chart.sql",
      "017_invoker_rpc_security.sql",
    ]) {
      // Match Supabase's default table grants before tightening allowlist access.
      if (name === "017_invoker_rpc_security.sql") {
        sql("GRANT ALL ON public.allowed_emails TO anon, authenticated;");
      }
      sql(readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8"));
    }
    sql(`INSERT INTO public.allowed_emails(email,normalized_email) VALUES ('a@test','a@test'),('b@test','b@test');
      INSERT INTO auth.users(id,email) VALUES ('${user}','a@test'),('${other}','b@test');
      INSERT INTO public.user_categories(id,user_id,emoji,en_name,type,created_at)
      VALUES ('${category}','${other}','$','Pay','income',1);`);
    // Signup's owner-executed trigger must still reject unlisted users.
    expect(() =>
      sql(`INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),'blocked@test');`)
    ).toThrow();
    expect(run("SELECT public.is_email_allowed(' A@TEST ');")).toBe("t");
    expect(run("SELECT public.is_email_allowed('b@test');")).toBe("f");
    expect(() => sql("SET ROLE anon; SELECT public.is_email_allowed('a@test');")).toThrow();
    expect(() => run("SELECT email FROM public.allowed_emails;")).toThrow();
    expect(() => run(create(other))).toThrow();
    expect(() => run(create(user, `'${category}'`))).toThrow();
    const tx = run(create());
    expect(sql(`SELECT month,amount,count FROM public.aggregates WHERE user_id='${user}';`)).toBe(
      "2|10|1"
    );
    run(
      `SELECT public.update_transaction('${tx}','${user}',25,'Pay',NULL,'income',1772308800000,480);`
    );
    expect(sql(`SELECT month,amount,count FROM public.aggregates WHERE user_id='${user}';`)).toBe(
      "3|25|1"
    );
    expect(run(`SELECT total FROM public.get_income_by_name('${user}',2026,1,2026,12);`)).toBe(
      "25"
    );
    expect(
      run(`SELECT income FROM public.get_monthly_income_expense_trend('${user}',2026,NULL);`)
    ).toBe("25");
    expect(run(`SELECT month FROM public.get_earliest_aggregate_yearmonth('${user}');`)).toBe("3");
    expect(run(`SELECT count(*) FROM public.get_current_user_yearmonth('${user}');`)).toBe("1");
    expect(
      run(`SELECT count(*) FROM public.get_expenses_by_category('${user}',2026,1,2026,12);`)
    ).toBe("0");
    expect(run(`SELECT public.find_category_by_name('${user}','Restaurant') IS NOT NULL;`)).toBe(
      "t"
    );
    expect(run(`SELECT total FROM public.get_income_by_category('${user}',2026,1,2026,12);`)).toBe(
      "25"
    );
    expect(() => run(`SELECT public.get_income_by_category('${other}',2026,1,2026,12);`)).toThrow();
    expect(() => run(`SELECT public.get_income_by_name('${other}',2026,1,2026,12);`)).toThrow();
    expect(() =>
      run(`SELECT public.recompute_category_aggregate('${other}',2026,2,NULL,'income',0);`)
    ).toThrow();
    expect(() =>
      run(`SELECT public.update_transaction('${tx}','${other}',1,'',NULL,'income',1,0);`)
    ).toThrow();
    expect(() => run(`SELECT public.delete_transaction('${tx}','${other}',0);`)).toThrow();
    run(`SELECT public.delete_transaction('${tx}','${user}',480);`);
    expect(sql(`SELECT count(*) FROM public.aggregates WHERE user_id='${user}';`)).toBe("0");
    sql(`SET ROLE service_role; SET request.jwt.claims='{"role":"service_role"}';` + create(other));
    expect(sql(`SELECT count(*) FROM public.transactions WHERE user_id='${other}';`)).toBe("1");
    expect(run(`SELECT count(*) FROM public.transactions WHERE user_id='${other}';`)).toBe("0");
    // Equivalent to the advisor's execution exposure check for public definers.
    expect(
      sql(`SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.prosecdef AND
      (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE'));`)
    ).toBe("0");

    function migrate(name: string) {
      sql(readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8"));
    }
    migrate("018_remove_redundant_indexes.sql");
    migrate("019_push_subscriptions.sql");
    // Legacy shortcut wrote offset zero and may already have duplicate totals.
    const service = `SET ROLE service_role; SET request.jwt.claims='{"role":"service_role"}';`;
    sql(
      service +
        `SELECT public.create_transaction_from_web('${user}',8,'Shortcut',NULL,'expense',1769889600000,0);`
    );
    sql(`UPDATE public.users SET timezone_offset_minutes=0 WHERE id='${user}';
      INSERT INTO public.aggregates(user_id,year,month,category_id,type,amount,count,created_at)
      SELECT user_id,year,month,category_id,type,amount,count,created_at FROM public.aggregates;`);
    migrate("020_transaction_integrity.sql");
    migrate("021_chart_overview.sql");
    migrate("022_annual_chart_overview.sql");
    expect(() => run(`SELECT public.get_chart_overview('${other}');`)).toThrow();
    expect(() => sql(`SET ROLE anon; SELECT public.get_chart_overview('${user}');`)).toThrow();
    expect(() => sql(service + `SELECT public.get_chart_overview('${user}');`)).toThrow();
    expect(
      sql(`SELECT
        to_regprocedure('public.get_chart_overview(uuid,integer,integer,boolean,integer,integer,uuid)') IS NULL,
        to_regprocedure('public.get_monthly_income_expense_trend(uuid,integer,uuid)') IS NULL,
        to_regprocedure('public.list_transaction_years(uuid)') IS NULL;`)
    ).toBe("t|t|t");
    const overview = (args = "") =>
      JSON.parse(run(`SELECT public.get_chart_overview('${user}'${args});`)!) as ChartOverview;
    expect(overview(", 2026, 1")).toMatchObject({
      earliest: { year: 2026, month: 1 },
      expenses: [{ total: 8, category_id: null }],
      income: [],
    });
    expect(run(`SELECT month,amount,count FROM public.aggregates WHERE user_id='${user}';`)).toBe(
      "1|8|1"
    );
    expect(
      run(`SELECT timezone_offset_minutes IS NULL FROM public.users WHERE id='${user}';`)
    ).toBe("t");
    expect(() => run(`UPDATE public.users SET api_token='weak' WHERE id='${user}';`)).toThrow();
    expect(() => run(`UPDATE public.aggregates SET amount=1 WHERE user_id='${user}';`)).toThrow();
    const oldToken = run(`SELECT api_token FROM public.users WHERE id='${user}';`);
    const token = run("SELECT public.rotate_api_token();");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const authorize = (value: string | undefined) =>
      `${service}SELECT request_count FROM public.authorize_shortcut_request('${value}');`;
    expect(sql(authorize(oldToken)).split("\n").at(-1)).toBe("SET");
    const counters = await Promise.all(
      Array.from({ length: 8 }, () => concurrentSql(authorize(token)))
    );
    expect(
      counters.map((result) => Number(result.split("\n").at(-1))).sort((a, b) => a - b)
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(sql(`SELECT count(*) FROM public.shortcut_rate_limits;`)).toBe("1");
    sql(`UPDATE public.shortcut_rate_limits SET request_count=100 WHERE user_id='${user}';`);
    expect(sql(authorize(token)).split("\n").at(-1)).toBe("61");
    sql(`UPDATE public.shortcut_rate_limits SET window_start=0 WHERE user_id='${user}';`);
    expect(sql(authorize(token)).split("\n").at(-1)).toBe("1");

    const newId = run(create());
    expect(
      run(
        `SELECT month,amount,count FROM public.aggregates WHERE user_id='${user}' AND type='expense';`
      )
    ).toBe("2|8|1");
    await Promise.all(Array.from({ length: 4 }, () => concurrentSql(auth + create())));
    expect(
      run(
        `SELECT month,amount,count FROM public.aggregates WHERE user_id='${user}' AND type='income';`
      )
    ).toBe("2|50|5");
    run(`SELECT public.delete_transaction('${newId}','${user}',0);`);
    expect(run(`SELECT public.get_income_total('${user}',2026,2,2026,2);`)).toBe("40");
    expect(overview(", 2026, 2")).toMatchObject({
      earliest: { year: 2026, month: 2 },
      expenses: [{ total: 8 }],
      income: [{ total: 40 }],
    });
    expect(overview(", 2026").expenses).toEqual(overview(", 2026, 2").expenses);
    const shortcutSql = `${service}SELECT public.create_shortcut_transaction('${user}',5,'Tea','New category');`;
    await Promise.all(Array.from({ length: 3 }, () => concurrentSql(shortcutSql)));
    expect(
      sql(
        `SELECT count(*) FROM public.user_categories WHERE user_id='${user}' AND en_name='New category';`
      )
    ).toBe("1");
    sql(`DELETE FROM public.user_categories WHERE user_id='${user}' AND en_name='New category';`);
    expect(
      sql(
        `SELECT sum(amount),sum(count) FROM public.aggregates WHERE user_id='${user}' AND type='expense' AND category_id IS NULL;`
      )
    ).toBe("23|4");
    run(`DELETE FROM public.transactions WHERE user_id='${user}';`);
    const { current, ...empty } = overview();
    expect(empty).toEqual({
      earliest: null,
      expenses: [],
      income: [],
      annual: [],
    });

    const ownCategory = "00000000-0000-0000-0000-000000000004";
    const { year, month } = current;
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = (month % 12) + 1;
    const [currentMonth, allTime] = JSON.parse(
      sql(`BEGIN;
        INSERT INTO public.user_categories(id,user_id,emoji,en_name,type,created_at)
        VALUES ('${ownCategory}','${user}','$','Pay','income',1);
        INSERT INTO public.aggregates(user_id,year,month,category_id,type,amount,count,created_at)
        VALUES
          ('${user}',${year - 1},1,NULL,'expense',2.25,1,1),
          ('${user}',${year - 1},12,NULL,'expense',5.5,1,1),
          ('${user}',${year},${month},NULL,'expense',11,1,1),
          ('${user}',${year},${month},NULL,'income',13,1,1),
          ('${user}',${year},${month},'${ownCategory}','income',17,1,1),
          ('${user}',${nextYear},${nextMonth},NULL,'expense',19,1,1),
          ('${user}',${year + 1},12,NULL,'expense',23,1,1),
          ('${other}',${year},${month},'${category}','income',29,1,1);
        ${auth}
        SELECT jsonb_build_array(
          public.get_chart_overview('${user}'),
          public.get_chart_overview('${user}',NULL,NULL,true)
        );
        ROLLBACK;`)
        .split("\n")
        .at(-2)!
    ) as [ChartOverview, ChartOverview];
    expect(currentMonth).toMatchObject({
      current: { year, month },
      earliest: { year: year - 1, month: 1 },
      expenses: [{ total: 11 }],
      annual: [
        { year: year - 1, category_id: null, type: "expense", total: 7.75 },
        { year, category_id: null, type: "expense", total: 11 },
        { year, category_id: ownCategory, type: "income", total: 17 },
        { year, category_id: null, type: "income", total: 13 },
      ],
    });
    expect(allTime.annual).toEqual(currentMonth.annual);
    expect(allTime.expenses).toMatchObject([{ total: 18.75 }]);
    expect(
      run(`SELECT earliest_transaction_date IS NULL FROM public.users WHERE id='${user}';`)
    ).toBe("t");
    expect(run(`SELECT count(*) FROM public.aggregates WHERE user_id='${user}';`)).toBe("0");
    expect(
      Number(run(`SELECT revision FROM public.transaction_revisions WHERE user_id='${user}';`))
    ).toBeGreaterThan(1);
    // Exercise the same export as the migration CLI on the fully migrated legacy schema.
    sql(
      "CREATE TABLE auth.identities (user_id uuid,provider text,provider_id text); INSERT INTO auth.identities SELECT id,'google',id::text FROM auth.users;"
    );
    const source = JSON.parse(
      execFileSync("psql", [...args, "-q", "-f", "scripts/export.sql"], { encoding: "utf8" })
    ) as Snapshot;
    expect(source.users).toHaveLength(2);
    expect(source.transactions.length).toBeGreaterThan(0);
    await prepareImport(source, btoa("k".repeat(32)), true);
    sql("DELETE FROM public.allowed_emails WHERE normalized_email='a@test';");
    expect(run(`SELECT count(*) FROM public.users WHERE id='${user}';`)).toBe("0");
    expect(() => run(create())).toThrow();
    expect(() => run("SELECT public.rotate_api_token();")).toThrow();
    expect(sql(authorize(token)).split("\n").at(-1)).toBe("SET");
  } finally {
    if (started)
      execFileSync("pg_ctl", ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
