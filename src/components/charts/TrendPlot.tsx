import type { Dispatch, ReactElement, SetStateAction } from "react";
import {
  ComposedChart,
  ReferenceLine,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";

interface TrendPlotProps {
  chartData: Record<string, number | string | null>[];
  isDarkMode: boolean;
  setPinnedMonth: Dispatch<SetStateAction<{ index: number } | null>>;
  yAxisTicks: number[];
  tooltip: ReactElement;
  series: { key: string; label: string; color: string }[];
  comparing: boolean;
}

export default function TrendPlot({
  chartData,
  isDarkMode,
  setPinnedMonth,
  yAxisTicks,
  tooltip,
  series,
  comparing,
}: TrendPlotProps) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} aspect={undefined}>
      <ComposedChart
        data={chartData}
        margin={{ top: 16, right: 8, left: 0, bottom: 0 }}
        onTouchMove={(state) => {
          if (state.activeTooltipIndex == null) return;
          const index = Number(state.activeTooltipIndex);
          if (!Number.isInteger(index) || !chartData[index]) return;
          setPinnedMonth({ index });
        }}
        onMouseMove={(state) => {
          if (state.activeTooltipIndex == null) return;
          const index = Number(state.activeTooltipIndex);
          if (!Number.isInteger(index) || !chartData[index]) return;
          setPinnedMonth((previous) => (previous && previous.index !== index ? null : previous));
        }}
        onClick={(state) => {
          if (state.activeTooltipIndex == null) return;
          const index = Number(state.activeTooltipIndex);
          if (!Number.isInteger(index) || !chartData[index]) return;
          setPinnedMonth((previous) => (previous && previous.index === index ? null : { index }));
        }}
      >
        <CartesianGrid stroke={isDarkMode ? "#374151" : "#E8E8E8"} vertical={false} />
        <XAxis
          dataKey="monthLabel"
          tick={{ fontSize: 12, fill: "#808080" }}
          tickLine={false}
          axisLine={false}
          padding={{ left: 12, right: 12 }}
          minTickGap={8}
          interval="preserveStartEnd"
        />
        <YAxis
          orientation="left"
          ticks={yAxisTicks}
          interval={0}
          domain={[yAxisTicks[0], yAxisTicks[yAxisTicks.length - 1]]}
          tickFormatter={(value) => {
            const sign = value < 0 ? "-" : "";
            const amount = Math.abs(value);
            if (amount >= 1000) {
              const k = amount / 1000;
              return `${sign}$${Number.isInteger(k) ? k : k.toFixed(1)}k`;
            }
            return `${sign}$${amount}`;
          }}
          tick={{ fontSize: 12, fill: "#808080" }}
          tickLine={false}
          axisLine={false}
          width="auto"
        />
        <ReferenceLine y={0} stroke={isDarkMode ? "#9ca3af" : "#6b7280"} strokeWidth={1.5} />
        <Tooltip content={tooltip} cursor={{ stroke: isDarkMode ? "#9ca3af" : "#6b7280" }} />
        <Legend
          wrapperStyle={{ paddingTop: "10px" }}
          formatter={(value: string, entry) => <span style={{ color: entry.color }}>{value}</span>}
        />
        {series.map((s, index) => (
          <Line
            key={s.key}
            type="linear"
            isAnimationActive={false}
            dataKey={s.key}
            name={s.label}
            stroke={s.color}
            zIndex={comparing && index === 0 ? 401 : 400}
            strokeWidth={2.5}
            dot={{ r: 3, fill: s.color, strokeWidth: 0 }}
            activeDot={{ r: 5, fill: s.color }}
          />
        ))}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
