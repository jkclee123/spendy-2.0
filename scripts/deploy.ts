import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { createCiGate, requireWorkersBuild } from "./workers-build-ci";

// Keep personal Cloudflare identifiers out of the fork template. Rebuild the
// local config from tracked settings so future bindings and migrations carry over.
const args = process.argv.slice(2);
const workersBuild = args[0] === "--workers-build";
const dry = args[0] === "--dry-run";
if (args.length > 1 || (args.length && !dry && !workersBuild)) {
  throw new Error("Usage: bun run deploy:configured [--dry-run] or bun run deploy:cloudflare");
}
const { SPENDY_TARGET, ...commandEnv } = process.env;
const sha = workersBuild ? requireWorkersBuild(process.env) : undefined;
const ci = sha ? createCiGate(sha) : undefined;
if (
  ci &&
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", env: commandEnv }).trim() !== sha
) {
  throw new Error("Workers Builds checkout does not match WORKERS_CI_COMMIT_SHA");
}

const target = workersBuild
  ? SPENDY_TARGET
  : await Bun.file(join(homedir(), ".config/spendy/cloudflare/target.json")).text();
if (workersBuild && !target) throw new Error("Missing Workers Builds secret SPENDY_TARGET");
let parsed: unknown;
try {
  parsed = JSON.parse(target ?? "");
} catch {
  throw new Error("Invalid Cloudflare deployment target");
}
const { account_id, database_id, name, database_name } = (parsed ?? {}) as Record<string, unknown>;
if (
  typeof account_id !== "string" ||
  typeof database_id !== "string" ||
  typeof name !== "string" ||
  typeof database_name !== "string" ||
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
if (ci) {
  if (!(await Bun.file(join(config.assets.directory, "index.html")).exists())) {
    throw new Error("Missing built assets. Run bun run build before bun run deploy:cloudflare");
  }
  // GitHub's public branch ref can lag the push that triggered this build.
  // Check it after CI completes, immediately before each remote operation.
  await ci.waitForSuccess();
}
Object.assign(db, { database_id, database_name, migrations_dir: join("..", db.migrations_dir) });
config.main = join("..", config.main);
config.assets.directory = join("..", config.assets.directory);
const file = workersBuild ? `.spendy/wrangler-${randomUUID()}.json` : ".spendy/wrangler.json";
mkdirSync(".spendy", { recursive: true, mode: 0o700 });
writeFileSync(file, JSON.stringify({ ...config, name, account_id }, null, 2), { mode: 0o600 });
const run = (...params: string[]) =>
  execFileSync(
    workersBuild ? "./node_modules/.bin/wrangler" : "wrangler",
    [...params, "--config", file],
    {
      stdio: "inherit",
      env: workersBuild ? commandEnv : process.env,
    }
  );
try {
  process.stdout.write(
    `Worker ${name}, D1 ${database_name}, account ending ${account_id.slice(-4)}\n`
  );
  await ci?.assertCurrentHead();
  run("d1", "migrations", dry ? "list" : "apply", "DB", "--remote");
  await ci?.assertCurrentHead();
  run("deploy", ...(dry ? ["--dry-run"] : []));
} finally {
  if (workersBuild) unlinkSync(file);
}
