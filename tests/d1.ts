import { Database, type SQLQueryBindings } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Fast isolated SQLite fixture. The Worker smoke suite also exercises the native D1 binding.
export async function testDb(): Promise<D1Database> {
  const db = new Database(":memory:", { strict: true });
  db.exec("PRAGMA foreign_keys=ON");
  const directory = join(import.meta.dir, "../migrations");
  for (const file of readdirSync(directory)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(join(directory, file), "utf8"));
  }
  class Statement {
    constructor(
      readonly sql: string,
      readonly args: SQLQueryBindings[] = []
    ) {}
    bind(...args: SQLQueryBindings[]) {
      return new Statement(this.sql, args);
    }
    execute() {
      const results = db.query(this.sql).all(...this.args) as Record<string, unknown>[];
      const meta = db.query("SELECT changes() changes, last_insert_rowid() last_row_id").get();
      return { success: true, results, meta };
    }
    async run() {
      return this.execute();
    }
    async all() {
      return this.execute();
    }
    async first(column?: string) {
      const row = this.execute().results[0];
      return column ? (row?.[column] ?? null) : (row ?? null);
    }
    async raw() {
      return db.query(this.sql).values(...this.args);
    }
  }
  return {
    prepare: (sql: string) => new Statement(sql),
    batch: async (statements: Statement[]) =>
      db.transaction(() => statements.map((s) => s.execute()))(),
    exec: async (sql: string) => db.exec(sql),
  } as unknown as D1Database;
}
