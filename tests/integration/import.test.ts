import { Database } from "bun:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { prepareImport, type Snapshot } from "../../scripts/migrate";
import { getApiToken } from "../../worker/tokens";
import { testDb } from "../d1";

const snapshot: Snapshot = {
  version: 1,
  users: [
    {
      id: "a",
      google_sub: "101",
      name: "Lee",
      email: "me@example.test",
      image: null,
      lang: "system",
      created_at: 1,
      timezone_offset_minutes: 480,
      api_token: "A".repeat(43),
    },
  ],
  allowed_emails: [{ normalized_email: "me@example.test" }],
  transactions: [
    {
      id: "tx",
      user_id: "a",
      name: "O'Brien;\n🍔",
      category_id: null,
      type: "income",
      created_at: Date.UTC(2025, 11, 31, 18),
      amount: "1.0010",
    },
  ],
  user_categories: [],
  push_subscriptions: [],
  shortcut_rate_limits: [],
  aggregates: [
    {
      user_id: "a",
      year: 2026,
      month: 1,
      category_id: null,
      type: "income",
      count: 1,
      amount: "1.001",
    },
  ],
};
const key = btoa("x".repeat(32));

it("round trips identities, token, dates, quoted text and exact amounts into a fresh database", async () => {
  const { sql, verify } = await prepareImport(snapshot, key, false);
  expect(sql).not.toContain("A".repeat(43));
  const db = new Database(":memory:");
  for (const file of readdirSync("migrations").sort())
    db.exec(readFileSync("migrations/" + file, "utf8"));
  db.exec(sql);
  await verify(db);
  const wrong = await prepareImport(snapshot, btoa("y".repeat(32)), false);
  await expect(wrong.verify(db)).rejects.toThrow();
  expect(() => db.exec(sql)).toThrow();
  db.exec("UPDATE transactions SET amount='1.01'");
  await expect(verify(db)).rejects.toThrow(/transactions/);
  const DB = await testDb();
  await DB.exec(sql);
  expect(await getApiToken({ DB, TOKEN_ENCRYPTION_KEY: key }, "a")).toBe("A".repeat(43));
});
it("stops before import on unmapped identities or inconsistent source totals", async () => {
  await expect(
    prepareImport({ ...snapshot, users: [{ ...snapshot.users[0], google_sub: null }] }, key, false)
  ).rejects.toThrow(/Unmapped/);
  await expect(prepareImport({ ...snapshot, aggregates: [] }, key, false)).rejects.toThrow(
    /Missing/
  );
});
