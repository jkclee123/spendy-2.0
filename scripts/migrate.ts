import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import Decimal from "decimal.js";
import { decryptApiToken, prepareApiToken } from "../worker/tokens";

type Row = Record<string, string | number | boolean | null>;
const columns = {
  allowed_emails: "normalized_email",
  users: "id,google_sub,email,name,image,lang,created_at,timezone_offset_minutes",
  user_categories: "id,user_id,is_active,emoji,en_name,zh_name,created_at,type",
  transactions: "id,user_id,name,category_id,amount,type,created_at",
  shortcut_rate_limits: "user_id,window_start,request_count",
  push_subscriptions: "endpoint,user_id,p256dh,auth_key,device_language",
  api_tokens: "user_id,token_hash,token_ciphertext",
};
type Table = keyof typeof columns;
export type Snapshot = { version: 1; aggregates: Row[] } & Record<
  Exclude<Table, "api_tokens">,
  Row[]
>;
const tables = Object.keys(columns) as Table[];
const Exact = Decimal.clone({ precision: 147480 });
function literal(value: Row[string]) {
  if (value === null) return "NULL";
  if (typeof value === "boolean") return Number(value);
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value !== "string") throw new Error("Missing field or unsafe numeric value");
  // SQL generated for the CLI contains no untrusted syntax, including newlines and semicolons.
  return "CAST(X'" + Buffer.from(value).toString("hex") + "' AS TEXT)";
}
function aggregateKey(row: Row) {
  return JSON.stringify([row.user_id, row.year, row.month, row.type, row.category_id]);
}
function checkTotals(db: Database, source: Snapshot) {
  const buckets = new Map<string, { count: number; amount: Decimal }>();
  const rows = db
    .query(
      `SELECT t.*,u.timezone_offset_minutes FROM transactions t JOIN users u ON u.id=t.user_id`
    )
    .all() as Row[];
  for (const row of rows) {
    const date = new Date(Number(row.created_at) + 60000 * Number(row.timezone_offset_minutes));
    const key = aggregateKey({
      ...row,
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
    });
    const bucket = buckets.get(key) ?? { count: 0, amount: new Exact(0) };
    bucket.count++;
    bucket.amount = bucket.amount.plus(String(row.amount));
    buckets.set(key, bucket);
  }
  for (const summary of source.aggregates) {
    const key = aggregateKey(summary);
    const bucket = buckets.get(key);
    if (!bucket || bucket.count !== summary.count || !bucket.amount.equals(String(summary.amount)))
      throw new Error("Monthly aggregate mismatch");
    buckets.delete(key);
  }
  if (buckets.size) throw new Error("Missing source aggregates");
}
export async function prepareImport(source: Snapshot, key: string, includePush: boolean) {
  if (source.version !== 1 || !source.users.length)
    throw new Error("Expected a nonempty v1 snapshot");
  const tokens: Row[] = [];
  for (const user of source.users) {
    if (!user.google_sub || !user.email)
      throw new Error("Unmapped Google account. Resolve identities before import.");
    if (user.api_token)
      tokens.push({
        user_id: user.id,
        ...(await prepareApiToken(
          { TOKEN_ENCRYPTION_KEY: key },
          String(user.id),
          String(user.api_token)
        )),
      });
  }
  const records = {
    ...source,
    api_tokens: tokens,
    push_subscriptions: includePush ? source.push_subscriptions : [],
  };
  // Fail before modifying an initialized database, including a previous partial import.
  const statements = [
    `INSERT INTO installation(id,initialized_at) SELECT CASE WHEN EXISTS(SELECT 1 FROM users) OR EXISTS(SELECT 1 FROM allowed_emails) THEN 0 ELSE 1 END, ${Date.now()};`,
  ];
  for (const table of tables) {
    for (const row of records[table]) {
      const values = columns[table]
        .split(",")
        .map((k) => literal(k === "amount" ? new Exact(String(row.amount)).toFixed() : row[k]));
      statements.push(`INSERT INTO ${table}(${columns[table]}) VALUES(${values.join(",")});`);
    }
  }
  const sql = statements.join("\n");
  const expected = new Database(":memory:");
  expected.exec("PRAGMA foreign_keys=ON");
  for (const file of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    expected.exec(readFileSync("migrations/" + file, "utf8"));
  expected.exec(sql);
  checkTotals(expected, source);
  return {
    sql,
    verify: async (target: Database) => {
      for (const table of tables) {
        const fields = table === "api_tokens" ? "user_id,token_hash" : columns[table];
        const select = "SELECT " + fields + " FROM " + table + " ORDER BY 1";
        if (!isDeepStrictEqual(expected.query(select).all(), target.query(select).all()))
          throw new Error("Import differs in " + table);
      }
      if (target.query("PRAGMA foreign_key_check").all().length) throw new Error("Orphaned rows");
      checkTotals(target, source);
      const ciphertext = target.query("SELECT token_ciphertext FROM api_tokens WHERE user_id=?");
      for (const user of source.users) {
        if (!user.api_token) continue;
        const { token_ciphertext } = ciphertext.get(String(user.id)) as {
          token_ciphertext: string;
        };
        if (
          (await decryptApiToken(
            { TOKEN_ENCRYPTION_KEY: key },
            String(user.id),
            token_ciphertext
          )) !== user.api_token
        )
          throw new Error("Token verification failed");
      }
    },
  };
}
if (import.meta.main) {
  process.umask(0o077);
  mkdirSync(".spendy", { recursive: true, mode: 0o700 });
  const snapshot = ".spendy/source.json";
  const [mode, ...options] = process.argv.slice(2);
  if (mode === "export") {
    if (!process.env.PGDATABASE || !process.env.PGHOST)
      throw new Error("Specify the source PGHOST and PGDATABASE explicitly");
    const raw = execFileSync(
      "psql",
      ["-XqAt", "-v", "ON_ERROR_STOP=1", "-f", "scripts/export.sql"],
      { maxBuffer: 512 * 1024 * 1024 }
    );
    JSON.parse(raw.toString());
    writeFileSync(snapshot, raw, { mode: 0o600, flag: "wx" });
  } else {
    if (mode !== "import" && mode !== "verify") throw new Error("Choose export, import or verify");
    const key = process.env.TOKEN_ENCRYPTION_KEY;
    if (!key) throw new Error("Supply the target TOKEN_ENCRYPTION_KEY");
    const source = JSON.parse(readFileSync(snapshot, "utf8")) as Snapshot;
    const { sql, verify } = await prepareImport(source, key, options.includes("--include-push"));
    const target = options.includes("--remote") ? "--remote" : "--local";
    const file = ".spendy/" + crypto.randomUUID() + ".sql";
    try {
      if (mode === "import") {
        writeFileSync(file, sql, { mode: 0o600, flag: "wx" });
        execFileSync(
          "node_modules/.bin/wrangler",
          ["d1", "execute", "DB", target, "--file", file, "--yes"],
          { stdio: "inherit" }
        );
      } else {
        execFileSync(
          "node_modules/.bin/wrangler",
          ["d1", "export", "DB", target, "--output", file],
          { stdio: "inherit" }
        );
        const targetDb = new Database(":memory:");
        targetDb.exec(readFileSync(file, "utf8"));
        await verify(targetDb);
        process.stdout.write("Verified all imported rows, relationships and monthly totals.\n");
      }
    } finally {
      try {
        unlinkSync(file);
      } catch {
        /* A failed export may not create the file. */
      }
    }
  }
}
