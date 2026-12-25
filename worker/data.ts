import Decimal from "decimal.js";
import type {
  CategoryAggregation,
  NameAggregation,
  TransactionWithCategory,
  UserCategory,
} from "../src/types";

type Params = Record<string, unknown>;
type TransactionType = UserCategory["type"];
type CategoryRow = Omit<UserCategory, "is_active"> & { is_active: number };
type TransactionRow = Omit<TransactionWithCategory, "amount"> & {
  amount: string;
  category_emoji: string | null;
  category_en_name: string | null;
  category_zh_name: string | null;
};
type ChartRow = Pick<TransactionRow, "id" | "created_at" | "type" | "category_id" | "amount">;
type Cursor = { createdAt: number; id: string };
type Period = { year: number; month: number };
type Account = { revision: number; offset: number };
type Totals = { amount: Decimal; count: number };
type Binding = string | number | null;

const pageSize = 128;
// Keep the projected result under D1's query result limit even for unusually long decimals.
const chartPageSize = 256;
const maxIntegerDigits = 131_072;
const maxFractionDigits = 16_383;
const ExactDecimal = Decimal.clone({ precision: maxIntegerDigits + maxFractionDigits + 20 });
const revisionExpression =
  "COALESCE((SELECT revision FROM transaction_revisions WHERE user_id = ?), 0)";

function string(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  return value;
}

function integer(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function transactionType(value: unknown): TransactionType {
  if (value !== "expense" && value !== "income") throw new Error("Invalid transaction type");
  return value;
}

function object(value: unknown, field: string): Params {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid ${field}`);
  }
  return value as Params;
}

function decimal(value: unknown): Decimal {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value))
  ) {
    throw new Error("Invalid amount");
  }
  const amount = new ExactDecimal(value);
  if (
    !amount.isFinite() ||
    amount.e >= maxIntegerDigits ||
    amount.decimalPlaces() > maxFractionDigits
  ) {
    throw new Error("Invalid amount");
  }
  return amount;
}

function positiveDecimal(value: unknown): Decimal {
  const amount = decimal(value);
  if (!amount.gt(0)) throw new Error("Invalid amount");
  return amount;
}

async function account(db: D1Database, userId: string): Promise<Account> {
  const row = await db
    .prepare(
      `
    SELECT COALESCE(r.revision, 0) AS revision, COALESCE(u.timezone_offset_minutes, 0) AS offset
    FROM users u LEFT JOIN transaction_revisions r ON r.user_id = u.id WHERE u.id = ?
  `
    )
    .bind(userId)
    .first<Account>();
  if (!row) throw new Error("Account unavailable");
  return row;
}

async function readConsistently<T>(
  db: D1Database,
  userId: string,
  read: (current: Account) => Promise<T>
): Promise<T> {
  // Separate bounded reads can overlap writes. A revision brackets the entire
  // read so pagination and charts never combine data from different versions.
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await account(db, userId);
    const result = await read(current);
    if ((await account(db, userId)).revision === current.revision) return result;
  }
  throw new Error("Account changed during the request");
}

function category(row: CategoryRow): UserCategory {
  return { ...row, is_active: row.is_active === 1 };
}

async function* categoryRows(db: D1Database, userId: string, condition = "") {
  let last: CategoryRow | undefined;
  for (;;) {
    const seek = last ? "AND (created_at, id) > (?, ?)" : "";
    const values = last ? [userId, last.created_at, last.id] : [userId];
    const page = await db
      .prepare(
        `
      SELECT * FROM user_categories WHERE user_id = ? ${condition} ${seek}
      ORDER BY created_at, id LIMIT ?
    `
      )
      .bind(...values, pageSize)
      .all<CategoryRow>();
    yield* page.results;
    if (page.results.length < pageSize) return;
    last = page.results[page.results.length - 1];
  }
}

async function findCategoryByName(db: D1Database, userId: string, name: string) {
  const folded = name.toLowerCase();
  for await (const row of categoryRows(db, userId, "AND type = 'expense'")) {
    if (row.en_name?.toLowerCase() === folded || row.zh_name?.toLowerCase() === folded) {
      return row;
    }
  }
  return null;
}

async function categoryAction(db: D1Database, userId: string, action: string, params: Params) {
  switch (action) {
    case "listActiveByUser":
    case "listByUser":
      return readConsistently(db, userId, async () => {
        const rows: UserCategory[] = [];
        const condition = action === "listActiveByUser" ? "AND is_active = 1" : "";
        for await (const row of categoryRows(db, userId, condition)) rows.push(category(row));
        return rows.sort((a, b) => Number(b.is_active) - Number(a.is_active));
      });
    case "getById": {
      const row = await db
        .prepare("SELECT * FROM user_categories WHERE id = ? AND user_id = ?")
        .bind(string(params.categoryId, "category ID"), userId)
        .first<CategoryRow>();
      return row && category(row);
    }
    case "createCategory": {
      const name = string(params.name, "name");
      const row = await db
        .prepare(
          `
        INSERT INTO user_categories (id, user_id, type, emoji, en_name, zh_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *
      `
        )
        .bind(
          crypto.randomUUID(),
          userId,
          transactionType(params.type ?? "expense"),
          string(params.emoji, "emoji"),
          name,
          name,
          Date.now()
        )
        .first<CategoryRow>();
      if (!row) throw new Error("Category could not be created");
      return category(row);
    }
    case "updateCategory": {
      const name = string(params.name, "name");
      const lang = params.currentLang;
      if (lang !== "en" && lang !== "zh-HK") throw new Error("Invalid language");
      await db
        .prepare(
          `
        UPDATE user_categories SET emoji = ?,
          en_name = CASE WHEN ? = 'en' OR (COALESCE(en_name, '') = '' AND COALESCE(zh_name, '') = '')
            THEN ? ELSE en_name END,
          zh_name = CASE WHEN ? = 'zh-HK' OR (COALESCE(en_name, '') = '' AND COALESCE(zh_name, '') = '')
            THEN ? ELSE zh_name END
        WHERE id = ? AND user_id = ?
      `
        )
        .bind(
          string(params.emoji, "emoji"),
          lang,
          name,
          lang,
          name,
          string(params.categoryId, "category ID"),
          userId
        )
        .run();
      return;
    }
    case "activateCategory":
    case "deactivateCategory":
      await db
        .prepare("UPDATE user_categories SET is_active = ? WHERE id = ? AND user_id = ?")
        .bind(
          Number(action === "activateCategory"),
          string(params.categoryId, "category ID"),
          userId
        )
        .run();
      return;
    case "findByName": {
      const name = string(params.name, "name");
      return readConsistently(
        db,
        userId,
        async () => (await findCategoryByName(db, userId, name))?.id ?? null
      );
    }
    default:
      throw new Error("Unknown category action");
  }
}

const transactionProjection = `
  SELECT t.*, c.emoji AS category_emoji, c.en_name AS category_en_name, c.zh_name AS category_zh_name
  FROM transactions t LEFT JOIN user_categories c ON c.id = t.category_id AND c.user_id = t.user_id
`;

function transaction(row: TransactionRow) {
  const { amount, category_emoji, category_en_name, category_zh_name, ...fields } = row;
  const categoryData =
    row.category_id && category_emoji !== null
      ? {
          id: row.category_id,
          emoji: category_emoji,
          en_name: category_en_name,
          zh_name: category_zh_name,
        }
      : null;
  return { ...fields, amount: Number(amount), category: categoryData, categoryData };
}

async function* transactionPages<Row extends Pick<TransactionRow, "created_at" | "id">>(
  db: D1Database,
  where: string[],
  values: Binding[],
  {
    start = null,
    size = pageSize,
    projection = transactionProjection,
  }: {
    start?: Cursor | null;
    size?: number;
    projection?: string;
  } = {}
) {
  let cursor = start;
  for (;;) {
    const seek = cursor ? "AND (t.created_at, t.id) < (?, ?)" : "";
    const bindings = cursor ? [...values, cursor.createdAt, cursor.id, size] : [...values, size];
    const page = await db
      .prepare(
        `
      ${projection} WHERE ${where.join(" AND ")} ${seek}
      ORDER BY t.created_at DESC, t.id DESC LIMIT ?
    `
      )
      .bind(...bindings)
      .all<Row>();
    yield page.results;
    if (page.results.length < size) return;
    const last = page.results[page.results.length - 1];
    cursor = { createdAt: last.created_at, id: last.id };
  }
}

async function listTransactions(db: D1Database, userId: string, params: Params) {
  const where = ["t.user_id = ?"];
  const values: Binding[] = [userId];
  const limit = integer(params.limit ?? 20, "limit");
  if (limit < 0 || limit > 1000) throw new Error("Invalid limit");
  const cursor = params.cursor == null ? null : object(params.cursor, "cursor");
  const start = cursor && {
    createdAt: integer(cursor.createdAt, "cursor date"),
    id: string(cursor.id, "cursor ID"),
  };
  if (params.type) {
    where.push("t.type = ?");
    values.push(transactionType(params.type));
  }
  if (params.categoryId) {
    where.push("t.category_id = ?");
    values.push(string(params.categoryId, "category ID"));
  }
  if (params.startDate !== undefined) {
    where.push("t.created_at >= ?");
    values.push(integer(params.startDate, "start date"));
  }
  if (params.endDate !== undefined) {
    where.push("t.created_at <= ?");
    values.push(integer(params.endDate, "end date"));
  }
  // Compare integer digit counts first. Canonical positive decimals with equal
  // integer lengths sort numerically as text, including a missing fraction.
  const integerDigits = `CASE WHEN instr(t.amount, '.') = 0 THEN length(t.amount)
    ELSE instr(t.amount, '.') - 1 END`;
  for (const [field, comparison] of [
    ["minAmount", ">="],
    ["maxAmount", "<="],
  ] as const) {
    if (params[field] === undefined) continue;
    const boundary = decimal(params[field]);
    if (boundary.lte(0)) {
      if (field === "maxAmount") where.push("0");
      continue;
    }
    const text = boundary.toFixed();
    where.push(`(${integerDigits}, t.amount) ${comparison} (?, ?)`);
    values.push(text.split(".")[0].length, text);
  }
  const term = params.nameSearch && string(params.nameSearch, "name search");
  const expression =
    typeof term === "string" ? new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu") : null;
  return readConsistently(db, userId, async () => {
    const results = [];
    let hasMore = false;
    let nextCursor: Cursor | null = null;
    const size = expression ? pageSize : Math.min(limit + 1, pageSize);
    pages: for await (const page of transactionPages<TransactionRow>(db, where, values, {
      start,
      size,
    })) {
      for (const row of page) {
        if (expression && (row.name == null || !expression.test(row.name))) continue;
        if (results.length === limit) {
          hasMore = true;
          break pages;
        }
        results.push(transaction(row));
        nextCursor = { createdAt: row.created_at, id: row.id };
      }
    }
    return { data: results, hasMore, nextCursor };
  });
}

async function writeTransaction(db: D1Database, userId: string, params: Params, updating: boolean) {
  const id = updating ? string(params.id, "transaction ID") : crypto.randomUUID();
  const categoryId = params.categoryId ? string(params.categoryId, "category ID") : null;
  const name = params.name ? string(params.name, "name") : null;
  const amount = positiveDecimal(params.amount).toFixed();
  const type = transactionType(params.type);
  const date = integer(params.createdAt, "date");
  const offset =
    params.timezoneOffset === null ? null : integer(params.timezoneOffset ?? 0, "timezone offset");
  const writes = [
    updating
      ? db
          .prepare(
            `
        UPDATE transactions SET amount = ?, name = ?, category_id = ?, type = ?, created_at = ?
        WHERE id = ? AND user_id = ? RETURNING id
      `
          )
          .bind(amount, name, categoryId, type, date, id, userId)
      : db
          .prepare(
            `
        INSERT INTO transactions (amount, name, category_id, type, created_at, id, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id
      `
          )
          .bind(amount, name, categoryId, type, date, id, userId),
  ];
  if (offset !== null && offset >= -720 && offset <= 840) {
    writes.push(
      db
        .prepare(
          `
      UPDATE users SET timezone_offset_minutes = ? WHERE id = ? AND timezone_offset_minutes IS NULL
        AND EXISTS (SELECT 1 FROM transactions WHERE id = ? AND user_id = ?)
    `
        )
        .bind(offset, userId, id, userId)
    );
  }
  const [written] = await db.batch<{ id: string }>(writes);
  if (!written.results.length) throw new Error("Transaction not found");
  if (!updating) return id;
}

async function transactionAction(db: D1Database, userId: string, action: string, params: Params) {
  switch (action) {
    case "listTransactionsPaginated":
      return listTransactions(db, userId, params);
    case "getTransactionById": {
      const row = await db
        .prepare(`${transactionProjection} WHERE t.id = ? AND t.user_id = ?`)
        .bind(string(params.id, "transaction ID"), userId)
        .first<TransactionRow>();
      return row && transaction(row);
    }
    case "createTransaction":
    case "updateTransaction":
      return writeTransaction(db, userId, params, action === "updateTransaction");
    case "deleteTransaction": {
      const row = await db
        .prepare("DELETE FROM transactions WHERE id = ? AND user_id = ? RETURNING id")
        .bind(string(params.id, "transaction ID"), userId)
        .first<{ id: string }>();
      if (!row) throw new Error("Transaction not found");
      return;
    }
    default:
      throw new Error("Unknown transaction action");
  }
}

function period(time: number, offset: number): Period {
  const date = new Date(time + offset * 60_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}

function monthStart(year: number, month: number, offset: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 1);
  const ms = date.getTime() - offset * 60_000;
  if (!Number.isFinite(ms)) throw new Error("Invalid period");
  return ms;
}

function addTotal<K, T extends Totals>(
  totals: Map<K, T>,
  key: K,
  amount: Decimal,
  create: () => T,
  count = 1
) {
  const total = totals.get(key) ?? create();
  total.amount = total.amount.add(amount);
  total.count += count;
  totals.set(key, total);
}

type CategoryTotal = Totals & Omit<CategoryAggregation, "total" | "count">;
type NameTotal = Totals & Pick<NameAggregation, "name">;
type AnnualTotal = Totals & { year: number; type: TransactionType; category_id: string | null };

function compareCategoryIds(a: string | null, b: string | null) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

function addCategory(
  totals: Map<string | null, CategoryTotal>,
  row: TransactionRow,
  amount: Decimal
) {
  addTotal(totals, row.category_id ?? null, amount, () => ({
    category_id: row.category_id ?? null,
    emoji: row.category_emoji,
    en_name: row.category_en_name,
    zh_name: row.category_zh_name,
    amount: new ExactDecimal(0),
    count: 0,
  }));
}

function sortedTotals<K, T extends Totals>(totals: Map<K, T>) {
  return [...totals.values()]
    .sort((a, b) => b.amount.cmp(a.amount))
    .map(({ amount, ...fields }) => ({ ...fields, total: amount.toNumber() }));
}

type MonthlyTotals = {
  month: Period;
  expenses: Map<string | null, Totals>;
  income: Map<string | null, Totals>;
};

type ChartHistory = {
  revision: number;
  offset: number;
  earliest: Period | null;
  months: MonthlyTotals[];
  categories: Map<string, CategoryRow>;
};

const chartHistoryCache = new WeakMap<D1Database, Map<string, ChartHistory>>();
const monthIndex = ({ year, month }: Period) => year * 12 + month;

async function readChartHistory(db: D1Database, userId: string): Promise<ChartHistory> {
  let cache = chartHistoryCache.get(db);
  if (!cache) {
    cache = new Map();
    chartHistoryCache.set(db, cache);
  }
  const history = await readConsistently(db, userId, async ({ revision, offset }) => {
    const cached = cache.get(userId);
    if (cached?.revision === revision) return cached;

    const months: MonthlyTotals[] = [];
    const categoryIds = new Set<string>();
    let latestMonth: MonthlyTotals | undefined;
    let monthBoundary = Infinity;
    const projection =
      "SELECT t.id, t.created_at, t.type, t.category_id, t.amount FROM transactions t";
    for await (const page of transactionPages<ChartRow>(db, ["t.user_id = ?"], [userId], {
      size: chartPageSize,
      projection,
    })) {
      for (const row of page) {
        if (!latestMonth || row.created_at < monthBoundary) {
          const month = period(row.created_at, offset);
          latestMonth = { month, expenses: new Map(), income: new Map() };
          monthBoundary = monthStart(month.year, month.month, offset);
          months.push(latestMonth);
        }
        const totals = row.type === "expense" ? latestMonth.expenses : latestMonth.income;
        const key = row.category_id ?? null;
        const amount = new ExactDecimal(row.amount);
        const previous = totals.get(key);
        if (previous) {
          previous.amount = previous.amount.add(amount);
          previous.count++;
        } else {
          totals.set(key, { amount, count: 1 });
        }
        if (key !== null) categoryIds.add(key);
      }
    }
    const categories = new Map<string, CategoryRow>();
    if (categoryIds.size) {
      for await (const row of categoryRows(db, userId)) {
        if (categoryIds.has(row.id)) categories.set(row.id, row);
      }
    }
    return { revision, offset, earliest: latestMonth?.month ?? null, months, categories };
  });

  // A revision check on each request makes isolate reuse optional and invalidates
  // the rollups after any transaction, category or account-calendar change.
  let retainedSize = 0;
  for (const month of history.months) {
    for (const totals of [month.expenses, month.income]) {
      for (const { amount } of totals.values()) retainedSize += 200 + amount.precision() * 2;
    }
  }
  cache.delete(userId);
  if (retainedSize <= 512_000) {
    if (cache.size >= 8) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(userId, history);
  }
  return history;
}

function categoryTotal(
  categoryId: string | null,
  category: CategoryRow | undefined
): CategoryTotal {
  return {
    category_id: categoryId,
    emoji: category?.emoji ?? null,
    en_name: category?.en_name ?? null,
    zh_name: category?.zh_name ?? null,
    amount: new ExactDecimal(0),
    count: 0,
  };
}

function chartOverview(history: ChartHistory, filters: Params, offset: number) {
  const current = period(Date.now(), offset);
  const { earliest } = history;
  const ratio = filters.ratio == null ? null : object(filters.ratio, "chart selection");
  const currentMonth = monthIndex(current);
  let start = currentMonth;
  let end = currentMonth;
  if (ratio?.kind === "all") {
    start = monthIndex(earliest ?? { year: current.year, month: 0 });
  } else if (ratio) {
    const year = integer(ratio.year, "chart year");
    if (ratio.kind === "year") {
      start = year * 12;
      end = start + 11;
    } else if (ratio.kind === "month") {
      const month = integer(ratio.month, "chart month");
      if (month < 0 || month > 11) throw new Error("Invalid chart month");
      start = monthIndex({ year, month });
      end = start;
    } else {
      throw new Error("Invalid chart selection");
    }
  }

  const expenses = new Map<string | null, CategoryTotal>();
  const income = new Map<string | null, CategoryTotal>();
  const annual = new Map<string, AnnualTotal>();
  for (const month of history.months) {
    const index = monthIndex(month.month);
    const year = month.month.year;
    for (const [type, ratioTotals, monthTotals] of [
      ["expense", expenses, month.expenses],
      ["income", income, month.income],
    ] as const) {
      for (const [categoryId, total] of monthTotals) {
        if (index >= start && index <= end) {
          const category = categoryId === null ? undefined : history.categories.get(categoryId);
          addTotal(
            ratioTotals,
            categoryId,
            total.amount,
            () => categoryTotal(categoryId, category),
            total.count
          );
        }
        if (index <= currentMonth) {
          const key = JSON.stringify([year, type, categoryId]);
          addTotal(annual, key, total.amount, () => ({
            year,
            category_id: categoryId,
            type,
            amount: new ExactDecimal(0),
            count: 0,
          }));
        }
      }
    }
  }

  return {
    current,
    earliest,
    expenses: sortedTotals(expenses),
    income: sortedTotals(income),
    annual: [...annual.values()]
      .sort(
        (a, b) =>
          a.year - b.year ||
          a.type.localeCompare(b.type) ||
          compareCategoryIds(a.category_id, b.category_id)
      )
      .map(({ year, category_id, type, amount }) => ({
        year,
        category_id,
        type,
        total: amount.toNumber(),
      })),
  };
}

async function aggregateAction(db: D1Database, userId: string, action: string, params: Params) {
  if (action === "getChartOverview") {
    const filters = object(params.filters, "chart filters");
    const history = await readChartHistory(db, userId);
    return chartOverview(history, filters, history.offset);
  }
  const startYear = integer(params.startYear, "start year");
  const endYear = integer(params.endYear, "end year");
  const startMonth = integer(params.startMonth, "start month");
  const endMonth = integer(params.endMonth, "end month");
  if (startMonth < 1 || startMonth > 12 || endMonth < 1 || endMonth > 12) {
    throw new Error("Invalid month");
  }
  if (
    !["getIncomeTotal", "getIncomeByName", "getExpensesByCategory", "getIncomeByCategory"].includes(
      action
    )
  ) {
    throw new Error("Unknown aggregate action");
  }
  return readConsistently(db, userId, async ({ offset }) => {
    const start = monthStart(startYear, startMonth - 1, offset);
    const end = monthStart(endYear, endMonth, offset);
    const type = action === "getExpensesByCategory" ? "expense" : "income";
    const where = ["t.user_id = ?", "t.type = ?", "t.created_at >= ?", "t.created_at < ?"];
    const categoryTotals = new Map<string | null, CategoryTotal>();
    const nameTotals = new Map<string | null, NameTotal>();
    let total = new ExactDecimal(0);
    for await (const page of transactionPages<TransactionRow>(db, where, [
      userId,
      type,
      start,
      end,
    ])) {
      for (const row of page) {
        const amount = new ExactDecimal(row.amount);
        if (action === "getIncomeTotal") {
          total = total.add(amount);
        } else if (action === "getIncomeByName") {
          const name = row.name?.replace(/^ +| +$/g, "") || null;
          addTotal(nameTotals, name, amount, () => ({
            name,
            amount: new ExactDecimal(0),
            count: 0,
          }));
        } else {
          addCategory(categoryTotals, row, amount);
        }
      }
    }
    if (action === "getIncomeTotal") return total.toNumber();
    if (action === "getIncomeByName") return sortedTotals(nameTotals);
    return sortedTotals(categoryTotals);
  });
}

export async function dataAction(
  db: D1Database,
  userId: string,
  action: string,
  params: Params
): Promise<unknown> {
  const [scope, method, extra] = action.split(".");
  if (extra !== undefined) throw new Error("Unknown data action");
  switch (scope) {
    case "transactions":
      return transactionAction(db, userId, method, params);
    case "categories":
      return categoryAction(db, userId, method, params);
    case "aggregates":
      return aggregateAction(db, userId, method, params);
    default:
      throw new Error("Unknown data action");
  }
}

export async function createShortcutTransaction(
  db: D1Database,
  userId: string,
  amount: string,
  name: string | null,
  categoryName: string
): Promise<string> {
  const value = positiveDecimal(amount);
  if (
    value.gt(1_000_000_000) ||
    (name !== null && [...name].length > 200) ||
    !categoryName.trim() ||
    [...categoryName.trim()].length > 50
  ) {
    throw new Error("Invalid transaction input");
  }
  const id = crypto.randomUUID();
  const canonicalAmount = value.toFixed();
  const insert = `
    INSERT INTO transactions (id, user_id, amount, name, category_id, type, created_at)
    SELECT ?, ?, ?, ?, ?, 'expense', ? WHERE
  `;
  for (let attempt = 0; attempt < 8; attempt++) {
    const { revision } = await account(db, userId);
    const existing = await findCategoryByName(db, userId, categoryName);
    const now = Date.now();
    if (existing) {
      const row = await db
        .prepare(
          `${insert} EXISTS (
          SELECT 1 FROM user_categories WHERE id = ? AND user_id = ? AND type = 'expense'
            AND en_name IS ? AND zh_name IS ?
        ) RETURNING id`
        )
        .bind(
          id,
          userId,
          canonicalAmount,
          name,
          existing.id,
          now,
          existing.id,
          userId,
          existing.en_name ?? null,
          existing.zh_name ?? null
        )
        .first<{ id: string }>();
      if (row) return row.id;
      continue;
    }

    // Guard the lookup and limit against races, then atomically create the
    // category and use it. No write can interleave within a D1 batch.
    const categoryId = crypto.randomUUID();
    const [, created] = await db.batch<{ id: string }>([
      db
        .prepare(
          `
        INSERT INTO user_categories (id, user_id, emoji, en_name, zh_name, created_at)
        SELECT ?, ?, '❓', ?, ?, ? WHERE ${revisionExpression} = ?
          AND (SELECT count(*) FROM user_categories WHERE user_id = ?) < 250
      `
        )
        .bind(categoryId, userId, categoryName, categoryName, now, userId, revision, userId),
      db
        .prepare(
          `${insert} EXISTS (
        SELECT 1 FROM user_categories WHERE id = ? AND user_id = ?
      ) RETURNING id`
        )
        .bind(id, userId, canonicalAmount, name, categoryId, now, categoryId, userId),
    ]);
    if (created.results.length) return id;
    if ((await account(db, userId)).revision === revision)
      throw new Error("Category limit reached");
  }
  throw new Error("Account changed during the request");
}
