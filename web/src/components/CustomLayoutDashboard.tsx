/**
 * Custom-layout dashboard renderer.
 *
 * Renders a LayoutConfig with arbitrary panel types (chart, gauge, text, image)
 * using react-grid-layout for positioning. This supports per-source custom layouts
 * like the Kashimadai column-per-device style.
 */
import { useCallback, useMemo, useState, useRef, useEffect, useId } from "react";
import { Line } from "react-chartjs-2";
import { ResponsiveGridLayout, useContainerWidth, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";

import type { NormalizedRow } from "../adapters";
import type { EventRow } from "../types";
import type {
  ChartPanelConfig,
  GaugePanelConfig,
  ImagePanelConfig,
  LayoutConfig,
  LayoutPanel,
  TextPanelConfig,
} from "../layoutConfig";
import { resolveDeviceFilter, resolveGaugeRanges } from "../layoutConfig";
import { BatteryGauge } from "./BatteryGauge";
import { ChartValueReadout } from "./ChartValueReadout";
import { useChartSelection } from "./ChartSelectionContext";
import { applyDeviceFocus } from "../chartFocus";
import { findClosestChartTimestamp, MAX_CONNECTED_GAP_MS } from "../chartReadout";
import { deviceDisplayName, getOwnValue, parseTs, type PanelSettings, type DeviceColorMap } from "../settings";

const SINGLE_SERIES_METRICS = new Set(["battery_v", "air_temp_c", "precip_1h_mm", "sunshine_1h_h"]);

function getEventLabelYAdjust(): number {
  // Scriptable yAdjust anchored to chart height so label stays near top
  // independent of window size.
  const scriptable = (ctx: { chart?: { chartArea?: { top: number; bottom: number } } }) => {
    const area = ctx?.chart?.chartArea;
    if (!area) return -8;
    const height = Math.max(0, area.bottom - area.top);
    return -Math.max(8, Math.floor(height / 2) - 6);
  };
  return scriptable as unknown as number;
}

// ─── Main Component ─────────────────────────────────────────────────────────

interface CustomLayoutProps {
  layout: LayoutConfig;
  rows: NormalizedRow[];
  events: EventRow[];
  panelSettings?: Record<string, PanelSettings>;
  deviceColors?: DeviceColorMap;
  deviceNames?: Record<string, string>;
  showEventLabels?: boolean;
  bgColor?: string;
  chartBgColor?: string;
  onLayoutChange?: (panels: LayoutPanel[]) => void;
  textOverrides?: Record<string, string>;
  onTextEdit?: (panelId: string, content: string) => void;
  onRemoveTextPanel?: (panelId: string) => void;
  readOnly?: boolean;
}

export function CustomLayoutDashboard({
  layout,
  rows,
  events,
  panelSettings,
  deviceColors,
  deviceNames,
  showEventLabels = true,
  bgColor,
  chartBgColor,
  onLayoutChange,
  textOverrides,
  onTextEdit,
  onRemoveTextPanel,
  readOnly,
}: CustomLayoutProps) {
  const { width, containerRef } = useContainerWidth();
  const cols = layout.cols ?? 12;
  const bg = bgColor || (layout.bg ?? "#1a1a1a");
  const surface = chartBgColor || (layout.surface ?? "#2a2a2a");
  const textColor = layout.textColor ?? "#ffffff";

  const maxRow = useMemo(() => {
    let max = 0;
    for (const p of layout.panels) {
      const bottom = p.position.y + p.position.h;
      if (bottom > max) max = bottom;
    }
    return max;
  }, [layout.panels]);

  const viewportH = typeof window !== "undefined" ? window.innerHeight - 80 : 800;
  const isCompact = width > 0 && width < 1200;
  const rowHeight = Math.max(72, Math.floor(viewportH / Math.max(maxRow, 1)));

  const initialLayout = useMemo(() => layout.panels.map((p) => ({
    i: p.id,
    x: p.position.x,
    y: p.position.y,
    w: p.position.w,
    h: p.position.h,
    minW: 1,
    minH: 1,
  })), [layout.panels]);

  const handleLayoutChange = useCallback((newLayout: Layout) => {
    if (!onLayoutChange) return;
    const updated = layout.panels.map((panel) => {
      const item = newLayout.find((l) => l.i === panel.id);
      if (!item) return panel;
      return { ...panel, position: { x: item.x, y: item.y, w: item.w, h: item.h } };
    });
    onLayoutChange(updated);
  }, [layout.panels, onLayoutChange]);

  return (
    <div
      ref={containerRef as React.Ref<HTMLDivElement>}
      style={{ background: bg, color: textColor, minHeight: isCompact ? "auto" : "100vh" }}
    >
      {width > 0 && isCompact ? (
        <div className="flex flex-col gap-1">
          {layout.panels.map((panel) => (
            <div key={panel.id} style={panel.type === "text"
              ? { minHeight: 48 }
              : { height: panel.type === "gauge" ? 150 : 220 }}>
              <PanelRenderer
                panel={panel}
                layout={layout}
                rows={rows}
                events={events}
                surface={surface}
                textColor={textColor}
                panelSettings={getOwnValue(panelSettings, panel.id)}
                deviceColors={deviceColors ?? {}}
                deviceNames={deviceNames}
                devices={layout.devices}
                deviceLabels={layout.deviceLabels ?? layout.devices}
                showEventLabels={showEventLabels}
                textOverrides={textOverrides}
                onTextEdit={onTextEdit}
                onRemoveTextPanel={onRemoveTextPanel}
                readOnly={readOnly}
              />
            </div>
          ))}
        </div>
      ) : width > 0 && (
        <ResponsiveGridLayout
          width={width}
          className="layout"
          layouts={{ lg: initialLayout, md: initialLayout, sm: initialLayout }}
          breakpoints={{ lg: 996, md: 768, sm: 480 }}
          cols={{ lg: cols, md: Math.max(4, Math.floor(cols / 2)), sm: 2 }}
          rowHeight={rowHeight}
          onLayoutChange={readOnly ? undefined : handleLayoutChange}
          dragConfig={{ handle: ".panel-drag-handle", enabled: !readOnly }}
          resizeConfig={{ enabled: !readOnly, handles: ["se"] }}
          margin={[4, 4]}
        >
          {layout.panels.map((panel) => (
            <div key={panel.id}>
              <PanelRenderer
                panel={panel}
                layout={layout}
                rows={rows}
                events={events}
                surface={surface}
                textColor={textColor}
                panelSettings={getOwnValue(panelSettings, panel.id)}
                deviceColors={deviceColors ?? {}}
                deviceNames={deviceNames}
                devices={layout.devices}
                deviceLabels={layout.deviceLabels ?? layout.devices}
                showEventLabels={showEventLabels}
                textOverrides={textOverrides}
                onTextEdit={onTextEdit}
                onRemoveTextPanel={onRemoveTextPanel}
                readOnly={readOnly}
              />
            </div>
          ))}
        </ResponsiveGridLayout>
      )}
    </div>
  );
}

// ─── Panel Router ───────────────────────────────────────────────────────────

function PanelRenderer({
  panel,
  layout,
  rows,
  events,
  surface,
  textColor,
  panelSettings,
  deviceColors,
  deviceNames,
  devices,
  deviceLabels,
  showEventLabels,
  textOverrides,
  onTextEdit,
  onRemoveTextPanel,
  readOnly,
}: {
  panel: LayoutPanel;
  layout: LayoutConfig;
  rows: NormalizedRow[];
  events: EventRow[];
  surface: string;
  textColor: string;
  panelSettings?: PanelSettings;
  deviceColors: DeviceColorMap;
  deviceNames?: Record<string, string>;
  devices?: string[];
  deviceLabels?: string[];
  showEventLabels: boolean;
  textOverrides?: Record<string, string>;
  onTextEdit?: (panelId: string, content: string) => void;
  onRemoveTextPanel?: (panelId: string) => void;
  readOnly?: boolean;
}) {
  switch (panel.type) {
    case "text":
      return (
        <TextPanel
          panel={panel}
          textColor={textColor}
          deviceLabels={deviceLabels}
          overrideContent={getOwnValue(textOverrides, panel.id)}
          onEdit={readOnly ? undefined : onTextEdit}
          onRemove={readOnly ? undefined : onRemoveTextPanel}
          readOnly={readOnly}
        />
      );
    case "image":
      return <ImagePanel panel={panel} surface={surface} />;
    case "gauge":
      return <GaugePanel panel={panel} layout={layout} rows={rows} surface={surface} textColor={textColor} devices={devices} deviceNames={deviceNames} />;
    case "chart": {
      const chart = (
        <ChartPanel
          panel={panel}
          rows={rows}
          events={events}
          surface={surface}
          textColor={textColor}
          panelSettings={panelSettings}
          deviceColors={deviceColors}
          deviceNames={deviceNames}
          devices={devices}
          showEventLabels={showEventLabels}
          readOnly={readOnly}
        />
      );
      if (panel.id.startsWith("user-chart-") && onRemoveTextPanel && !readOnly) {
        return (
          <div className="group relative h-full">
            {chart}
            <div className="panel-controls absolute top-1 right-1 flex opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
              <button
                onClick={(e) => { e.stopPropagation(); onRemoveTextPanel(panel.id); }}
                className="px-1.5 py-0.5 rounded bg-rose-600/80 text-white text-[10px] hover:bg-rose-700"
                title="削除"
                aria-label="追加したグラフを削除"
              >✕</button>
            </div>
          </div>
        );
      }
      return chart;
    }
  }
}

// ─── Text Panel ─────────────────────────────────────────────────────────────

function TextPanel({
  panel,
  textColor,
  deviceLabels,
  overrideContent,
  onEdit,
  onRemove,
  readOnly,
}: {
  panel: TextPanelConfig;
  textColor: string;
  deviceLabels?: string[];
  overrideContent?: string;
  onEdit?: (panelId: string, content: string) => void;
  onRemove?: (panelId: string) => void;
  readOnly?: boolean;
}) {
  const resolvedContent = panel.contentRef !== undefined && deviceLabels?.[panel.contentRef]
    ? deviceLabels[panel.contentRef]
    : (panel.content ?? "");
  const content = overrideContent ?? resolvedContent;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isUserPanel = panel.id.startsWith("user-text-");

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    }
  }, [editing]);

  const handleSave = () => {
    onEdit?.(panel.id, draft);
    setEditing(false);
  };

  const handleCancel = () => {
    setDraft(content);
    setEditing(false);
  };

  if (editing) {
    return (
      <div
        className="flex flex-col h-full px-2 py-1 gap-1"
        style={{ color: textColor }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleSave();
            if (e.key === "Escape") handleCancel();
          }}
          className="flex-1 resize-none rounded border border-indigo-400 bg-black/30 px-2 py-1 text-inherit outline-none focus:border-indigo-300"
          style={{ fontSize: panel.fontSize ?? "1rem" }}
        />
        <div className="flex gap-1 justify-end">
          <button
            onClick={handleSave}
            className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] hover:bg-indigo-700"
          >
            保存
          </button>
          <button
            onClick={handleCancel}
            className="px-2 py-0.5 rounded bg-slate-600 text-white text-[10px] hover:bg-slate-700"
          >
            キャンセル
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`group relative flex items-center h-full px-2 ${readOnly ? "" : "panel-drag-handle cursor-move"}`}
      style={{
        color: textColor,
        fontSize: panel.fontSize ?? "1rem",
        textAlign: panel.align ?? "left",
        whiteSpace: "pre-line",
        lineHeight: 1.3,
        justifyContent: panel.align === "center" ? "center" : panel.align === "right" ? "flex-end" : "flex-start",
      }}
      onDoubleClick={() => {
        if (!onEdit || readOnly) return;
        setDraft(content);
        setEditing(true);
      }}
    >
      {content}
      {onEdit && !readOnly && (
        <div className="panel-controls absolute top-0 right-0 flex gap-0.5 p-0.5 opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
          <button
            onClick={(e) => { e.stopPropagation(); setDraft(content); setEditing(true); }}
            className="px-1.5 py-0.5 rounded bg-indigo-600/80 text-white text-[10px] hover:bg-indigo-700"
            title="編集"
            aria-label="テキストパネルを編集"
          >
            ✎
          </button>
          {isUserPanel && onRemove && (
            <button
              onClick={(e) => { e.stopPropagation(); onRemove(panel.id); }}
              className="px-1.5 py-0.5 rounded bg-rose-600/80 text-white text-[10px] hover:bg-rose-700"
              title="削除"
              aria-label="テキストパネルを削除"
            >
              ✕
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Image Panel ────────────────────────────────────────────────────────────

function ImagePanel({ panel, surface }: { panel: ImagePanelConfig; surface: string }) {
  return (
    <div
      className="h-full w-full rounded overflow-hidden panel-drag-handle cursor-move"
      style={{ background: surface }}
    >
      <img
        src={panel.src}
        alt={panel.alt ?? ""}
        className="w-full h-full"
        style={{ objectFit: panel.fit ?? "contain" }}
      />
    </div>
  );
}

// ─── Gauge Panel ────────────────────────────────────────────────────────────

function GaugePanel({
  panel,
  layout,
  rows,
  surface,
  textColor,
  devices,
  deviceNames,
}: {
  panel: GaugePanelConfig;
  layout: LayoutConfig;
  rows: NormalizedRow[];
  surface: string;
  textColor: string;
  devices?: string[];
  deviceNames?: Record<string, string>;
}) {
  const metric = panel.metric ?? "battery_v";
  const ranges = resolveGaugeRanges(panel, layout);
  const df = resolveDeviceFilter(panel, devices);

  // Get the latest value for the filtered device(s)
  // Deduplicate by timestamp (take first occurrence per ts) so the gauge
  // value matches the chart's single-series rendering.
  const latestValue = useMemo(() => {
    const filtered = rows.filter((r) => {
      if (!df?.length) return true;
      return df.includes(r.deviceId ?? "");
    });
    const seenTs = new Set<number>();
    let latest: NormalizedRow | null = null;
    let latestTs = 0;
    for (const r of filtered) {
      const v = (r as Record<string, unknown>)[metric];
      if (typeof v !== "number" || !Number.isFinite(v) || !r.ts) continue;
      const ts = parseTs(r.ts);
      if (!Number.isFinite(ts)) continue;
      if (seenTs.has(ts)) continue; // skip duplicate timestamps
      seenTs.add(ts);
      if (ts > latestTs) { latestTs = ts; latest = r; }
    }
    return latest ? (latest as Record<string, unknown>)[metric] as number : null;
  }, [rows, df, metric]);

  const deviceLabel = panel.deviceRef !== undefined && devices?.[panel.deviceRef]
    ? ` [${deviceDisplayName(devices[panel.deviceRef], deviceNames)}]`
    : df?.length === 1
      ? ` [${deviceDisplayName(df[0], deviceNames)}]`
      : "";

  return (
    <div
      className="h-full rounded-lg p-1 flex flex-col panel-drag-handle cursor-move"
      style={{ background: surface, color: textColor }}
    >
      <BatteryGauge
        value={latestValue}
        ranges={ranges}
        title={panel.title + deviceLabel}
      />
    </div>
  );
}

// ─── Chart Panel ────────────────────────────────────────────────────────────

function ChartPanel({
  panel,
  rows,
  events,
  surface,
  textColor,
  panelSettings,
  deviceColors,
  deviceNames,
  devices,
  showEventLabels,
  readOnly,
}: {
  panel: ChartPanelConfig;
  rows: NormalizedRow[];
  events: EventRow[];
  surface: string;
  textColor: string;
  panelSettings?: PanelSettings;
  deviceColors: DeviceColorMap;
  deviceNames?: Record<string, string>;
  devices?: string[];
  showEventLabels: boolean;
  readOnly?: boolean;
}) {
  const resolved = useMemo(
    () => ({ ...panel, deviceFilter: resolveDeviceFilter(panel, devices) }),
    [panel, devices],
  );

  const datasets = useMemo(
    () => buildChartDatasets(resolved, rows, deviceColors, deviceNames),
    [resolved, rows, deviceColors, deviceNames],
  );
  const chartId = useId();
  const { selection, timeRange, focusedDeviceId, selectTimestamp, clearSelection } = useChartSelection();
  const chartDatasets = useMemo(
    () => applyDeviceFocus(datasets, focusedDeviceId),
    [datasets, focusedDeviceId],
  );
  const selectedTimestamp = selection?.timestamp ?? null;
  useEffect(() => {
    clearSelection(chartId);
    return () => clearSelection(chartId);
  }, [chartId, datasets, clearSelection]);

  const annotations = useMemo(() => {
    if (panel.showEvents === false || panel.metric === "air_temp_c" || panel.metric === "precip_1h_mm" || panel.metric === "sunshine_1h_h") return {};
    const deviceFilter = resolved.deviceFilter;

    // Determine data time range from datasets to exclude out-of-range events
    let dataMin = Infinity;
    let dataMax = -Infinity;
    for (const ds of datasets) {
      for (const pt of ds.data) {
        if (pt.x < dataMin) dataMin = pt.x;
        if (pt.x > dataMax) dataMax = pt.x;
      }
    }

    // Show event if: no deviceId (global), wildcard "*", or deviceId matches this panel's device filter
    const visibleEvents = events.filter((e) => {
      if (e.deviceId && e.deviceId !== "*" && deviceFilter?.length && !deviceFilter.includes(e.deviceId)) return false;
      // Exclude events outside the data time range
      const ts = parseTs(e.date);
      if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax)) return false;
      return ts >= dataMin && ts <= dataMax;
    });

    return Object.fromEntries(
      visibleEvents.map((e, i) => {
        const ts = parseTs(e.date);
        return [
          `ev-${i}`,
          {
            type: "line" as const,
            xMin: ts,
            xMax: ts,
            borderColor: e.color || "#ef4444",
            borderWidth: 1,
            borderDash: [4, 2],
            label: {
              content: e.label,
              display: showEventLabels,
              position: "start" as const,
              xAdjust: 6,
              yAdjust: getEventLabelYAdjust(),
              backgroundColor: "rgba(0,0,0,0.72)",
              color: "#fff",
              font: { size: 9 },
              padding: 2,
            },
          },
        ];
      }),
    );
  }, [events, panel.showEvents, panel.metric, resolved.deviceFilter, datasets, showEventLabels]);

  const yMin = panelSettings?.yMin ?? (panel.metric === "battery_v" ? 3.0 : panel.yMin);
  const yMax = panelSettings?.yMax ?? (panel.metric === "battery_v" ? 3.6 : panel.yMax);
  const yLabel = panelSettings?.yLabel ?? panel.yLabel;
  const hideLegend = SINGLE_SERIES_METRICS.has(panel.metric) || datasets.length <= 1;

  return (
    <div
      className={`h-full rounded-lg p-2 flex flex-col ${readOnly ? "" : "panel-drag-handle cursor-move"}`}
      style={{ background: surface, color: textColor }}
    >
      <h4 className="text-xs font-semibold mb-0.5 opacity-80 truncate">
        {panel.title}
        {panel.deviceRef !== undefined && devices?.[panel.deviceRef] && (
          <span className="ml-1 font-normal opacity-70">[{deviceDisplayName(devices[panel.deviceRef], deviceNames)}]</span>
        )}
        {panel.deviceRef === undefined && panel.deviceFilter?.length === 1 && (
          <span className="ml-1 font-normal opacity-70">[{deviceDisplayName(panel.deviceFilter[0], deviceNames)}]</span>
        )}
      </h4>
      <div className="relative flex-1 min-h-0">
        {datasets.length === 0 && (
          <div className="flex h-full items-center justify-center text-sm opacity-80">このグラフのデータがありません</div>
        )}
        {datasets.length > 0 && <Line
          data={{ datasets: chartDatasets }}
          options={{
            responsive: true,
            maintainAspectRatio: false,
            parsing: false,
            animation: false,
            onClick: (event, _activeElements, chart) => {
              if (typeof event.x !== "number") return;
              const timestamp = chart.scales.x.getValueForPixel(event.x);
              if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return;
              const closestTimestamp = findClosestChartTimestamp(datasets, timestamp);
              if (closestTimestamp !== null) selectTimestamp(chartId, closestTimestamp);
            },
            scales: {
              x: {
                type: "time",
                min: timeRange?.min,
                max: timeRange?.max,
                time: {
                  tooltipFormat: "yyyy-MM-dd HH:mm",
                  displayFormats: {
                    minute: "yyyy/M/d HH:mm",
                    hour: "yyyy/M/d HH:mm",
                    day: "yyyy/M/d",
                    week: "yyyy/M/d",
                    month: "yyyy/M",
                  },
                },
                ticks: {
                  color: textColor + "aa",
                  maxTicksLimit: 6,
                  font: { size: 9 },
                },
                grid: { color: textColor + "15" },
              },
              y: {
                min: yMin,
                max: yMax,
                title: yLabel ? { display: true, text: yLabel, color: textColor + "bb", font: { size: 9 } } : undefined,
                ticks: { color: textColor + "aa", font: { size: 9 } },
                grid: { color: textColor + "15" },
              },
            },
            plugins: {
              legend: {
                display: !hideLegend,
                position: "top" as const,
                labels: { color: textColor + "cc", boxWidth: 12, font: { size: 9 } },
              },
              tooltip: { mode: "nearest", intersect: false },
              annotation: {
                annotations: {
                  ...annotations,
                  ...(selectedTimestamp === null ? {} : {
                    selectedTime: {
                      type: "line" as const,
                      xMin: selectedTimestamp,
                      xMax: selectedTimestamp,
                      borderColor: textColor,
                      borderWidth: 1.5,
                      borderDash: [4, 3],
                    },
                  }),
                },
              },
            },
            elements: {
              point: { radius: 0 },
              line: { borderWidth: 1.5, tension: 0.1 },
            },
          }}
        />}
        {selectedTimestamp !== null && (
          <ChartValueReadout
            datasets={datasets}
            timestamp={selectedTimestamp}
            chartTitle={panel.title}
            isActive={selection?.chartId === chartId}
            onClose={() => clearSelection(chartId)}
          />
        )}
      </div>
    </div>
  );
}

// ─── Dataset Builder ────────────────────────────────────────────────────────

const DEFAULT_COLORS = [
  "#0000ff", "#00cc00", "#cccc00", "#ff0000", "#a855f7",
  "#14b8a6", "#f97316", "#ec4899",
];

function buildChartDatasets(
  panel: ChartPanelConfig,
  rows: NormalizedRow[],
  deviceColors: DeviceColorMap,
  deviceNames?: Record<string, string>,
) {
  // Filter rows by device/sensor
  let filtered = rows;
  if (panel.deviceFilter?.length) {
    filtered = filtered.filter((r) => panel.deviceFilter!.includes(r.deviceId ?? ""));
  }
  if (panel.sensorFilter?.length) {
    filtered = filtered.filter((r) => panel.sensorFilter!.includes(r.sensorNumber ?? ""));
  }

  const groupBy = panel.groupBy ?? "deviceId";
  const singleSeries = SINGLE_SERIES_METRICS.has(panel.metric);
  const groups = new Map<string, {
    color: string;
    label: string;
    deviceId?: string;
    data: { x: number; y: number }[];
  }>();
  let colorIdx = 0;
  const fallbackSingleColor = panel.groupColors
    ? Object.values(panel.groupColors)[0]
    : undefined;
  // For single-series metrics, deduplicate by timestamp so duplicate sensor
  // readings at the same moment don't zigzag the line.
  const singleSeriesSeenTs = singleSeries ? new Map<string, Set<number>>() : null;

  for (const r of filtered) {
    const v = (r as Record<string, unknown>)[panel.metric];
    if (typeof v !== "number" || !Number.isFinite(v) || !r.ts) continue;
    const x = parseTs(r.ts);
    if (!Number.isFinite(x)) continue;

    const key = singleSeries
      ? panel.id
      : groupBy === "sensorNumber"
      ? (r.sensorNumber ?? "(no sensor)")
      : (r.deviceId ?? "(default)");

    if (singleSeriesSeenTs) {
      if (!singleSeriesSeenTs.has(key)) singleSeriesSeenTs.set(key, new Set());
      const tsSet = singleSeriesSeenTs.get(key)!;
      if (tsSet.has(x)) continue; // duplicate timestamp — skip
      tsSet.add(x);
    }

    if (!groups.has(key)) {
      // Determine color: groupColors > deviceColors > default palette
      let color: string;
      if (singleSeries && fallbackSingleColor) {
        color = fallbackSingleColor;
      } else {
        color = getOwnValue(panel.groupColors, key) || getOwnValue(deviceColors, key)
          || DEFAULT_COLORS[colorIdx % DEFAULT_COLORS.length];
      }
      // Determine label
      const label = singleSeries ? panel.title : (getOwnValue(panel.groupLabels, key)
        ?? (groupBy === "deviceId" ? deviceDisplayName(key, deviceNames) : key));
      groups.set(key, {
        color,
        label,
        deviceId: groupBy === "deviceId"
          ? r.deviceId
          : singleSeries && panel.deviceFilter?.length === 1
            ? panel.deviceFilter[0]
            : undefined,
        data: [],
      });
      colorIdx++;
    }
    groups.get(key)!.data.push({ x, y: v });
  }

  return Array.from(groups.values()).map((g) => ({
    label: g.label,
    borderColor: g.color,
    backgroundColor: g.color + "20",
    data: g.data.sort((a, b) => a.x - b.x),
    spanGaps: MAX_CONNECTED_GAP_MS,
  }));
}
