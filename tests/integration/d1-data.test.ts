import { describe, expect, test } from "bun:test";
import { createShortcutTransaction, dataAction } from "../../worker/data";
import { testDb } from "../d1";

const userId = "spendy-user";
const otherId = "other-user";
const january = { startYear: 2025, startMonth: 1, endYear: 2025, endMonth: 1 };
const february = { startYear: 2025, startMonth: 2, endYear: 2025, endMonth: 2 };

async function fixture() {
  const db = await testDb();
  for (const id of [userId, otherId]) {
    await db
      .prepare(
        `
      INSERT INTO users (id, google_sub, email, name, created_at) VALUES (?, ?, ?, ?, 1)
    `
      )
      .bind(id, id, `${id}@example.test`, id)
      .run();
  }
  return db;
}

async function create(db: D1Database, fields: Record<string, unknown> = {}, owner = userId) {
  return dataAction(db, owner, "transactions.createTransaction", {
    amount: 10,
    name: "",
    type: "expense",
    createdAt: Date.UTC(2025, 0, 15),
    timezoneOffset: 0,
    ...fields,
  }) as Promise<string>;
}

async function addCategory(db: D1Database, name: string, type = "expense", owner = userId) {
  return dataAction(db, owner, "categories.createCategory", {
    name,
    emoji: "🍜",
    type,
    currentLang: "en",
  }) as Promise<{ id: string; user_id: string }>;
}

type Page = {
  data: Array<{ id: string; name: string | null; amount: number; categoryData: unknown }>;
  hasMore: boolean;
  nextCursor: { id: string; createdAt: number } | null;
};

async function list(db: D1Database, filters: Record<string, unknown> = {}) {
  return dataAction(db, userId, "transactions.listTransactionsPaginated", filters) as Promise<Page>;
}

describe("D1 transactions", () => {
  test("enforces ownership and category type at mutation time", async () => {
    const db = await fixture();
    const own = await addCategory(db, "Dinner");
    const income = await addCategory(db, "Pay", "income");
    const other = await addCategory(db, "Other", "expense", otherId);
    await expect(create(db, { categoryId: other.id, userId: otherId })).rejects.toThrow();
    await expect(create(db, { categoryId: income.id })).rejects.toThrow();
    const id = await create(db, { categoryId: own.id, userId: otherId });
    expect(await dataAction(db, otherId, "transactions.getTransactionById", { id })).toBeNull();
    await expect(
      dataAction(db, otherId, "transactions.deleteTransaction", {
        id,
        userId,
      })
    ).rejects.toThrow("Transaction not found");
    await expect(
      dataAction(db, otherId, "transactions.updateTransaction", {
        id,
        userId,
        amount: 5,
        name: "",
        type: "expense",
        createdAt: 1,
        timezoneOffset: 0,
      })
    ).rejects.toThrow("Transaction not found");
    expect(await dataAction(db, otherId, "categories.getById", { categoryId: own.id })).toBeNull();
    expect(await dataAction(db, userId, "transactions.getTransactionById", { id })).toMatchObject({
      id,
      user_id: userId,
      categoryData: { id: own.id, en_name: "Dinner" },
    });

    await db.prepare("UPDATE user_categories SET type = 'income' WHERE id = ?").bind(own.id).run();
    expect(await dataAction(db, userId, "transactions.getTransactionById", { id })).toMatchObject({
      category_id: null,
      categoryData: null,
      type: "expense",
    });
    await expect(
      db.prepare("UPDATE transactions SET category_id = ? WHERE id = ?").bind(other.id, id).run()
    ).rejects.toThrow();
    await db.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
    expect(await db.prepare("SELECT COUNT(*) AS n FROM transactions").first("n")).toBe(0);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM transaction_revisions").first("n")).toBe(1);
  });

  test("paginates by descending date and ID with literal Unicode search and exact amount bounds", async () => {
    const db = await fixture();
    const id1 = await create(db, { name: "ÄPFEL_*.[", amount: "9.9999999999999999" });
    const id2 = await create(db, { name: "äpfel_*.[", amount: "10" });
    const id3 = await create(db, { name: "äpfel_*.[", amount: "10.0000000000000001" });
    await create(db, { name: "ÄPFELABx[", amount: 10 });
    await create(db, { name: "ÄPFEL_*.[", amount: 10 }, otherId);
    const matches = [id1, id2, id3].sort().reverse();
    const first = await list(db, { nameSearch: "äpfel_*.[", limit: 1 });
    expect(first.hasMore).toBe(true);
    expect(first.data.map(({ id }) => id)).toEqual(matches.slice(0, 1));
    const next = await list(db, { nameSearch: "äpfel_*.[", limit: 2, cursor: first.nextCursor });
    expect(next.hasMore).toBe(false);
    expect(next.data.map(({ id }) => id)).toEqual(matches.slice(1));
    const within = await list(db, { nameSearch: "äpfel_*.[", minAmount: 10, maxAmount: 10 });
    expect(within.data.map(({ id }) => id)).toEqual([id2]);
    const exact = await db
      .prepare("SELECT amount FROM transactions WHERE id = ?")
      .bind(id3)
      .first("amount");
    expect(exact).toBe("10.0000000000000001");
  });

  test("finds matching names beyond the first storage page", async () => {
    const db = await fixture();
    const id = await create(db, { name: "old café", createdAt: 1 });
    await db
      .prepare(
        `
      WITH RECURSIVE seq(n) AS (SELECT 2 UNION ALL SELECT n + 1 FROM seq WHERE n < 140)
      INSERT INTO transactions (id, user_id, name, amount, type, created_at)
      SELECT 'pel-' || n, ?, 'irrelevant', '1', 'expense', n FROM seq
    `
      )
      .bind(userId)
      .run();
    const page = await list(db, { nameSearch: "CAFÉ", limit: 1 });
    expect(page.data.map((row) => row.id)).toEqual([id]);
    expect(page.hasMore).toBe(false);
  });
});

describe("D1 categories and charts", () => {
  test("bounds chart reads and reuses versioned rollups across filters for 10,000 transactions", async () => {
    const db = await fixture();
    await db
      .prepare(
        `
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 10000)
      INSERT INTO transactions (id, user_id, amount, type, created_at)
      SELECT 'history-' || n, ?, '0.001', 'expense',
        CASE WHEN n <= 5000 THEN 1736899200000 ELSE 1739577600000 END
      FROM seq
    `
      )
      .bind(userId)
      .run();

    const prepare = db.prepare.bind(db);
    let scans = 0;
    db.prepare = (sql) => {
      if (sql.includes("SELECT t.id, t.created_at, t.type, t.category_id, t.amount")) scans++;
      return prepare(sql);
    };
    const chart = (ratio: Record<string, unknown>) =>
      dataAction(db, userId, "aggregates.getChartOverview", { filters: { ratio } });
    expect(await chart({ kind: "all" })).toMatchObject({
      earliest: { year: 2025, month: 0 },
      expenses: [{ count: 10000, total: 10 }],
      annual: [{ year: 2025, total: 10 }],
    });
    expect(scans).toBeLessThanOrEqual(40);
    const firstScans = scans;
    expect(await chart({ kind: "month", year: 2025, month: 0 })).toMatchObject({
      expenses: [{ count: 5000, total: 5 }],
      annual: [{ year: 2025, total: 10 }],
    });
    expect(scans).toBe(firstScans);
    await create(db, { amount: "0.001" });
    expect(await chart({ kind: "month", year: 2025, month: 0 })).toMatchObject({
      expenses: [{ count: 5001, total: 5.001 }],
      annual: [{ year: 2025, total: 10.001 }],
    });
    expect(scans).toBeGreaterThan(firstScans);
  });

  test("handles active order, locale updates and case-insensitive shortcut lookup", async () => {
    const db = await fixture();
    const category = await addCategory(db, "Étage");
    const income = await addCategory(db, "Étage", "income");
    await dataAction(db, userId, "categories.deactivateCategory", { categoryId: category.id });
    await dataAction(db, userId, "categories.updateCategory", {
      categoryId: category.id,
      emoji: "🏢",
      name: "樓層",
      currentLang: "zh-HK",
    });
    const all = await dataAction(db, userId, "categories.listByUser", {});
    expect(all).toMatchObject([
      { id: income.id, is_active: true },
      { id: category.id, is_active: false, en_name: "Étage", zh_name: "樓層", emoji: "🏢" },
    ]);
    expect(await dataAction(db, userId, "categories.listActiveByUser", {})).toMatchObject([
      { id: income.id },
    ]);
    expect(await dataAction(db, userId, "categories.findByName", { name: "ÉTAGE" })).toBe(
      category.id
    );
    await dataAction(db, userId, "categories.activateCategory", { categoryId: category.id });
    expect(
      await dataAction(db, userId, "categories.getById", { categoryId: category.id })
    ).toMatchObject({ is_active: true });
  });

  test("initializes the account calendar once and derives exact grouped and annual totals", async () => {
    const db = await fixture();
    const incomeCategory = await addCategory(db, "Pay", "income");
    const timestamp = Date.UTC(2025, 0, 31, 23, 58);
    const id = await create(db, {
      name: " Pay ",
      amount: "0.1",
      type: "income",
      createdAt: timestamp,
      categoryId: incomeCategory.id,
      timezoneOffset: null,
    });
    await create(db, {
      name: "Pay",
      amount: "0.2",
      type: "income",
      createdAt: timestamp,
      categoryId: incomeCategory.id,
      timezoneOffset: 480,
    });
    await create(db, {
      name: "  ",
      amount: "0.3",
      type: "income",
      createdAt: timestamp,
      timezoneOffset: -480,
    });
    await create(db, { amount: "3", createdAt: timestamp });
    const futureYear = new Date().getUTCFullYear() + 2;
    await create(db, { amount: "30", createdAt: Date.UTC(futureYear, 0, 15) });
    expect(
      await db
        .prepare("SELECT timezone_offset_minutes FROM users WHERE id = ?")
        .bind(userId)
        .first("timezone_offset_minutes")
    ).toBe(480);
    expect(await dataAction(db, userId, "aggregates.getIncomeTotal", january)).toBe(0);
    expect(await dataAction(db, userId, "aggregates.getIncomeTotal", february)).toBe(0.6);
    expect(await dataAction(db, userId, "aggregates.getIncomeByName", february)).toEqual(
      expect.arrayContaining([
        { name: "Pay", total: 0.3, count: 2 },
        { name: null, total: 0.3, count: 1 },
      ])
    );
    expect(await dataAction(db, userId, "aggregates.getIncomeByCategory", february)).toEqual(
      expect.arrayContaining([
        {
          category_id: incomeCategory.id,
          emoji: "🍜",
          en_name: "Pay",
          zh_name: "Pay",
          total: 0.3,
          count: 2,
        },
        { category_id: null, emoji: null, en_name: null, zh_name: null, total: 0.3, count: 1 },
      ])
    );
    expect(
      await dataAction(db, userId, "aggregates.getExpensesByCategory", february)
    ).toMatchObject([{ category_id: null, total: 3, count: 1 }]);
    expect(
      await dataAction(db, userId, "aggregates.getChartOverview", {
        filters: { ratio: { kind: "year", year: futureYear } },
      })
    ).toMatchObject({
      earliest: { year: 2025, month: 1 },
      expenses: [{ category_id: null, total: 30 }],
      income: [],
      annual: [
        { year: 2025, type: "expense", category_id: null, total: 3 },
        { year: 2025, type: "income", category_id: incomeCategory.id, total: 0.3 },
        { year: 2025, type: "income", category_id: null, total: 0.3 },
      ],
    });
    const revision = async () =>
      db
        .prepare("SELECT revision FROM transaction_revisions WHERE user_id = ?")
        .bind(userId)
        .first<number>("revision");
    const before = await revision();
    await db.prepare("UPDATE users SET lang = 'zh-HK' WHERE id = ?").bind(userId).run();
    expect(await revision()).toBe((before ?? 0) + 1);
    await dataAction(db, userId, "transactions.updateTransaction", {
      id,
      amount: "0.15",
      name: "Adjustment",
      type: "expense",
      createdAt: Date.UTC(2025, 0, 1),
      timezoneOffset: -480,
    });
    expect(await dataAction(db, userId, "aggregates.getIncomeTotal", february)).toBe(0.5);
    expect(
      await dataAction(db, userId, "aggregates.getChartOverview", {
        filters: { ratio: { kind: "all" } },
      })
    ).toMatchObject({ earliest: { year: 2025, month: 0 } });
    await dataAction(db, userId, "transactions.deleteTransaction", { id });
    expect(
      await dataAction(db, userId, "aggregates.getChartOverview", {
        filters: { ratio: null },
      })
    ).toMatchObject({ earliest: { year: 2025, month: 1 } });
  });
});

describe("D1 Shortcuts", () => {
  test("creates only one expense category for concurrent case-insensitive writes", async () => {
    const db = await fixture();
    await addCategory(db, "Café", "income");
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        createShortcutTransaction(db, userId, "1.234567890123456789", null, i % 2 ? "CAFÉ" : "café")
      )
    );
    const totals = await db
      .prepare(
        `
      SELECT category_id, amount, count(*) AS n FROM transactions GROUP BY category_id, amount
    `
      )
      .all<{ category_id: string; amount: string; n: number }>();
    expect(totals.results).toEqual([
      { category_id: expect.any(String), amount: "1.234567890123456789", n: 12 },
    ]);
    expect(
      await db
        .prepare("SELECT timezone_offset_minutes FROM users WHERE id = ?")
        .bind(userId)
        .first("timezone_offset_minutes")
    ).toBeNull();
  });

  test("enforces the category limit without preventing reuse", async () => {
    const db = await fixture();
    await db
      .prepare(
        `
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 249)
      INSERT INTO user_categories (id, user_id, emoji, en_name, created_at)
      SELECT 'category-' || n, ?, '❓', 'Category ' || n, n FROM seq
    `
      )
      .bind(userId)
      .run();
    const trials = await Promise.allSettled([
      createShortcutTransaction(db, userId, "1", "Name", "One"),
      createShortcutTransaction(db, userId, "1", "Name", "Two"),
    ]);
    expect(trials.map((trial) => trial.status).sort()).toEqual(["fulfilled", "rejected"]);
    const failure = trials.find((trial) => trial.status === "rejected");
    expect(failure?.reason).toMatchObject({ message: "Category limit reached" });
    await createShortcutTransaction(db, userId, "1", null, "CATEGORY 9");
    expect(await db.prepare("SELECT count(*) AS n FROM user_categories").first("n")).toBe(250);
    expect(await db.prepare("SELECT count(*) AS n FROM transactions").first("n")).toBe(2);
  });
});
