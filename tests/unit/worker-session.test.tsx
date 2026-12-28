// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiAction, setApiUser } from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";
import { readChartCache, refreshChartCache } from "@/lib/chartCache";

const account = {
  id: "account",
  email: "example@example.com",
  user_metadata: { full_name: "Example" },
};
const fetchMock = vi.fn<typeof fetch>();

function SessionView() {
  const { user, isLoading, authError, signOut } = useAuth();
  return (
    <>
      <span>{isLoading ? "checking" : (user?.email ?? authError ?? "guest")}</span>
      {user && <button onClick={() => void signOut()}>Sign out</button>}
    </>
  );
}

function renderSession() {
  return render(
    <AuthProvider>
      <SessionView />
    </AuthProvider>
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  localStorage.clear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  setApiUser(undefined);
  vi.unstubAllGlobals();
});

describe("Worker session", () => {
  it("waits for session verification, forwards the expected account, and clears account data on logout", async () => {
    localStorage.setItem("spendy:txn-cache:account", '{"data":[]}');
    localStorage.setItem("spendy:cat-cache:v2:account", '{"data":[]}');
    localStorage.setItem("spendy:lang-pref:account", '"en"');
    localStorage.setItem("spendy:push-status:account", "true");
    localStorage.setItem("theme", "dark");
    await refreshChartCache("account", "overview", async () => 100);
    fetchMock
      .mockResolvedValueOnce(Response.json({ user: account }))
      .mockResolvedValueOnce(Response.json({ data: "system" }))
      .mockResolvedValueOnce(Response.json({ user: null }));

    renderSession();
    expect(screen.getByText("checking")).toBeTruthy();
    await screen.findByText(account.email);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/auth/me",
      expect.objectContaining({ cache: "no-store" })
    );
    const controller = new AbortController();
    await expect(apiAction("language.get", {}, { signal: controller.signal })).resolves.toBe(
      "system"
    );
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Spendy-User": account.id },
      body: JSON.stringify({ action: "language.get", params: {} }),
      signal: controller.signal,
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByText("guest");
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/api/auth/logout",
      expect.objectContaining({ method: "POST", headers: { "X-Spendy-User": account.id } })
    );
    expect(localStorage.getItem("spendy:txn-cache:account")).toBeNull();
    expect(localStorage.getItem("spendy:cat-cache:v2:account")).toBeNull();
    expect(localStorage.getItem("spendy:lang-pref:account")).toBeNull();
    expect(localStorage.getItem("spendy:push-status:account")).toBeNull();
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(readChartCache("account", "overview")).toBeUndefined();
  });

  it("checks the session again after an action detects revoked access", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ user: account }))
      .mockResolvedValueOnce(Response.json({ error: "Access revoked" }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ user: null }, { status: 403 }));
    renderSession();
    await screen.findByText(account.email);

    await act(async () => {
      await expect(apiAction("token.get")).rejects.toThrow();
    });
    expect(screen.getByText("not_allowed")).toBeTruthy();
  });

  it("preserves the verified account during a transport failure and recovers on reconnect", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ user: account }))
      .mockRejectedValueOnce(new TypeError("Network unavailable"))
      .mockResolvedValueOnce(Response.json({ user: null }));
    renderSession();
    await screen.findByText(account.email);
    await act(async () => window.dispatchEvent(new Event("online")));
    expect(screen.getByText(account.email)).toBeTruthy();

    await act(async () => window.dispatchEvent(new Event("online")));
    expect(screen.getByText("guest")).toBeTruthy();
  });
});
