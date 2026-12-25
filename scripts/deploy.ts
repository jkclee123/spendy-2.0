import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Keep personal Cloudflare identifiers out of the fork template. Rebuild the
// local config from tracked settings so future bindings and migrations carry over.
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--dry-run")) {
  throw new Error("Usage: bun run deploy:configured [--dry-run]");
}
const dry = args[0] === "--dry-run";
const target = join(homedir(), ".config/spendy/cloudflare/target.json");
const { account_id, database_id, name, database_name } = JSON.parse(await Bun.file(target).text());
if (
  ![name, database_name, account_id, database_id].every((value) => typeof value === "string") ||
  !/^[a-f0-9]{32}$/.test(account_id) ||
  !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(database_id) ||
  !/^[a-z0-9][a-z0-9-]*$/.test(name) ||
  !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(database_name)
) {
  throw new Error("Invalid Cloudflare deployment target");
}
const config = Bun.JSONC.parse(await Bun.file("wrangler.jsonc").text()) as {
  main: string;
  assets: { directory: string };
  d1_databases: Array<{
    binding: string;
    migrations_dir: string;
    database_name: string;
    database_id?: string;
  }>;
};
const db = config.d1_databases.find((d) => d.binding === "DB");
if (!db) throw new Error("Missing DB binding");
Object.assign(db, { database_id, database_name, migrations_dir: join("..", db.migrations_dir) });
config.main = join("..", config.main);
config.assets.directory = join("..", config.assets.directory);
const file = ".spendy/wrangler.json";
mkdirSync(".spendy", { recursive: true, mode: 0o700 });
writeFileSync(file, JSON.stringify({ ...config, name, account_id }, null, 2), { mode: 0o600 });
const run = (...params: string[]) =>
  execFileSync("wrangler", [...params, "--config", file], { stdio: "inherit" });
process.stdout.write(
  `Worker ${name}, D1 ${database_name}, account ending ${account_id.slice(-4)}\n`
);
run("d1", "migrations", dry ? "list" : "apply", "DB", "--remote");
run("deploy", ...(dry ? ["--dry-run"] : []));
