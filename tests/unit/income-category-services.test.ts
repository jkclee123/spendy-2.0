import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCategory, updateCategory } from "@/lib/services/categories";
import { createTransaction, updateTransaction } from "@/lib/services/transactions";
import { clearCatCache, readCatCache, writeCatCache } from "@/lib/catCache";
import type { UserCategory } from "@/types";

const { apiAction } = vi.hoisted(() => ({ apiAction: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiAction }));

beforeEach(() => {
  vi.resetAllMocks();
  apiAction.mockResolvedValue("transaction-id");
});

describe("income category services", () => {
  it.each([undefined, "expense", "income"] as const)("creates category type %s", async (type) => {
    await createCategory({ userId: "user", emoji: "$", name: "Salary", currentLang: "en", type });
    expect(apiAction).toHaveBeenCalledWith(
      "categories.createCategory",
      { type: type ?? "expense", emoji: "$", name: "Salary", currentLang: "en" },
      { userId: "user" }
    );
  });

  it("only updates the emoji and localized name, even if given a different type", async () => {
    const params = {
      categoryId: "cat",
      userId: "user",
      emoji: "$",
      name: "Salary",
      currentLang: "en" as const,
      type: "expense",
    };
    await updateCategory(params);
    expect(apiAction).toHaveBeenCalledWith(
      "categories.updateCategory",
      { categoryId: "cat", emoji: "$", name: "Salary", currentLang: "en" },
      { userId: "user" }
    );
  });

  it.each(["expense", "income"] as const)(
    "preserves %s category IDs in both actions",
    async (type) => {
      const params = {
        userId: "user",
        amount: 100,
        name: "Pay",
        categoryId: "cat",
        type,
        createdAt: 1,
        timezoneOffset: 480,
      };
      await createTransaction(params);
      await updateTransaction({ ...params, id: "tx" });
      const { userId, ...payload } = params;
      expect(apiAction).toHaveBeenNthCalledWith(1, "transactions.createTransaction", payload, {
        userId,
      });
      expect(apiAction).toHaveBeenNthCalledWith(
        2,
        "transactions.updateTransaction",
        { ...payload, id: "tx" },
        { userId }
      );
    }
  );

  it("omits the optional category when an income transaction has no category", async () => {
    await createTransaction({
      userId: "user",
      amount: 1,
      name: "",
      type: "income",
      createdAt: 1,
      timezoneOffset: 0,
    });
    expect(apiAction).toHaveBeenCalledWith(
      "transactions.createTransaction",
      { amount: 1, name: "", type: "income", createdAt: 1, timezoneOffset: 0 },
      { userId: "user" }
    );
  });

  it("ignores the old untyped cache and round-trips the versioned cache", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    try {
      storage.set("spendy:cat-cache:user", JSON.stringify({ data: [{ id: "old" }] }));
      expect(readCatCache("user")).toBeNull();
      const categories: UserCategory[] = [
        { id: "cat", user_id: "user", type: "income", emoji: "$", is_active: true, created_at: 1 },
      ];
      writeCatCache("user", categories);
      expect(readCatCache("user")).toEqual(categories);
      clearCatCache("user");
      expect(readCatCache("user")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
