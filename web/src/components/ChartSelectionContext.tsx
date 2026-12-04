import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { NormalizedRow } from "../adapters";
import { parseTs } from "../settings";

interface ChartSelection {
  chartId: string;
  timestamp: number;
}

interface ChartTimeRange {
  min: number;
  max: number;
}

interface ChartSelectionContextValue {
  selection: ChartSelection | null;
  timeRange: ChartTimeRange | null;
  focusedDeviceId: string | null;
  selectTimestamp: (chartId: string, timestamp: number) => void;
  clearSelection: (chartId?: string) => void;
  setFocusedDeviceId: (deviceId: string | null) => void;
}

const ChartSelectionContext = createContext<ChartSelectionContextValue | null>(null);

export function ChartSelectionProvider({
  rows,
  children,
  focusedDeviceId: controlledFocusedDeviceId,
  onFocusChange,
}: {
  rows: NormalizedRow[];
  children: ReactNode;
  focusedDeviceId?: string | null;
  onFocusChange?: (deviceId: string | null) => void;
}) {
  const [selection, setSelection] = useState<ChartSelection | null>(null);
  const [internalFocusedDeviceId, setInternalFocusedDeviceId] = useState<string | null>(null);
  const focusedDeviceId = onFocusChange ? controlledFocusedDeviceId ?? null : internalFocusedDeviceId;
  const setFocusedDeviceId = onFocusChange ?? setInternalFocusedDeviceId;
  const timeRange = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    for (const row of rows) {
      if (!row.ts) continue;
      const timestamp = parseTs(row.ts);
      if (!Number.isFinite(timestamp)) continue;
      min = Math.min(min, timestamp);
      max = Math.max(max, timestamp);
    }
    return Number.isFinite(min) && min < max ? { min, max } : null;
  }, [rows]);

  useEffect(() => {
    setSelection(null);
    if (!onFocusChange) setInternalFocusedDeviceId(null);
  }, [rows, onFocusChange]);

  const selectTimestamp = useCallback((chartId: string, timestamp: number) => {
    if (Number.isFinite(timestamp)) setSelection({ chartId, timestamp });
  }, []);
  const clearSelection = useCallback((chartId?: string) => {
    setSelection((current) => !chartId || current?.chartId === chartId ? null : current);
  }, []);
  const value = useMemo(() => ({
    selection, timeRange, focusedDeviceId, selectTimestamp, clearSelection, setFocusedDeviceId,
  }), [selection, timeRange, focusedDeviceId, selectTimestamp, clearSelection]);

  return <ChartSelectionContext.Provider value={value}>{children}</ChartSelectionContext.Provider>;
}

export function useChartSelection() {
  const context = useContext(ChartSelectionContext);
  if (!context) throw new Error("useChartSelection must be used within ChartSelectionProvider");
  return context;
}
