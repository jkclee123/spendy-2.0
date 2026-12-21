// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TransactionDraftProvider } from "@/components/transactions/TransactionDraftProvider";
import { TransactionForm } from "@/components/transactions/TransactionForm";
import { TransactionCreatePage } from "@/pages/TransactionCreatePage";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  userId: "user",
  showToast: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: mocks.userId } }),
}));
vi.mock("@/hooks/useLanguage", () => ({ useLanguage: () => ({ lang: "en" }) }));
vi.mock("@/hooks/useUserCategories", () => ({
  useUserCategories: () => ({
    activeCategories: [
      { id: "shopping", type: "expense", en_name: "Shopping" },
      { id: "salary", type: "income", en_name: "Salary" },
    ],
    isLoading: false,
  }),
}));
vi.mock("@/lib/services/transactions", () => ({ createTransaction: mocks.create }));
vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const modifiedDateTime = "2025-02-03T12:34";

function Session({ userId, preview = false }: { userId?: string; preview?: boolean }) {
  if (!userId) return null;
  return (
    <TransactionDraftProvider userId={userId}>
      <Link to="/transactions/create">Add tab</Link>
      <Link to="/charts">Charts tab</Link>
      <Link to="/transactions/update/example">Edit transaction</Link>
      <Routes>
        <Route path="/transactions/create" element={<TransactionCreatePage />} />
        <Route path="/transactions" element={<p>Transactions screen</p>} />
        <Route
          path="/charts"
          element={preview ? <TransactionCreatePage /> : <p>Charts screen</p>}
        />
        <Route
          path="/transactions/update/example"
          element={
            <TransactionForm
              userId={userId}
              initialData={{
                id: "example",
                user_id: userId,
                type: "expense",
                name: "Edit name",
                category_id: "shopping",
                amount: 20,
                created_at: Date.UTC(2024, 0, 1),
              }}
            />
          }
        />
      </Routes>
    </TransactionDraftProvider>
  );
}

function App({ userId = "user", preview = false }: { userId?: string | null; preview?: boolean }) {
  return (
    <MemoryRouter initialEntries={["/transactions/create"]}>
      <Session userId={userId ?? undefined} preview={preview} />
    </MemoryRouter>
  );
}

function tab(name: string) {
  fireEvent.click(screen.getByRole("link", { name }));
}

function field(name: string) {
  return screen.getByLabelText(new RegExp(`^${name}`)) as HTMLInputElement | HTMLSelectElement;
}

function fillDraft() {
  fireEvent.click(screen.getByRole("button", { name: "income" }));
  fireEvent.change(field("amount"), { target: { value: "30×2+5" } });
  fireEvent.change(field("category"), { target: { value: "salary" } });
  fireEvent.change(field("name"), { target: { value: "December salary" } });
  fireEvent.change(field("dateTime"), { target: { value: modifiedDateTime } });
}

function expectFilledDraft() {
  expect(field("amount").value).toBe("30×2+5");
  expect(field("category").value).toBe("salary");
  expect(field("name").value).toBe("December salary");
  expect(field("dateTime").value).toBe(modifiedDateTime);
}

function expectEmptyDraft() {
  expect(field("amount").value).toBe("");
  expect(field("category").value).toBe("");
  expect(field("name").value).toBe("");
  expect(field("dateTime").value).not.toBe(modifiedDateTime);
  expect(screen.getByRole("option", { name: "Shopping" })).toBeTruthy();
}

beforeEach(() => {
  mocks.userId = "user";
  mocks.create.mockReset().mockResolvedValue(undefined);
  mocks.showToast.mockReset();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps form fields through navigation and discarded previews and clears them on cancel", () => {
  const view = render(<App preview />);
  fillDraft();
  tab("Charts tab");
  expectFilledDraft();

  view.rerender(<App />);
  expect(screen.getByText("Charts screen")).toBeTruthy();
  tab("Add tab");
  expectFilledDraft();

  fireEvent.click(screen.getByRole("button", { name: "cancel" }));
  expect(screen.getByText("Transactions screen")).toBeTruthy();
  tab("Add tab");
  expectEmptyDraft();
});

it("uses a fresh default date after a preview and submits the current time for an untouched date", async () => {
  vi.useFakeTimers();
  const morning = new Date(2026, 11, 19, 8, 20);
  const afternoon = new Date(2026, 11, 19, 14, 45);
  vi.setSystemTime(morning);
  const view = render(<App preview />);
  tab("Charts tab");
  expect(field("dateTime").value).toBe("2026-12-19T08:20");

  view.rerender(<App />);
  vi.setSystemTime(afternoon);
  tab("Add tab");
  expect(field("dateTime").value).toBe("2026-12-19T14:45");
  fireEvent.change(field("amount"), { target: { value: "4" } });
  fireEvent.change(field("category"), { target: { value: "shopping" } });

  const submittedAt = new Date(2026, 11, 19, 15, 0);
  vi.setSystemTime(submittedAt);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "create" })));
  expect(mocks.create).toHaveBeenCalledWith(
    expect.objectContaining({ createdAt: submittedAt.getTime() })
  );
});

it("preserves a failed save and clears the draft after a successful retry", async () => {
  render(<App />);
  fillDraft();
  mocks.create.mockRejectedValueOnce(new Error("Save failed"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "create" })));
  expect(screen.getByText("Save failed")).toBeTruthy();
  tab("Charts tab");
  tab("Add tab");
  expectFilledDraft();

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "create" })));
  expect(mocks.create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      amount: 65,
      categoryId: "salary",
      createdAt: new Date(modifiedDateTime).getTime(),
      name: "December salary",
      type: "income",
    })
  );
  expect(screen.getByText("Transactions screen")).toBeTruthy();
  tab("Add tab");
  expectEmptyDraft();
});

it("keeps a pending save across navigation and clears the draft without navigating from another tab", async () => {
  let saved: () => void = () => {};
  mocks.create.mockReturnValueOnce(new Promise<void>((resolve) => (saved = resolve)));
  render(<App />);
  fillDraft();

  fireEvent.click(screen.getByRole("button", { name: "create" }));
  tab("Charts tab");
  tab("Add tab");
  expectFilledDraft();
  expect((screen.getByRole("button", { name: "creating" }) as HTMLButtonElement).disabled).toBe(
    true
  );

  tab("Charts tab");
  await act(async () => saved());
  expect(screen.getByText("Charts screen")).toBeTruthy();
  tab("Add tab");
  expectEmptyDraft();
});

it("keeps the update form independent of the Add draft", () => {
  render(<App />);
  fillDraft();
  tab("Edit transaction");
  expect(field("amount").value).toBe("20");
  expect(field("name").value).toBe("Edit name");
  expect(field("category").value).toBe("shopping");
  fireEvent.change(field("name"), { target: { value: "Edited" } });
  tab("Add tab");
  expectFilledDraft();
});

it("clears the draft on account change and logout", () => {
  const view = render(<App />);
  fillDraft();
  mocks.userId = "another-user";
  view.rerender(<App userId="another-user" />);
  expectEmptyDraft();

  fillDraft();
  view.rerender(<App userId={null} />);
  view.rerender(<App userId="another-user" />);
  expectEmptyDraft();
});
