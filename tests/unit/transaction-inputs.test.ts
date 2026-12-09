import { expect, it } from "vitest";
import { evaluateFormula } from "@/lib/evaluateFormula";
import { filterAmount, filterDate, readTransactionFilters } from "@/lib/transactionFilters";

it("evaluates decimal arithmetic with precedence and rounds cents", () => {
  expect(evaluateFormula("12.40 + 3 × 2 - .75")).toBe(17.65);
  expect(evaluateFormula("20÷-4+9")).toBe(4);
  expect(evaluateFormula("1/3")).toBe(0.33);
});

it.each(["", "3**2", "2+", "2  .3.4", "8/0", "1//2", "not arithmetic"])(
  "rejects invalid formula %s",
  (formula) => expect(evaluateFormula(formula)).toBeNull()
);

it("preserves zero and rejects nonfinite, incomplete, or malformed amounts", () => {
  expect(filterAmount("0")).toBe(0);
  for (const input of ["1e500", "NaN", "5foo", "-1", "1e", "0x4", " "]) {
    expect(filterAmount(input)).toBeUndefined();
  }
});

it("validates dates and filters from shared URLs", () => {
  expect(filterDate("2026-02-29")).toBeUndefined();
  expect(filterDate("2028-02-29", true)).toBe(new Date(2028, 1, 29, 23, 59, 59, 999).getTime());
  const filters = readTransactionFilters(
    new URLSearchParams(
      "type=income&maxAmount=0&minAmount=NaN&category=invalid&fromDate=2028-02-29"
    )
  );
  expect(filters).toMatchObject({
    type: "income",
    minAmount: "",
    maxAmount: "0",
    fromDate: "2028-02-29",
  });
  expect(filters.category).toBeUndefined();
});
