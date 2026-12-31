// @vitest-environment jsdom

import { act, cleanup, fireEvent, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "@/components/ui/Toast";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderToasts() {
  const { result, unmount } = renderHook(useToast, { wrapper: ToastProvider });
  const show = (...args: Parameters<typeof result.current.showToast>) => {
    let id = "";
    act(() => {
      id = result.current.showToast(...args);
    });
    return id;
  };
  return { result, unmount, show };
}

it("shows a status toast without a dismiss button and expires after three seconds", () => {
  const { result, show } = renderToasts();
  const toast = result.current;
  const id = show("Saved", "success");

  expect(typeof id).toBe("string");
  expect(result.current).toBe(toast);
  expect(screen.getByRole("alert").textContent).toBe("Saved");
  expect(screen.getByRole("alert").querySelector("svg")).not.toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  act(() => {
    vi.advanceTimersByTime(2999);
  });
  expect(screen.queryByRole("alert")).not.toBeNull();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("dismisses an action toast when its button is clicked and cancels expiration", () => {
  const { show } = renderToasts();
  const onClick = vi.fn();
  const onExpire = vi.fn();
  show("Deleted", "success", 5000, { label: "Undo", onClick, onExpire });

  const button = screen.getByRole("button", { name: "Undo" });
  act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
  });

  expect(screen.queryByRole("alert")).toBeNull();
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(onExpire).not.toHaveBeenCalled();
});

it("runs expiration once and ignores an action click after the timer wins", () => {
  const { show } = renderToasts();
  const onClick = vi.fn();
  const onExpire = vi.fn();
  show("Deleted", "success", 5000, { label: "Undo", onClick, onExpire });

  const button = screen.getByRole("button", { name: "Undo" });
  act(() => {
    vi.advanceTimersByTime(4999);
  });
  expect(onExpire).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(1);
    fireEvent.click(button);
  });

  expect(screen.queryByRole("alert")).toBeNull();
  expect(onExpire).toHaveBeenCalledTimes(1);
  expect(onClick).not.toHaveBeenCalled();
});

it("cancels an action and its expiration when dismissed by ID", () => {
  const { result, show } = renderToasts();
  const onClick = vi.fn();
  const onExpire = vi.fn();
  const id = show("Deleted", "success", 5000, { label: "Undo", onClick, onExpire });

  const button = screen.getByRole("button", { name: "Undo" });
  act(() => {
    result.current.dismissToast(id);
    fireEvent.click(button);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
  });

  expect(screen.queryByRole("alert")).toBeNull();
  expect(onClick).not.toHaveBeenCalled();
  expect(onExpire).not.toHaveBeenCalled();
});

it("clears pending timers when the provider unmounts", () => {
  const { unmount, show } = renderToasts();
  const onExpire = vi.fn();
  show("Deleted", "success", 5000, { label: "Undo", onClick: vi.fn(), onExpire });
  expect(vi.getTimerCount()).toBe(1);

  unmount();
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(5000);

  expect(onExpire).not.toHaveBeenCalled();
});
