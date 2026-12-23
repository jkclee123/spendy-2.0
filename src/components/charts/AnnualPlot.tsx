import { useRef, type PointerEvent } from "react";
import { formatCurrency } from "@/lib/currency";

interface AnnualPoint {
  year: number;
  averageExpense: number;
  unfilteredAverageExpense: number;
  netIncome: number;
}

interface AnnualPlotProps {
  data: AnnualPoint[];
  selectedYear: number;
  onSelect: (year: number) => void;
  expenseLabel: string;
  netLabel: string;
}

const HEIGHT = 224;
const PADDING = 12;
const SERIES = [
  { key: "averageExpense", color: "#ef4444" },
  { key: "netIncome", color: "#a855f7" },
] as const;
const axisCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

function getTicks(data: AnnualPoint[]) {
  let min = 0;
  let max = 0;
  // Keep the net income line in place when expenses are filtered.
  for (const { unfilteredAverageExpense, netIncome } of data) {
    min = Math.min(min, unfilteredAverageExpense, netIncome);
    max = Math.max(max, unfilteredAverageExpense, netIncome);
  }
  const roughStep = Math.max(((max - min || 1) * 1.1) / 6, 0.01);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const factor = [1, 2, 5].find((factor) => factor * magnitude >= roughStep) ?? 10;
  const step = factor * magnitude;
  const first = Math.floor(min / step);
  const last = Math.ceil((max - min === 0 ? 1 : max) / step);
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}

export default function AnnualPlot({
  data,
  selectedYear,
  onSelect,
  expenseLabel,
  netLabel,
}: AnnualPlotProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; scrollLeft: number; moved: boolean } | null>(null);
  const years = data.toSorted((a, b) => a.year - b.year);
  if (years.length === 0) return null;

  const ticks = getTicks(years);
  const min = ticks[0];
  const max = ticks[ticks.length - 1];
  const y = (value: number) => PADDING + ((max - value) / (max - min)) * (HEIGHT - 2 * PADDING);
  const x = (index: number) => ((index + 0.5) / years.length) * 100;
  const selectedIndex = years.findIndex(({ year }) => year === selectedYear);

  function trackMovement(event: PointerEvent<HTMLDivElement>) {
    const start = press.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) {
      start.moved = true;
    }
  }

  return (
    <div data-no-page-swipe className="flex min-w-0">
      <svg
        aria-hidden="true"
        className="w-[4.25rem] shrink-0 fill-gray-500 text-xs dark:fill-gray-400"
        height={HEIGHT}
      >
        {ticks.map((value) => (
          <text
            key={value}
            x="100%"
            dx={-6}
            y={y(value)}
            textAnchor="end"
            dominantBaseline="central"
          >
            {axisCurrency.format(value)}
          </text>
        ))}
      </svg>
      {/* RTL starts the scroller at the latest year. The plot keeps its left-to-right order. */}
      <div
        ref={viewport}
        dir="rtl"
        className="min-w-0 flex-1 select-none overflow-x-auto overscroll-x-contain [--annual-visible-years:5] md:[--annual-visible-years:10]"
        onPointerDown={(event) => {
          press.current = {
            x: event.clientX,
            y: event.clientY,
            scrollLeft: event.currentTarget.scrollLeft,
            moved: !event.isPrimary,
          };
        }}
        onPointerMove={trackMovement}
        onPointerUp={trackMovement}
        onPointerCancel={() => {
          if (press.current) press.current.moved = true;
        }}
      >
        <div
          dir="ltr"
          className="relative pb-9"
          style={{ width: `max(100%, calc(${years.length * 100}% / var(--annual-visible-years)))` }}
        >
          <svg aria-hidden="true" className="block w-full" height={HEIGHT}>
            {ticks.map((value) => (
              <line
                key={value}
                x2="100%"
                y1={y(value)}
                y2={y(value)}
                className={
                  value === 0
                    ? "stroke-gray-500 dark:stroke-gray-400"
                    : "stroke-gray-200 dark:stroke-gray-700"
                }
                strokeWidth={value === 0 ? 1.5 : 1}
              />
            ))}
            {selectedIndex >= 0 && (
              <line
                x1={`${x(selectedIndex)}%`}
                x2={`${x(selectedIndex)}%`}
                y1={PADDING}
                y2={HEIGHT - PADDING}
                className="stroke-gray-400 dark:stroke-gray-500"
                strokeDasharray="4 4"
              />
            )}
            <svg
              width="100%"
              height={HEIGHT}
              viewBox={`0 0 100 ${HEIGHT}`}
              preserveAspectRatio="none"
            >
              {SERIES.map(({ key, color }) => (
                <polyline
                  key={key}
                  points={years.map((point, index) => `${x(index)},${y(point[key])}`).join(" ")}
                  fill="none"
                  stroke={color}
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            {years.map((point, index) =>
              SERIES.map(({ key, color }) => (
                <circle
                  key={`${point.year}-${key}`}
                  cx={`${x(index)}%`}
                  cy={y(point[key])}
                  r={
                    (point.year === selectedYear ? 6 : 3) +
                    (key === "averageExpense" && point.averageExpense === point.netIncome ? 2 : 0)
                  }
                  fill={color}
                  className="stroke-white dark:stroke-gray-800"
                />
              ))
            )}
          </svg>
          <div className="absolute inset-0 grid grid-flow-col auto-cols-fr">
            {years.map(({ year, averageExpense, netIncome }) => (
              <button
                key={year}
                type="button"
                aria-label={`${year}, ${expenseLabel} ${formatCurrency(averageExpense)}, ${netLabel} ${formatCurrency(netIncome)}`}
                aria-pressed={selectedYear === year}
                className="flex min-w-0 items-end justify-center rounded-sm pb-2 text-xs text-gray-500 outline-blue-500 -outline-offset-2 focus-visible:outline aria-pressed:font-semibold aria-pressed:text-gray-900 dark:text-gray-400 dark:aria-pressed:text-gray-100"
                onClick={(event) => {
                  const start = press.current;
                  press.current = null;
                  if (
                    event.detail === 0 ||
                    !start ||
                    (!start.moved && start.scrollLeft === viewport.current?.scrollLeft)
                  ) {
                    onSelect(year);
                  }
                }}
              >
                {year}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
