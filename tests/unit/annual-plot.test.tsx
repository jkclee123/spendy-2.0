// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AnnualPlot from "@/components/charts/AnnualPlot";

afterEach(cleanup);

const data = [
  { year: 2026, averageExpense: 2_000, unfilteredAverageExpense: 2_000, netIncome: 4_000 },
  { year: 2024, averageExpense: 1_000, unfilteredAverageExpense: 1_000, netIncome: -4_000 },
  { year: 2025, averageExpense: 3_000, unfilteredAverageExpense: 3_000, netIncome: 0 },
];

function setup(years = data) {
  const props = {
    data: years,
    selectedYear: 2026,
    onSelect: vi.fn(),
    expenseLabel: "Monthly average expense",
    netLabel: "Annual net income",
  };
  const { container, rerender } = render(<AnnualPlot {...props} />);
  const axis = container.querySelector("svg")!;
  const viewport = container.querySelector<HTMLDivElement>('[dir="rtl"]')!;
  const plot = viewport.querySelector("svg")!;
  return {
    axis,
    viewport,
    plot,
    onSelect: props.onSelect,
    update: (changes: Partial<typeof props>) => rerender(<AnnualPlot {...props} {...changes} />),
  };
}

it("orders years, plots both series on one signed scale and keeps the currency axis fixed", () => {
  const { axis, viewport, plot } = setup();
  expect(viewport.contains(axis)).toBe(false);
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "2024",
    "2025",
    "2026",
  ]);
  expect(viewport.firstElementChild?.getAttribute("dir")).toBe("ltr");
  expect(axis.textContent).toContain("-$4K");
  expect(axis.textContent).toContain("$4K");
  expect([...plot.querySelectorAll("polyline")].map((line) => line.getAttribute("stroke"))).toEqual(
    ["#ef4444", "#a855f7"]
  );
  const zero = [...axis.querySelectorAll("text")].find((label) => label.textContent === "$0");
  const zeroLine = plot.querySelector('line[stroke-width="1.5"]');
  const netPoints = plot.querySelectorAll('circle[fill="#a855f7"]');
  expect(zeroLine?.getAttribute("y1")).toBe(zero?.getAttribute("y"));
  expect(netPoints[1].getAttribute("cy")).toBe(zero?.getAttribute("y"));
  expect(Number(netPoints[0].getAttribute("cy"))).toBeGreaterThan(Number(zero?.getAttribute("y")));
  expect(Number(netPoints[2].getAttribute("cy"))).toBeLessThan(Number(zero?.getAttribute("y")));
  expect(netPoints[2].getAttribute("r")).toBe("6");
});

it("sizes the scroll strip for five years on mobile and preserves it on a filter update", () => {
  const years = Array.from({ length: 8 }, (_, index) => ({
    ...data[0],
    netIncome: 50,
    year: 2019 + index,
  }));
  const { viewport, update, onSelect, plot } = setup(years);
  const content = viewport.firstElementChild as HTMLElement;
  expect(viewport.classList.contains("overflow-x-auto")).toBe(true);
  expect(viewport.classList.contains("[--annual-visible-years:5]")).toBe(true);
  expect(viewport.classList.contains("md:[--annual-visible-years:10]")).toBe(true);
  expect(content.style.width).toContain("800%");
  expect(viewport.closest("[data-no-page-swipe]")).toBeTruthy();
  viewport.scrollLeft = -90;
  fireEvent.scroll(viewport);
  const points = () =>
    [...plot.querySelectorAll("polyline")].map((line) => line.getAttribute("points"));
  const [red, purple] = points();
  update({ data: years.map((point) => ({ ...point, averageExpense: 0 })) });
  expect(points()[0]).not.toBe(red);
  expect(points()[1]).toBe(purple);
  expect(content.parentElement).toBe(viewport);
  expect(viewport.scrollLeft).toBe(-90);
  expect(onSelect).not.toHaveBeenCalled();
});

it("selects years by tap or keyboard button activation and ignores drags and cancellation", () => {
  const { onSelect, update } = setup();
  const earlier = screen.getByRole("button", {
    name: "2024, Monthly average expense $1,000.00, Annual net income -$4,000.00",
  });
  const later = screen.getByRole("button", { name: /^2026/ });
  expect(later.getAttribute("aria-pressed")).toBe("true");
  const start = { clientX: 45, clientY: 50, isPrimary: true, pointerType: "touch" };
  fireEvent.pointerDown(earlier, start);
  fireEvent.pointerMove(earlier, { ...start, clientX: 80 });
  fireEvent.pointerUp(earlier, start);
  fireEvent.click(earlier, { detail: 1 });
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.pointerDown(earlier, start);
  fireEvent.pointerCancel(earlier, start);
  fireEvent.click(earlier, { detail: 1 });
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.pointerDown(earlier, start);
  fireEvent.pointerUp(earlier, start);
  fireEvent.click(earlier, { detail: 1 });
  expect(onSelect).toHaveBeenLastCalledWith(2024);
  update({ selectedYear: 2024 });
  expect(earlier.getAttribute("aria-pressed")).toBe("true");
  expect(later.getAttribute("aria-pressed")).toBe("false");
  later.focus();
  expect(document.activeElement).toBe(later);
  fireEvent.click(later, { detail: 0 });
  expect(onSelect.mock.calls).toEqual([[2024], [2026]]);
});

it("shows both selected markers for a single year with zero values", () => {
  const { axis, plot } = setup([
    { year: 2026, averageExpense: 0, unfilteredAverageExpense: 0, netIncome: 0 },
  ]);
  const [expense, net] = plot.querySelectorAll("circle");
  expect(expense.getAttribute("cx")).toBe("50%");
  expect(net.getAttribute("cx")).toBe("50%");
  expect(expense.getAttribute("cy")).toBe(net.getAttribute("cy"));
  expect(Number(expense.getAttribute("r"))).toBeGreaterThan(Number(net.getAttribute("r")));
  expect(axis.querySelectorAll("text").length).toBeGreaterThan(1);
  expect(screen.getByRole("button").getAttribute("aria-pressed")).toBe("true");
});
