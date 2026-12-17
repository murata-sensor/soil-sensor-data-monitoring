import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Line } from "react-chartjs-2";
import {
  CategoryScale, Chart as ChartJS, Filler, Legend, LinearScale, LineElement,
  PointElement, TimeScale, Title, Tooltip,
} from "chart.js";
import annotationPlugin from "chartjs-plugin-annotation";
import "chartjs-adapter-date-fns";
import { format } from "date-fns";
import { ResponsiveGridLayout, useContainerWidth, type Layout, type LayoutItem } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import {
  loadAllRegistry, loadDataSource, loadSourceEvents, getSheetNames,
  resolveAllowedSources, canAccessSource, RegistryAccessDeniedError, UserNotRegisteredError,
} from "../api/sheets";
import { useApp } from "../store";
import {
  SCHEMA_EXTRA_PANELS,
  SUBSTRATE_OPTIONS,
  getPanelsForSubstrate,
  type CropSeasonSettings, type EventRow, type SourceRow, type SubstrateType, type ThemePanel,
} from "../types";
import type { NormalizedRow } from "../adapters";
import { applyDeviceReplacements, applyReplacementsToLayout, type DeviceReplacement } from "../deviceReplacements";
import { ConsentRequiredError, requestConsentToken, signOut } from "../auth/google";
import {
  type DateRangeType, type DeviceColorMap, type LayoutPreset,
  type PanelSettings, type UserChartPanel, type UserSettings,
  dateRangeToMs, deviceDisplayName, getOwnValue, loadSettings, parseTs, saveSettings, switchSubstrateLayout, withSourceLayout,
} from "../settings";
import type { LayoutConfig, TextPanelConfig } from "../layoutConfig";
import { generateDeviceColumnLayout, selectLayoutForYear } from "../layoutConfig";
import { CustomLayoutDashboard } from "./CustomLayoutDashboard";
import { LatestMeasurements } from "./LatestMeasurements";
import { MeasurementHelp } from "./MeasurementHelp";
import { MeasurementTable } from "./MeasurementTable";
import { ChartValueReadout } from "./ChartValueReadout";
import { ChartSelectionProvider, useChartSelection } from "./ChartSelectionContext";
import { SensorDisplaySelect } from "./SensorDisplaySelect";
import { UserManualLink } from "./UserManualLink";
import { CropSeasonSettingsDialog } from "./CropSeasonSettingsDialog";
import { BatteryNotificationSettings } from "./BatteryNotificationSettings";
import { BatteryWarnings } from "./BatteryWarnings";
import { applyDeviceFocus } from "../chartFocus";
import { findClosestChartTimestamp, MAX_CONNECTED_GAP_MS } from "../chartReadout";
import { getCropSeasons } from "../cropSeasons";
import { DEFAULT_CROP_SEASON_SETTINGS } from "../cropSeasonSettings";
import type { Metric } from "../types";
import { toCsv } from "../csv";

ChartJS.register(
  CategoryScale, LinearScale, LineElement, PointElement, TimeScale,
  Title, Tooltip, Legend, Filler, annotationPlugin,
);

const DATE_RANGE_OPTIONS: { value: DateRangeType; label: string }[] = [
  { value: "last24h", label: "24時間" },
  { value: "last3d", label: "3日間" },
  { value: "last7d", label: "7日間" },
  { value: "last30d", label: "30日間" },
  { value: "all", label: "全期間" },
  { value: "custom", label: "カスタム" },
];

/** Metrics where legend is only shown when multiple datasets exist (not per-sensor data). */
const LEGEND_ONLY_IF_MULTIPLE = new Set([
  "battery_v", "battery_pct", "rssi_dbm", "error_flag",
  "air_temp_c", "precip_1h_mm", "sunshine_1h_h",
]);

/** Shared metrics that should NOT be grouped by device (same value across all devices). */
const SHARED_METRICS = new Set([
  "air_temp_c", "precip_1h_mm", "sunshine_1h_h",
]);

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

type SettingsPanelInfo = Pick<ThemePanel, "id" | "title" | "metric"> & {
  displayName?: string;
};

function downloadCsv(filename: string, rows: NormalizedRow[]) {
  if (!rows.length) return;
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

export default function Dashboard() {
  const { user, theme, setUser, setTheme, selectedSourceId, setSelectedSource } = useApp();
  const [, setSources] = useState<SourceRow[]>([]);
  const [allowed, setAllowed] = useState<SourceRow[]>([]);
  const [rows, setRows] = useState<NormalizedRow[] | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [replacements, setReplacements] = useState<DeviceReplacement[]>([]);
  const [layouts, setLayouts] = useState<LayoutConfig[]>([]);
  const [yearOverride, setYearOverride] = useState<{ sourceId: string; year: number } | null>(null);
  const [registryLoading, setRegistryLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unregistered, setUnregistered] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [settings, setSettingsState] = useState<UserSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showCropSeasonSettings, setShowCropSeasonSettings] = useState(false);
  const [showBatteryNotifications, setShowBatteryNotifications] = useState(false);
  const [batteryMonitoring, setBatteryMonitoring] = useState(false);
  const [batteryWarningsRevision, setBatteryWarningsRevision] = useState(0);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [customLayoutResetKey, setCustomLayoutResetKey] = useState(0);
  const [viewMode, setViewMode] = useState<"edit" | "view">("view");
  const [selectedDeviceFilter, setSelectedDeviceFilter] = useState("all");
  const [focusedDeviceId, setFocusedDeviceId] = useState<string | null>(null);
  const [selectedCropSeasonId, setSelectedCropSeasonId] = useState("all");
  const [mobileHeaderOpen, setMobileHeaderOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      && window.matchMedia("(max-width: 639px)").matches,
  );
  const mobileControlsId = useId();
  const batteryNotificationsButton = useRef<HTMLButtonElement>(null);
  const registryRequest = useRef(0);
  const registryRetry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isViewMode = viewMode === "view";

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    if (!user || !settings) return;
    const next = { ...settings, ...patch };
    setSettingsState(next);
    saveSettings(user.email, next);
  }, [user, settings]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(max-width: 639px)");
    const updateViewport = () => setIsMobileViewport(mediaQuery.matches);
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => setSelectedDeviceFilter("all"), [selectedSourceId]);
  useEffect(() => setSelectedCropSeasonId("all"), [selectedSourceId]);

  // Load settings when user logs in
  useEffect(() => {
    if (user) {
      const s = loadSettings(user.email);
      setSettingsState(s);
      // Restore last selected source
      if (s.selectedSourceId) {
        setSelectedSource(s.selectedSourceId);
      }
    }
  }, [user]);

  const ftpSheetName = settings?.ftpSheetName ?? "sensor_raw";
  const proxyRegistry = Boolean(import.meta.env.VITE_GAS_PROXY_URL);
  // Direct mode still refreshes client-side permissions on selection changes.
  const registrySourceId = proxyRegistry ? null : selectedSourceId;
  const registrySheetName = proxyRegistry ? null : ftpSheetName;

  useEffect(() => {
    setAllowed([]);
    setLayouts([]);
    setRows(null);
    setEvents([]);
    setReplacements([]);
    setSheetNames([]);
    setIsAdmin(false);
    setUnregistered(false);
    setAccessDenied(false);
    setError(null);
    setShowBatteryNotifications(false);
    setBatteryMonitoring(false);
  }, [user?.email]);

  const loadRegistry = async () => {
    if (!user) return;
    const request = ++registryRequest.current;
    const isCurrent = () => registryRequest.current === request && useApp.getState().user === user;
    if (registryRetry.current !== null) clearTimeout(registryRetry.current);
    registryRetry.current = null;
    setRegistryLoading(true);
    setNeedsConsent(false); setError(null);
    try {
      const { sources: src, users, acl, theme: t, layouts: lays, batteryMonitoring: batteryEnabled } =
        await loadAllRegistry(user.idToken);
      if (!isCurrent()) return;
      setSources(src); setLayouts(lays);
      setBatteryMonitoring(batteryEnabled === true);
      if (t) setTheme(t);
      const me = users.find((u) => u.email.toLowerCase() === user.email.toLowerCase());
      if (!me || !me.enabled) { setUnregistered(true); return; }
      setIsAdmin(me.role === "admin");
      const candidates = resolveAllowedSources(user.email, src, users, acl);
      // Proxy registry reads already enforce access. Measurement reads also
      // recheck it, so individual Drive probes are only needed in direct mode.
      const list = proxyRegistry ? candidates : (await Promise.all(
        candidates.map(async (source) => ({
          source, accessible: await canAccessSource(source, user.idToken),
        })),
      )).filter((result) => result.accessible).map((result) => result.source);
      if (!isCurrent()) return;
      setAllowed(list);
      // Use persisted sourceId if Zustand store hasn't been updated yet (first load)
      const currentSourceId = useApp.getState().selectedSourceId;
      const savedSourceId = currentSourceId || loadSettings(user.email).selectedSourceId;
      const selectedStillAvailable = savedSourceId && list.some((s) => s.sourceId === savedSourceId);
      if (!selectedStillAvailable) {
        setSelectedSource(list.length ? list[0] : null);
      } else if (!currentSourceId && savedSourceId) {
        // Store hasn't caught up yet — set it explicitly
        setSelectedSource(savedSourceId);
      }
    } catch (e) {
      if (!isCurrent()) return;
      if (e instanceof ConsentRequiredError) {
        setNeedsConsent(true);
      } else if (e instanceof RegistryAccessDeniedError) {
        setAccessDenied(true);
      } else if (e instanceof UserNotRegisteredError) {
        setUnregistered(true);
      } else {
        const msg = String(e);
        setError(msg);
        // Auto-retry for transient errors (429 rate limit)
        if (msg.includes("429")) {
          registryRetry.current = setTimeout(() => {
            registryRetry.current = null;
            if (isCurrent()) { setError(null); void loadRegistry(); }
          }, 5000);
        }
      }
    } finally {
      if (isCurrent()) setRegistryLoading(false);
    }
  };

  useEffect(() => {
    void loadRegistry();
    return () => {
      registryRequest.current += 1;
      if (registryRetry.current !== null) clearTimeout(registryRetry.current);
      registryRetry.current = null;
    };
  }, [user, setTheme, setSelectedSource, proxyRegistry, registrySourceId, registrySheetName]);

  useEffect(() => {
    if (!user || !selectedSourceId) {
      setRows(null);
      setEvents([]);
      setReplacements([]);
      setLoading(false);
      return;
    }
    const src = allowed.find((s) => s.sourceId === selectedSourceId);
    if (!src) {
      setRows(null);
      setEvents([]);
      setReplacements([]);
      setLoading(false);
      return;
    }
    let active = true;
    const isCurrent = () => active && useApp.getState().user === user
      && useApp.getState().selectedSourceId === selectedSourceId;
    setLoading(true); setError(null);
    setRows(null);
    Promise.all([
      loadDataSource(src, user.idToken, {
        sheetNameOverride: src.schemaType === "remote-ftp" ? ftpSheetName : undefined,
      }),
      loadSourceEvents(src, user.idToken),
    ])
      .then(([r, ev]) => {
        if (!isCurrent()) return;
        setRows(applyDeviceReplacements(r.rows, ev.replacements, src.tz));
        setEvents(ev.events.map((event) => event.deviceId && event.deviceId !== "*"
          ? { ...event, deviceId: applyDeviceReplacements(
            [{ ts: event.date, deviceId: event.deviceId }], ev.replacements, src.tz,
          )[0].deviceId }
          : event));
        setReplacements(ev.replacements);
      })
      .catch((e) => {
        if (!isCurrent()) return;
        setRows([]);
        setEvents([]);
        setReplacements([]);
        setError(String(e));
      })
      .finally(() => { if (isCurrent()) setLoading(false); });
    return () => { active = false; };
  }, [user, allowed, selectedSourceId, ftpSheetName]);

  const selected = useMemo(
    () => allowed.find((s) => s.sourceId === selectedSourceId) || null,
    [allowed, selectedSourceId],
  );

  // Fetch sheet tab names when selected source changes
  useEffect(() => {
    if (!user || !selected || selected.schemaType !== "remote-ftp") {
      setSheetNames([]);
      return;
    }
    let active = true;
    const isCurrent = () => active && useApp.getState().user === user
      && useApp.getState().selectedSourceId === selected.sourceId;
    getSheetNames(selected, user?.idToken)
      .then((names) => {
        if (!isCurrent()) return;
        setSheetNames(names);
        const fallback = names.includes("sensor_raw") ? "sensor_raw"
          : names.includes(selected.sheetName) ? selected.sheetName : names[0];
        if (fallback && !names.includes(ftpSheetName)) {
          setYearOverride(null);
          updateSettings({ ftpSheetName: fallback });
        }
      })
      .catch(() => { if (isCurrent()) setSheetNames([]); });
    return () => { active = false; };
  }, [selected, user?.idToken, ftpSheetName]);

  const panels = useMemo<ThemePanel[]>(() => {
    if (!selected) return theme.panels;
    // For m5stack/mechatrax, use substrate-aware panel generation
    if (selected.schemaType === "m5stack" || selected.schemaType === "mechatrax") {
      const substrate: SubstrateType = getOwnValue(settings?.substrateTypes, selected.sourceId) ?? "soil";
      return getPanelsForSubstrate(selected.schemaType, substrate);
    }
    return [...theme.panels, ...(SCHEMA_EXTRA_PANELS[selected.schemaType] || [])];
  }, [selected, theme.panels, settings?.substrateTypes]);

  const measurementMetrics = useMemo(
    () => [...new Set(panels.flatMap((panel) => panel.metrics ?? [panel.metric]))],
    [panels],
  );

  const visibleEvents = useMemo(
    () => (selected ? events : []),
    [selected, events],
  );

  const mergedEvents = useMemo(
    () => [...visibleEvents, ...(settings?.localEvents ?? [])],
    [visibleEvents, settings?.localEvents],
  );

  const cropSeasonSettings = selectedSourceId
    ? getOwnValue(settings?.cropSeasonsBySource, selectedSourceId) ?? DEFAULT_CROP_SEASON_SETTINGS
    : DEFAULT_CROP_SEASON_SETTINGS;
  const cropSeasons = useMemo(
    () => getCropSeasons(rows ?? [], cropSeasonSettings),
    [rows, cropSeasonSettings],
  );
  const cropSeasonOptions = useMemo(() => {
    const seasonCounts = new Map<number, number>();
    return cropSeasons.map((season) => {
      const start = new Date(season.startMs);
      const end = new Date(season.endMs);
      const year = start.getFullYear();
      const seasonNumber = (seasonCounts.get(year) ?? 0) + 1;
      seasonCounts.set(year, seasonNumber);
      const endLabel = end.getFullYear() === year ? format(end, "M/d") : format(end, "yyyy/M/d");
      return {
        id: season.id,
        label: cropSeasonSettings.mode === "manual"
          ? `${season.name}（${format(start, "yyyy/M/d")}〜${endLabel}）`
          : `${year}年 作${seasonNumber}（${format(start, "M/d")}〜${endLabel}、推定）`,
      };
    }).reverse();
  }, [cropSeasons, cropSeasonSettings.mode]);
  const showCropSeasonFilter = cropSeasonSettings.mode === "manual"
    ? cropSeasons.length > 0
    : cropSeasonSettings.mode === "auto" && cropSeasons.length > 1;
  const activeCropSeason = cropSeasons.find((season) => season.id === selectedCropSeasonId) ?? null;
  const effectiveCropSeasonId = activeCropSeason?.id ?? "all";

  // Filter rows by date range
  const cropFilteredRows = useMemo(() => {
    const sourceRows = rows ?? [];
    if (!activeCropSeason) return sourceRows;
    return sourceRows.filter((row) => {
      if (!row.ts) return false;
      const timestamp = parseTs(row.ts);
      return timestamp >= activeCropSeason.startMs && timestamp <= activeCropSeason.endMs;
    });
  }, [rows, activeCropSeason]);
  const rangeRows = useMemo(() => {
    if (!settings) return cropFilteredRows;
    const range = dateRangeToMs(settings.dateRange);
    if (!range) return cropFilteredRows;
    return cropFilteredRows.filter((r) => {
      if (!r.ts) return false;
      const ms = parseTs(r.ts);
      return ms >= range.start && ms <= range.end;
    });
  }, [cropFilteredRows, settings]);

  const hasAnnualLayouts = layouts.some((layout) =>
    layout.sourceId === selectedSourceId && layout.year !== undefined);
  const yearOptions = useMemo(() => Array.from(new Set([
    ...layouts.filter((layout) => layout.sourceId === selectedSourceId && layout.year !== undefined)
      .map((layout) => layout.year!),
    ...(rows ?? []).map((row) => Number(row.ts?.slice(0, 4)))
      .filter((year) => Number.isInteger(year) && year >= 1000 && year <= 9999),
  ])).sort((a, b) => b - a), [layouts, selectedSourceId, rows]);
  const autoYear = rangeRows.length
    ? rangeRows.reduce((latest, row) => Math.max(latest, Number(row.ts?.slice(0, 4)) || 0), 0)
    : Number(settings?.dateRange.type === "custom" && settings.dateRange.start?.slice(0, 4)) || yearOptions[0] || new Date().getFullYear();
  const activeYear = yearOverride?.sourceId === selectedSourceId ? yearOverride.year : autoYear;
  const filteredRows = useMemo(() => hasAnnualLayouts
    ? rangeRows.filter((row) => Number(row.ts?.slice(0, 4)) === activeYear)
    : rangeRows, [rangeRows, hasAnnualLayouts, activeYear]);
  const hiddenDeviceIds = useMemo(() => new Set(
    selected?.schemaType === "m5stack" && selectedSourceId
      ? Object.entries(getOwnValue(settings?.hiddenDevicesBySource, selectedSourceId) ?? {})
        .filter(([, hidden]) => hidden)
        .map(([deviceId]) => deviceId)
      : [],
  ), [selected?.schemaType, selectedSourceId, settings?.hiddenDevicesBySource]);
  const visibleRows = useMemo(
    () => filteredRows.filter((row) => !row.deviceId || !hiddenDeviceIds.has(row.deviceId)),
    [filteredRows, hiddenDeviceIds],
  );
  const displayEvents = useMemo(
    () => mergedEvents.filter((event) => !event.deviceId || !hiddenDeviceIds.has(event.deviceId)),
    [mergedEvents, hiddenDeviceIds],
  );
  const visibleMeasurementRows = useMemo(
    () => (rows ?? []).filter((row) => !row.deviceId || !hiddenDeviceIds.has(row.deviceId)),
    [rows, hiddenDeviceIds],
  );
  const deviceFilterOptions = useMemo(
    () => [...new Set(visibleMeasurementRows.map((row) => row.deviceId ?? ""))].sort(),
    [visibleMeasurementRows],
  );
  const effectiveDeviceFilter = selectedDeviceFilter === "all"
    || deviceFilterOptions.some((deviceId) => `id:${deviceId}` === selectedDeviceFilter)
    ? selectedDeviceFilter : "all";
  const deviceFilteredRows = useMemo(
    () => effectiveDeviceFilter === "all"
      ? visibleRows
      : visibleRows.filter((row) => (row.deviceId ?? "") === effectiveDeviceFilter.slice(3)),
    [visibleRows, effectiveDeviceFilter],
  );
  const chartDeviceIds = useMemo(
    () => [...new Set(deviceFilteredRows.map((row) => row.deviceId).filter((id): id is string => Boolean(id)))].sort(),
    [deviceFilteredRows],
  );
  useEffect(() => {
    if (focusedDeviceId && !chartDeviceIds.includes(focusedDeviceId)) setFocusedDeviceId(null);
  }, [chartDeviceIds, focusedDeviceId]);
  const deviceFilteredEvents = useMemo(
    () => effectiveDeviceFilter === "all"
      ? displayEvents
      : displayEvents.filter((event) => !event.deviceId || event.deviceId === "*"
        || event.deviceId === effectiveDeviceFilter.slice(3)),
    [displayEvents, effectiveDeviceFilter],
  );
  const latestDataTimestamp = useMemo(() => visibleMeasurementRows.reduce<number | null>((latest, row) => {
    if (!row.ts) return latest;
    const timestamp = parseTs(row.ts);
    return Number.isFinite(timestamp) && (latest === null || timestamp > latest) ? timestamp : latest;
  }, null), [visibleMeasurementRows]);
  const recordYears = useMemo(() => Array.from(new Set(
    visibleMeasurementRows.map((row) => Number(row.ts?.slice(0, 4)))
      .filter((year) => Number.isInteger(year) && year >= 1000 && year <= 9999),
  )).sort((a, b) => b - a), [visibleMeasurementRows]);
  const hasVisibleSourceRows = rows?.some((row) => !row.deviceId || !hiddenDeviceIds.has(row.deviceId)) ?? false;

  // Check if there's a custom layout for this source
  const customLayout = useMemo(() => {
    // First check for explicitly configured layout
    const configured = selectLayoutForYear(layouts, selectedSourceId, activeYear);
    const explicit = configured && selected
      ? applyReplacementsToLayout(configured, replacements, activeYear, selected.tz)
      : configured;
    if (explicit) {
      // Inject precip/sunshine panels if the layout has air_temp_c but not these
      const hasAirTemp = explicit.panels.some((p) => p.type === "chart" && p.metric === "air_temp_c");
      const hasPrecip = explicit.panels.some((p) => p.type === "chart" && p.metric === "precip_1h_mm");
      const hasSunshine = explicit.panels.some((p) => p.type === "chart" && p.metric === "sunshine_1h_h");
      if (hasAirTemp && (!hasPrecip || !hasSunshine)) {
        const augmented: import("../layoutConfig").LayoutPanel[] = [];
        for (const panel of explicit.panels) {
          augmented.push(panel);
          if (panel.type === "chart" && panel.metric === "air_temp_c") {
            const pos = panel.position;
            if (!hasPrecip) {
              augmented.push({
                type: "chart", id: `precip_1h_mm-${panel.deviceRef ?? panel.id}`,
                title: "Precipitation[mm]", metric: "precip_1h_mm",
                deviceRef: panel.deviceRef, deviceFilter: panel.deviceFilter,
                groupBy: "deviceId", showEvents: false,
                position: { x: pos.x, y: pos.y + pos.h, w: pos.w, h: pos.h },
              });
            }
            if (!hasSunshine) {
              const offset = hasPrecip ? 0 : pos.h;
              augmented.push({
                type: "chart", id: `sunshine_1h_h-${panel.deviceRef ?? panel.id}`,
                title: "Sunshine[h]", metric: "sunshine_1h_h",
                deviceRef: panel.deviceRef, deviceFilter: panel.deviceFilter,
                groupBy: "deviceId", showEvents: false,
                position: { x: pos.x, y: pos.y + pos.h + offset, w: pos.w, h: pos.h },
              });
            }
          }
        }
        return { ...explicit, panels: augmented };
      }
      return explicit;
    }
    // For remote-ftp sources with data, auto-generate column layout
    if (selected?.schemaType === "remote-ftp" && filteredRows.length > 0) {
      const devices = Array.from(new Set(filteredRows.map((r) => r.deviceId).filter(Boolean) as string[])).sort();
      if (devices.length > 0) {
        return generateDeviceColumnLayout(selected.sourceId, devices, {
          title: selected.displayName,
        });
      }
    }
    return null;
  }, [layouts, selectedSourceId, selected, filteredRows, activeYear, replacements]);

  const settingsPanels = useMemo(() => {
    if (customLayout) {
      return customLayout.panels
        .filter((panel): panel is LayoutConfig["panels"][number] & { type: "chart" } => panel.type === "chart")
        .map((panel): SettingsPanelInfo => {
          const deviceRef = panel.deviceRef;
          const deviceId = deviceRef !== undefined
            ? customLayout.devices?.[deviceRef]
            : panel.deviceFilter?.[0];
          const rawLabel = deviceRef !== undefined
            ? (customLayout.deviceLabels?.[deviceRef] ?? deviceId)
            : deviceId;
          const shortLabel = rawLabel ? rawLabel.split("\n")[0] : undefined;
          return {
            id: panel.id,
            title: panel.title,
            metric: panel.metric,
            displayName: shortLabel ? `${panel.title} [${shortLabel}]` : panel.title,
          };
        });
    }
    return panels;
  }, [customLayout, panels]);

  const showAirTemperature = settings?.showAirTemperature ?? false;
  const showPrecipitation = settings?.showPrecipitation ?? false;
  const showSunshine = settings?.showSunshine ?? false;
  const showEventLabels = settings?.showEventLabels ?? true;
  const deviceNames = selected?.schemaType === "m5stack" && selectedSourceId
    ? getOwnValue(settings?.deviceNamesBySource, selectedSourceId) : undefined;
  const isInitialUnresolved = Boolean(
    user && rows === null && !selectedSourceId
    && (settings === null || registryLoading || allowed.length > 0),
  );
  const isResolvingSource = Boolean(user && !registryLoading && allowed.length > 0 && !selectedSourceId);
  const isSourceSelectedButUnresolved = Boolean(user && selectedSourceId && !selected);
  const latestRecordDay = latestDataTimestamp === null
    ? null : format(new Date(latestDataTimestamp), "yyyy-MM-dd");
  const isDataLoading = Boolean(
    user
    && (
      isInitialUnresolved
      || registryLoading
      || isResolvingSource
      || isSourceSelectedButUnresolved
      || loading
      || (selectedSourceId !== null && rows === null)
    )
  );

  const visiblePanels = useMemo(
    () => {
      let base: ThemePanel[];
      // For m5stack/mechatrax, panels are generated by getPanelsForSubstrate — show all
      if (selected?.schemaType === "m5stack" || selected?.schemaType === "mechatrax") {
        base = panels;
      } else {
        base = panels.filter((p) =>
          (showAirTemperature || p.metric !== "air_temp_c")
          && (showPrecipitation || p.metric !== "precip_1h_mm")
          && (showSunshine || p.metric !== "sunshine_1h_h")
        );
      }
      // Merge user-created chart panels
      const userCharts: ThemePanel[] = (settings?.userChartPanels ?? []).map((uc) => ({
        id: uc.id,
        title: uc.title,
        metric: uc.metric,
        x: uc.x,
        y: uc.y,
        w: uc.w,
        h: uc.h,
        yMin: uc.yMin,
        yMax: uc.yMax,
      }));
      return [...base, ...userCharts];
    },
    [panels, showAirTemperature, showPrecipitation, showSunshine, selected, settings?.userChartPanels],
  );

  const visibleCustomLayout = useMemo(() => {
    if (!customLayout) return null;
    // Merge user-created text panels and chart panels
    const userTextPanels = settings?.userTextPanels ?? [];
    const userChartPanels: import("../layoutConfig").LayoutPanel[] = (settings?.userChartPanels ?? []).map((uc) => ({
      type: "chart" as const,
      id: uc.id,
      title: uc.title,
      metric: uc.metric,
      yMin: uc.yMin,
      yMax: uc.yMax,
      position: { x: uc.x, y: uc.y, w: uc.w, h: uc.h },
    }));
    const allPanels = [...customLayout.panels, ...userTextPanels, ...userChartPanels];
    const hiddenMetrics = new Set<string>();
    if (!showAirTemperature) hiddenMetrics.add("air_temp_c");
    if (!showPrecipitation) hiddenMetrics.add("precip_1h_mm");
    if (!showSunshine) hiddenMetrics.add("sunshine_1h_h");
    const filtered = hiddenMetrics.size === 0
      ? allPanels
      : allPanels.filter((panel) => panel.type !== "chart" || !hiddenMetrics.has(panel.metric));
    return { ...customLayout, panels: filtered };
  }, [customLayout, showAirTemperature, showPrecipitation, showSunshine, settings?.userTextPanels, settings?.userChartPanels]);

  const skeletonCount = useMemo(() => {
    if (visibleCustomLayout) return visibleCustomLayout.panels.length;
    if (customLayout) return customLayout.panels.length;
    return visiblePanels.length;
  }, [visibleCustomLayout, customLayout, visiblePanels]);

  // Layout for react-grid-layout
  const defaultLayout = useMemo<LayoutItem[]>(
    () => visiblePanels.map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 3, minH: 2 })),
    [visiblePanels],
  );
  // Merge saved layout with defaults: only keep items that match current panels,
  // and fill in missing panels from their default positions.
  const currentLayout: LayoutItem[] = useMemo(() => {
    const saved = selectedSourceId ? getOwnValue(settings?.layoutsBySource, selectedSourceId) : undefined;
    if (!saved) return defaultLayout;
    const savedMap = new Map(saved.map((l) => [l.i, l]));
    return visiblePanels.map((p) => {
      const item = savedMap.get(p.id);
      if (item) return { ...item, minW: 3, minH: 2 };
      return { i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 3, minH: 2 };
    });
  }, [settings?.layoutsBySource, selectedSourceId, defaultLayout, visiblePanels]);

  const handleLayoutChange = useCallback((layout: Layout) => {
    if (!settings) return;
    updateSettings({
      layoutsBySource: withSourceLayout(
        settings.layoutsBySource,
        selectedSourceId,
        layout.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })),
      ),
    });
  }, [settings, selectedSourceId, updateSettings]);

  const handleResetLayout = useCallback(() => {
    if (!settings) return;
    updateSettings({
      layoutsBySource: withSourceLayout(settings.layoutsBySource, selectedSourceId, null),
      userTextPanels: [], userChartPanels: [], textOverrides: {},
    });
    setCustomLayoutResetKey((k) => k + 1);
  }, [settings, selectedSourceId, updateSettings]);

  const handleTextEdit = useCallback((panelId: string, content: string) => {
    if (!settings) return;
    updateSettings({ textOverrides: { ...settings.textOverrides, [panelId]: content } });
  }, [settings, updateSettings]);

  const handleAddTextPanel = useCallback((panel: TextPanelConfig) => {
    if (!settings) return;
    updateSettings({ userTextPanels: [...(settings.userTextPanels ?? []), panel] });
    setCustomLayoutResetKey((k) => k + 1);
  }, [settings, updateSettings]);

  const handleAddChartPanel = useCallback((panel: UserChartPanel) => {
    if (!settings) return;
    updateSettings({ userChartPanels: [...(settings.userChartPanels ?? []), panel] });
    setCustomLayoutResetKey((k) => k + 1);
  }, [settings, updateSettings]);

  const handleRemoveUserPanel = useCallback((panelId: string) => {
    if (!settings) return;
    updateSettings({
      userTextPanels: (settings.userTextPanels ?? []).filter((p) => p.id !== panelId),
      userChartPanels: (settings.userChartPanels ?? []).filter((p) => p.id !== panelId),
      textOverrides: Object.fromEntries(
        Object.entries(settings.textOverrides ?? {}).filter(([k]) => k !== panelId),
      ),
    });
    setCustomLayoutResetKey((k) => k + 1);
  }, [settings, updateSettings]);

  const handleSavePreset = useCallback((name: string) => {
    if (!settings) return;
    const preset: LayoutPreset = {
      id: crypto.randomUUID(),
      name,
      createdAt: new Date().toISOString(),
      layout: selectedSourceId ? getOwnValue(settings.layoutsBySource, selectedSourceId) ?? null : null,
      sourceId: selectedSourceId,
      ftpSheetName: settings.ftpSheetName,
      substrateTypes: { ...settings.substrateTypes },
      dateRange: { ...settings.dateRange },
      panelSettings: { ...settings.panelSettings },
      deviceColors: { ...settings.deviceColors },
    };
    updateSettings({ savedPresets: [...(settings.savedPresets ?? []), preset] });
  }, [settings, selectedSourceId, updateSettings]);

  const handleLoadPreset = useCallback((preset: LayoutPreset) => {
    let layouts = { layoutsBySource: settings!.layoutsBySource, layoutsBySubstrate: settings!.layoutsBySubstrate };
    for (const [sourceId, substrate] of Object.entries(preset.substrateTypes)) {
      layouts = switchSubstrateLayout(
        layouts, sourceId, getOwnValue(settings!.substrateTypes, sourceId) ?? "soil", substrate,
      );
    }
    updateSettings({
      ...layouts,
      layoutsBySource: withSourceLayout(layouts.layoutsBySource, preset.sourceId, preset.layout),
      selectedSourceId: preset.sourceId,
      ftpSheetName: preset.ftpSheetName,
      substrateTypes: { ...settings!.substrateTypes, ...preset.substrateTypes },
      dateRange: preset.dateRange,
      panelSettings: preset.panelSettings,
      deviceColors: preset.deviceColors,
    });
    if (preset.sourceId) {
      setSelectedSource(preset.sourceId);
    }
    setCustomLayoutResetKey((k) => k + 1);
    setShowSettings(false);
  }, [settings, updateSettings, setSelectedSource]);

  const handleDeletePreset = useCallback((presetId: string) => {
    if (!settings) return;
    updateSettings({
      savedPresets: (settings.savedPresets ?? []).filter((p) => p.id !== presetId),
    });
  }, [settings, updateSettings]);

  if (needsConsent) {
    return (
      <div className="p-10 text-center">
        <p className="mb-4 text-slate-700">
          Google スプレッドシートへのアクセス許可が必要です。<br />
          下のボタンをクリックして許可してください。<br />
          <span className="text-xs text-slate-500">（一度許可すれば通常は自動接続しますが、ブラウザの設定やセッション切れにより再度表示される場合があります）</span>
        </p>
        <button
          className="px-6 py-2 rounded bg-blue-600 text-white font-semibold hover:bg-blue-700"
          onClick={async () => {
            try {
              await requestConsentToken();
              setNeedsConsent(false);
              loadRegistry();
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          スプレッドシートへのアクセスを許可
        </button>
        {error && <p className="mt-4 text-rose-600 text-sm">{error}</p>}
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="p-10 text-center space-y-3">
        <p className="text-rose-600 font-semibold">スプレッドシートへのアクセス権がありません</p>
        <p className="text-sm text-slate-600">
          このアカウント ({user?.email}) には Registry スプレッドシートの閲覧権限がありません。<br />
          管理者にスプレッドシートの共有設定を確認してもらってください。
        </p>
        <button
          onClick={() => { signOut(); setUser(null); }}
          className="mt-2 px-4 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-sm"
        >
          サインアウト
        </button>
      </div>
    );
  }

  if (unregistered) {
    return (
      <div className="p-10 text-center text-rose-600">
        このアカウント ({user?.email}) は登録されていません。管理者に連絡してください。
      </div>
    );
  }

  const mobileConditionSummary = (() => {
    if (!selected || !settings) return "条件を表示";
    const parts: string[] = [];
    if (selected.schemaType === "remote-ftp") {
      parts.push(`シート ${ftpSheetName}`);
    } else if (selected.schemaType === "m5stack" || selected.schemaType === "mechatrax") {
      const substrate = getOwnValue(settings.substrateTypes, selected.sourceId) ?? "soil";
      parts.push(SUBSTRATE_OPTIONS.find((option) => option.value === substrate)?.label ?? "培地");
    }
    if (showCropSeasonFilter) {
      parts.push(effectiveCropSeasonId === "all"
        ? "全作期"
        : cropSeasonOptions.find((season) => season.id === effectiveCropSeasonId)?.label ?? "作期");
    }
    parts.push(settings.dateRange.type === "custom"
      ? "期間指定"
      : DATE_RANGE_OPTIONS.find((option) => option.value === settings.dateRange.type)?.label ?? "期間");
    if (deviceFilterOptions.length > 1) {
      if (focusedDeviceId) {
        parts.push(`強調 ${deviceDisplayName(focusedDeviceId, deviceNames)}`);
      } else {
        const deviceId = effectiveDeviceFilter === "all" ? "" : effectiveDeviceFilter.slice(3);
        parts.push(effectiveDeviceFilter === "all"
          ? "全センサー"
          : deviceId ? deviceDisplayName(deviceId, deviceNames) : "装置番号なし");
      }
    }
    return parts.join("・");
  })();

  return (
    <div className={`min-h-screen ${isViewMode ? "view-mode" : ""}`} style={{ background: settings?.bgColor || theme.bg, color: theme.text }}>
      <header id="dashboard-top" className={`dashboard-header px-4 sm:px-6 py-3 sm:py-4 border-b ${isViewMode ? "print:hidden" : ""}`}
        style={{ background: theme.surface }}>
        <div className="flex flex-col gap-3 xl:grid xl:grid-cols-[auto_1fr] xl:items-center xl:gap-6">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto text-base font-semibold sm:text-lg">Soil Sensor Monitor</div>
            <button type="button" onClick={() => setShowSettings(true)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 sm:px-3 sm:text-sm">
              表示設定
            </button>
            {proxyRegistry && user && selected && (
              <button type="button" ref={batteryNotificationsButton} aria-expanded={showBatteryNotifications}
                aria-controls={showBatteryNotifications ? "battery-notification-settings" : undefined}
                onClick={() => setShowBatteryNotifications((open) => !open)}
                className="rounded border border-sky-700 bg-white px-2 py-1 text-xs text-sky-800 sm:px-3 sm:text-sm">
                通知設定
              </button>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-2 xl:flex-row xl:items-center xl:justify-end">
            {allowed.length !== 1 && (
              <div className="flex min-w-0 items-center gap-2">
                <label htmlFor="dashboard-source" className="text-slate-600 shrink-0 text-xs sm:text-sm">データソース：</label>
                <select
                  id="dashboard-source"
                  value={selectedSourceId || ""}
                  onChange={(e) => {
                    setRows(null);
                    setSelectedDeviceFilter("all");
                    setFocusedDeviceId(null);
                    setSelectedCropSeasonId("all");
                    const newId = e.target.value || null;
                    setSelectedSource(newId);
                    updateSettings({ selectedSourceId: newId });
                  }}
                  className="border rounded px-2 py-1 bg-white text-xs sm:text-sm min-w-0 sm:min-w-[14rem]"
                >
                  {allowed.length === 0 && <option value="">(アクセス可能なソースなし)</option>}
                  {allowed.map((s) => (
                    <option key={s.sourceId} value={s.sourceId}>
                      {s.displayName} [{s.schemaType}]
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              aria-expanded={mobileHeaderOpen}
              aria-controls={mobileControlsId}
              onClick={() => setMobileHeaderOpen((open) => !open)}
              className="inline-flex min-h-11 w-full items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 sm:hidden"
            >
              <span className="shrink-0">表示条件・操作</span>
              <span
                title={mobileConditionSummary}
                className="min-w-0 flex-1 truncate text-right text-xs font-normal text-slate-600"
              >
                {mobileConditionSummary}
              </span>
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"
                className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${mobileHeaderOpen ? "rotate-180" : ""}`}>
                <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <div
              id={mobileControlsId}
              hidden={isMobileViewport && !mobileHeaderOpen}
              className="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-end"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-start gap-2 xl:justify-end">
            {selected?.schemaType === "remote-ftp" && (
              <div className="flex items-center gap-1 min-w-0">
                <label htmlFor="dashboard-sheet" className="text-slate-600 shrink-0 text-xs sm:text-sm">シート：</label>
                <select
                  id="dashboard-sheet"
                  value={ftpSheetName}
                  onChange={(e) => { setYearOverride(null); updateSettings({ ftpSheetName: e.target.value }); }}
                  className="border rounded px-2 py-1 bg-white text-xs sm:text-sm"
                >
                  {sheetNames.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </div>
            )}
            {(selected?.schemaType === "m5stack" || selected?.schemaType === "mechatrax") && (
              <div className="flex items-center gap-1 min-w-0">
                <label htmlFor="dashboard-substrate" className="text-slate-600 shrink-0 text-xs sm:text-sm">培地：</label>
                <select
                  id="dashboard-substrate"
                  value={getOwnValue(settings?.substrateTypes, selected.sourceId) ?? "soil"}
                  onChange={(e) => {
                    const val = e.target.value as SubstrateType;
                    updateSettings({
                      substrateTypes: {
                        ...settings!.substrateTypes,
                        [selected.sourceId]: val,
                      },
                      ...switchSubstrateLayout(
                        settings!, selected.sourceId,
                        getOwnValue(settings!.substrateTypes, selected.sourceId) ?? "soil", val,
                      ),
                    });
                  }}
                  className="border rounded px-2 py-1 bg-white text-xs sm:text-sm"
                >
                  {SUBSTRATE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
            )}
            {selected && (
              <button
                type="button"
                onClick={() => setShowCropSeasonSettings(true)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 sm:text-sm"
              >
                作期設定
              </button>
            )}
            {showCropSeasonFilter && (
              <div className="flex items-center gap-1 min-w-0">
                <label htmlFor="dashboard-crop-season" className="text-slate-600 shrink-0 text-xs sm:text-sm">
                  <span className="sm:hidden">作：</span>
                  <span className="hidden sm:inline">作期：</span>
                </label>
                <select
                  id="dashboard-crop-season"
                  aria-label="作期："
                  aria-describedby="dashboard-crop-season-help"
                  title={cropSeasonSettings.mode === "auto"
                    ? `記録間隔が${cropSeasonSettings.gapDays}日を超えた箇所から作期を推定しています。通信停止期間も分割されることがあります。`
                    : "設定した作期の日付範囲で測定データを絞り込みます。"}
                  value={effectiveCropSeasonId}
                  onChange={(event) => {
                    setSelectedCropSeasonId(event.target.value);
                    setYearOverride(null);
                    updateSettings({ dateRange: { type: "all" } });
                  }}
                  className="w-36 max-w-40 min-w-0 border rounded px-1 py-1 bg-white text-xs sm:px-2 sm:text-sm"
                >
                  <option value="all">すべての作</option>
                  {cropSeasonOptions.map((season) => (
                    <option key={season.id} value={season.id}>{season.label}</option>
                  ))}
                </select>
                <span id="dashboard-crop-season-help" className="sr-only">
                  {cropSeasonSettings.mode === "auto"
                    ? `記録間隔が${cropSeasonSettings.gapDays}日を超えた箇所から作期を推定します。通信停止期間も作期の境界と判定されることがあります。`
                    : "設定した作期の日付範囲で絞り込みます。"}
                </span>
              </div>
            )}
            <div className="flex items-center gap-2 flex-wrap">
              <label htmlFor="dashboard-date-range" className="text-slate-600 shrink-0 text-xs sm:text-sm">
                <span className="sm:hidden">期間：</span>
                <span className="hidden sm:inline">表示期間：</span>
              </label>
              <select
                id="dashboard-date-range"
                aria-label="表示期間："
                value={settings?.dateRange.type || "last7d"}
                onChange={(e) => {
                  setSelectedCropSeasonId("all");
                  const value = e.target.value;
                  if (value === "latestRecord" && latestRecordDay) {
                    setYearOverride(null);
                    updateSettings({
                      dateRange: { type: "custom", start: latestRecordDay, end: latestRecordDay },
                    });
                    return;
                  }
                  if (value.startsWith("year:")) {
                    const year = Number(value.slice(5));
                    if (!recordYears.includes(year)) return;
                    setYearOverride({ sourceId: selectedSourceId!, year });
                    updateSettings({
                      dateRange: { type: "custom", start: `${year}-01-01`, end: `${year}-12-31` },
                    });
                    return;
                  }
                  const type = value as DateRangeType;
                  setYearOverride(null);
                  updateSettings({ dateRange: { ...settings!.dateRange, type } });
                }}
                className="w-24 min-w-0 border rounded px-1 py-1 bg-white text-xs sm:w-auto sm:px-2 sm:text-sm"
              >
                {DATE_RANGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
                {recordYears.length > 1 && (
                  <optgroup label="記録年">
                    {recordYears.map((year) => <option key={year} value={`year:${year}`}>{year}年</option>)}
                  </optgroup>
                )}
                {latestRecordDay && <option value="latestRecord">最新記録のある日</option>}
              </select>
              {deviceFilterOptions.length > 1 && (
                <div className="flex items-center gap-1">
                  <label htmlFor="dashboard-device-filter" className="text-slate-600 shrink-0 text-xs sm:text-sm">
                    <span className="sm:hidden">機器：</span>
                    <span className="hidden sm:inline">センサー：</span>
                  </label>
                  <SensorDisplaySelect
                    deviceIds={deviceFilterOptions}
                    deviceNames={deviceNames}
                    filterValue={effectiveDeviceFilter}
                    focusedDeviceId={focusedDeviceId}
                    onFilterChange={setSelectedDeviceFilter}
                    onFocusChange={setFocusedDeviceId}
                  />
                </div>
              )}
              {settings?.dateRange.type === "custom" && (
                <>
                  <label htmlFor="dashboard-date-start" className="sr-only">期間開始日</label>
                  <input id="dashboard-date-start" type="date" className="border rounded px-1 py-0.5 text-xs"
                    value={settings.dateRange.start || ""}
                    onChange={(e) => {
                      setSelectedCropSeasonId("all");
                      setYearOverride(null);
                      updateSettings({ dateRange: { ...settings.dateRange, start: e.target.value } });
                    }} />
                  <span>〜</span>
                    <label htmlFor="dashboard-date-end" className="sr-only">期間終了日</label>
                    <input id="dashboard-date-end" type="date" className="border rounded px-1 py-0.5 text-xs"
                    value={settings.dateRange.end || ""}
                    onChange={(e) => {
                      setSelectedCropSeasonId("all");
                      setYearOverride(null);
                      updateSettings({ dateRange: { ...settings.dateRange, end: e.target.value } });
                    }} />
                </>
              )}
              <button
                onClick={() => {
                  if (!selected) return;
                  const name = selected.displayName.trim().replace(/[\\/:*?"<>|]/g, "_") || selected.sourceId;
                  const sheet = selected.schemaType === "remote-ftp"
                    ? `_${ftpSheetName.trim().replace(/[\\/:*?"<>|]/g, "_")}` : "";
                  downloadCsv(`${name}${sheet}_${format(new Date(), "yyyyMMdd_HHmm")}.csv`, filteredRows);
                }}
                disabled={!filteredRows.length}
                className="px-2 sm:px-3 py-1 rounded bg-emerald-600 text-white disabled:opacity-50 text-xs sm:text-sm">
                CSV
              </button>
            </div>
              </div>
              <div className="flex flex-wrap items-center justify-start gap-2 xl:justify-end">
            <button
              onClick={() => setViewMode(viewMode === "edit" ? "view" : "edit")}
              className={`px-2 sm:px-3 py-1 rounded text-xs sm:text-sm ${
                isViewMode
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
              }`}
              title={isViewMode ? "編集モードに切り替え" : "表示モードに切り替え（印刷向け）"}
            >
              {isViewMode ? "編集モード" : "表示モード"}
            </button>
            {!isViewMode && isAdmin && (
              <a href="./admin" className="px-2 sm:px-3 py-1 rounded bg-slate-800 text-white text-xs sm:text-sm">管理</a>
            )}
            <button
              onClick={() => { signOut(); setUser(null); }}
              className="px-2 sm:px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs sm:text-sm"
            >
              ログアウト
            </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {showBatteryNotifications && proxyRegistry && user && selected && (
        <BatteryNotificationSettings key={JSON.stringify(["battery-settings", user.email, selected.sourceId])}
          source={selected} user={user} monitoringAvailable={batteryMonitoring} deviceNames={deviceNames}
          onSaved={() => setBatteryWarningsRevision((revision) => revision + 1)} onClose={() => {
            setShowBatteryNotifications(false);
            batteryNotificationsButton.current?.focus();
          }} />
      )}
      {batteryMonitoring && user && selected && (
        <BatteryWarnings key={JSON.stringify(["battery-warnings", user.email, selected.sourceId])}
          sourceId={selected.sourceId} email={user.email} idToken={user.idToken} deviceNames={deviceNames}
          revision={batteryWarningsRevision} onOpenSettings={() => setShowBatteryNotifications(true)} />
      )}

      {error && (
        <div className="m-4 p-3 rounded bg-rose-100 text-rose-700 text-sm flex items-center gap-3">
          <span>{error}</span>
          {error.includes("429") && (
            <span className="text-xs text-rose-500">（5秒後に自動リトライ…）</span>
          )}
          <button
            onClick={() => { setError(null); loadRegistry(); }}
            className="ml-auto px-3 py-1 rounded bg-rose-600 text-white text-xs hover:bg-rose-700 shrink-0"
          >
            再試行
          </button>
        </div>
      )}
      {isDataLoading && (
        <div className="m-4 inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-600">
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
          データを読み込み中…
        </div>
      )}

      <main className="p-2 sm:p-4">
        {isDataLoading ? (
          <DashboardSkeleton count={skeletonCount} />
        ) : (
          <>
            {hiddenDeviceIds.size > 0 && (
              <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
                <span>{hiddenDeviceIds.size}台のセンサーを表示対象から除外しています。</span>
                <button type="button" className="font-medium text-sky-800 underline" onClick={() => setShowSettings(true)}>
                  表示設定を開く
                </button>
              </div>
            )}
            {selected?.schemaType === "m5stack" && rows !== null && !error
              && (hiddenDeviceIds.size === 0 || hasVisibleSourceRows) && (
              <>
                <LatestMeasurements rows={visibleMeasurementRows} deviceNames={deviceNames} metrics={measurementMetrics} />
                <details id="measurement-info-section" className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-sm">
                  <summary className="min-h-11 cursor-pointer py-3 font-semibold">測定項目・記録表</summary>
                  <div className="mt-3 space-y-3">
                    <MeasurementHelp />
                    <MeasurementTable
                      key={selectedSourceId}
                      rows={visibleRows}
                      deviceNames={deviceNames}
                      deviceFilter={effectiveDeviceFilter}
                      availableDeviceIds={deviceFilterOptions}
                      onDeviceFilterChange={(filter) => {
                        setFocusedDeviceId(null);
                        setSelectedDeviceFilter(filter);
                      }}
                    />
                  </div>
                </details>
              </>
            )}
            {!selected && allowed.length === 0 && !error && (
              <section role="status" className="mx-auto my-8 max-w-xl rounded-xl border border-amber-200 bg-amber-50 p-6 text-center">
                <h2 className="text-base font-semibold text-slate-800">利用できるデータソースがありません</h2>
                <p className="mt-2 text-sm text-slate-600">
                  管理者に、アカウントの登録とデータソースの閲覧権限を確認してもらってください。
                </p>
              </section>
            )}
            {selected && rows !== null && deviceFilteredRows.length === 0 && (
              <section role="status" className="mx-auto my-6 max-w-xl rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm">
                <h2 className="text-base font-semibold text-slate-800">
                  {visibleRows.length > 0 && effectiveDeviceFilter !== "all"
                    ? "選択したセンサーに表示期間のデータがありません"
                    : filteredRows.length > 0 ? "表示中のセンサーがありません" : "表示期間に測定データがありません"}
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  {visibleRows.length > 0 && effectiveDeviceFilter !== "all"
                    ? "別の表示期間を選ぶか、すべてのセンサーを表示してください。"
                    : filteredRows.length > 0
                    ? "このデータソースのセンサーをすべて非表示にしています。設定から表示を再開できます。測定データは削除されません。"
                    : rows.length > 0 && settings?.dateRange.type !== "all"
                      ? "選択した期間には記録がありません。取得済みデータ全体を表示して記録のある期間を確認できます。"
                      : "表示期間を広げるか、別のシートを選択してください。新しい測定データがまだ届いていない場合は、取り込み状況も確認してください。"}
                </p>
                {filteredRows.length > 0 && (
                  <button type="button" className="mt-4 min-h-11 rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800"
                    onClick={() => setShowSettings(true)}>
                    センサーの表示設定
                  </button>
                )}
                {visibleRows.length > 0 && effectiveDeviceFilter !== "all" && (
                  <button type="button" className="mt-4 min-h-11 rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800"
                    onClick={() => {
                      setFocusedDeviceId(null);
                      setSelectedDeviceFilter("all");
                    }}>
                    すべてのセンサーを表示
                  </button>
                )}
                {filteredRows.length === 0 && rows.length > 0 && settings?.dateRange.type !== "all" && (
                  <button
                    type="button"
                    className="mt-4 min-h-11 rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
                    onClick={() => {
                      setYearOverride(null);
                      updateSettings({ dateRange: { type: "all" } });
                    }}
                  >
                    全期間を表示
                  </button>
                )}
              </section>
            )}
            <div id="dashboard-charts">
              <ChartSelectionProvider
                rows={deviceFilteredRows}
                focusedDeviceId={focusedDeviceId}
                onFocusChange={setFocusedDeviceId}
              >
                {!isViewMode && (
                  <div className="mb-2 flex justify-end">
                    <AddPanelToolbar
                      onAddText={handleAddTextPanel}
                      onAddChart={handleAddChartPanel}
                      existingPanels={customLayout
                        ? (visibleCustomLayout || customLayout).panels.length
                        : visiblePanels.length + (settings?.userTextPanels ?? []).length}
                      cols={customLayout?.cols ?? 12}
                    />
                  </div>
                )}
                {deviceFilteredRows.length > 0 && (
                  <p className="mb-2 text-xs text-slate-600">
                    タップすると全グラフの時刻をそろえ、各グラフに近い測定値を表示します。線の切れ目は
                    {MAX_CONNECTED_GAP_MS / 3_600_000}時間を超える記録間隔です（0ではなく、記録なしを示します）。
                  </p>
                )}
                {customLayout ? (
                  <CustomLayoutDashboard
                    key={`custom-layout-${selectedSourceId ?? "none"}-${activeYear}-${customLayoutResetKey}`}
                    layout={visibleCustomLayout || customLayout}
                    rows={deviceFilteredRows}
                    events={deviceFilteredEvents}
                    panelSettings={settings?.panelSettings}
                    deviceColors={settings?.deviceColors}
                    deviceNames={deviceNames}
                    showEventLabels={showEventLabels}
                    bgColor={settings?.bgColor}
                    chartBgColor={settings?.chartBgColor}
                    textOverrides={settings?.textOverrides}
                    onTextEdit={isViewMode ? undefined : handleTextEdit}
                    onRemoveTextPanel={isViewMode ? undefined : handleRemoveUserPanel}
                    readOnly={isViewMode}
                  />
                ) : (
                  <GridContainer
                    layout={currentLayout}
                    panels={visiblePanels}
                    filteredRows={deviceFilteredRows}
                    visibleEvents={deviceFilteredEvents}
                    colors={theme.chartColors}
                    settings={settings}
                    deviceNames={deviceNames}
                    showEventLabels={showEventLabels}
                    chartBgColor={settings?.chartBgColor}
                    onLayoutChange={handleLayoutChange}
                    userTextPanels={settings?.userTextPanels ?? []}
                    textOverrides={settings?.textOverrides ?? {}}
                    onTextEdit={isViewMode ? undefined : handleTextEdit}
                    onRemoveUserPanel={isViewMode ? undefined : handleRemoveUserPanel}
                    readOnly={isViewMode}
                  />
                )}
              </ChartSelectionProvider>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <a className="inline-flex min-h-11 items-center py-2 text-sm text-sky-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700" href="#dashboard-top">ページ上部へ戻る</a>
              <UserManualLink />
            </div>
          </>
        )}
      </main>

      {showSettings && settings && (
        <SettingsModal
          settings={settings}
          panels={settingsPanels}
          rows={filteredRows}
          allRows={rows ?? []}
          sourceId={selectedSourceId}
          schemaType={selected?.schemaType}
          onSave={(s) => { updateSettings(s); setShowSettings(false); }}
          onClose={() => setShowSettings(false)}
          onResetLayout={handleResetLayout}
          onSavePreset={handleSavePreset}
          onLoadPreset={handleLoadPreset}
          onDeletePreset={handleDeletePreset}
        />
      )}
      {showCropSeasonSettings && selected && settings && (
        <CropSeasonSettingsDialog
          sourceName={selected.displayName}
          settings={cropSeasonSettings}
          onSave={(cropSeasons: CropSeasonSettings) => {
            updateSettings({
              cropSeasonsBySource: {
                ...settings.cropSeasonsBySource,
                [selected.sourceId]: cropSeasons,
              },
            });
            setSelectedCropSeasonId("all");
            setYearOverride(null);
            setShowCropSeasonSettings(false);
          }}
          onClose={() => setShowCropSeasonSettings(false)}
        />
      )}
    </div>
  );
}

function DashboardSkeleton({ count }: { count: number }) {
  const cardCount = Math.min(Math.max(count, 4), 8);

  return (
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      {Array.from({ length: cardCount }).map((_, i) => (
        <section
          key={`skeleton-${i}`}
          className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow"
        >
          <div className="space-y-3 p-3">
            <div className="h-4 w-32 animate-pulse rounded bg-slate-200" />
            <div className="h-36 animate-pulse rounded-xl bg-slate-100" />
            <div className="grid grid-cols-3 gap-2">
              <div className="h-2 animate-pulse rounded bg-slate-100" />
              <div className="h-2 animate-pulse rounded bg-slate-100" />
              <div className="h-2 animate-pulse rounded bg-slate-100" />
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

// ─── Grid Container (uses useContainerWidth hook) ───────────────────────────

function GridContainer({ layout, panels, filteredRows, visibleEvents, colors, settings, deviceNames, showEventLabels, chartBgColor, onLayoutChange, userTextPanels, textOverrides, onTextEdit, onRemoveUserPanel, readOnly }: {
  layout: LayoutItem[];
  panels: ThemePanel[];
  filteredRows: NormalizedRow[];
  visibleEvents: EventRow[];
  colors: string[];
  settings: UserSettings | null;
  deviceNames?: Record<string, string>;
  showEventLabels: boolean;
  chartBgColor?: string;
  onLayoutChange: (layout: Layout) => void;
  userTextPanels: TextPanelConfig[];
  textOverrides: Record<string, string>;
  onTextEdit?: (panelId: string, content: string) => void;
  onRemoveUserPanel?: (panelId: string) => void;
  readOnly?: boolean;
}) {
  const { width, containerRef } = useContainerWidth();
  const rowHeight = width < 640 ? 52 : width < 1024 ? 64 : 68;

  // Build merged layout: chart panels + user text/chart panels
  const mergedLayout = useMemo(() => {
    const textLayouts = userTextPanels.map((p) => ({
      i: p.id,
      x: p.position.x,
      y: p.position.y,
      w: p.position.w,
      h: p.position.h,
      minW: 1,
      minH: 1,
    }));
    return [...layout, ...textLayouts];
  }, [layout, userTextPanels]);

  const responsiveLayouts = useMemo(() => {
    const ordered = [...mergedLayout].sort((a, b) => a.y - b.y || a.x - b.x);
    const isDefaultStack = userTextPanels.length === 0
      && panels.length === mergedLayout.length
      && panels.every((panel) => !panel.id.startsWith("user-"))
      && ordered.length >= 3
      && ordered.every((item, index) => (
        item.x === 0 && item.y === index * 4 && item.h === 4 && (item.w === 4 || item.w === 12)
      ));

    if (!isDefaultStack) return { lg: mergedLayout, md: mergedLayout, sm: mergedLayout };

    return {
      lg: ordered.map((item, index) => ({
        ...item, x: (index % 2) * 6, y: Math.floor(index / 2) * 4, w: 6,
      })),
      md: ordered.map((item, index) => ({
        ...item, x: (index % 2) * 4, y: Math.floor(index / 2) * 4, w: 4,
      })),
      sm: ordered.map((item, index) => ({
        ...item, x: 0, y: index * 4, w: 4,
      })),
    };
  }, [mergedLayout, panels, userTextPanels.length]);

  const handleResponsiveLayoutChange = useCallback((nextLayout: Layout) => {
    const matchesResponsiveLayout = Object.values(responsiveLayouts).some((expected) => (
      nextLayout.length === expected.length && nextLayout.every((item) => {
        const match = expected.find((candidate) => candidate.i === item.i);
        return match && match.x === item.x && match.y === item.y && match.w === item.w && match.h === item.h;
      })
    ));
    if (!matchesResponsiveLayout) onLayoutChange(nextLayout);
  }, [onLayoutChange, responsiveLayouts]);

  return (
    <div ref={containerRef as React.Ref<HTMLDivElement>}>
      {width > 0 && (
        <ResponsiveGridLayout
          width={width}
          className="layout"
          layouts={responsiveLayouts}
          breakpoints={{ lg: 996, md: 768, sm: 480 }}
          cols={{ lg: 12, md: 8, sm: 4 }}
          rowHeight={rowHeight}
          onLayoutChange={readOnly ? undefined : handleResponsiveLayoutChange}
          dragConfig={{ handle: ".panel-drag-handle", enabled: !readOnly }}
        >
          {panels.map((p) => (
            <div key={p.id}>
              {p.id.startsWith("user-chart-") && !readOnly ? (
                <UserPanelWrapper panelId={p.id} onRemove={onRemoveUserPanel!}>
                  <Panel
                    panel={p}
                    rows={filteredRows}
                    events={visibleEvents}
                    colors={colors}
                    panelSettings={getOwnValue(settings?.panelSettings, p.id)}
                    deviceColors={settings?.deviceColors || {}}
                    deviceNames={deviceNames}
                    showEventLabels={showEventLabels}
                    chartBgColor={chartBgColor}
                    readOnly={readOnly}
                  />
                </UserPanelWrapper>
              ) : (
                <Panel
                  panel={p}
                  rows={filteredRows}
                  events={visibleEvents}
                  colors={colors}
                  panelSettings={getOwnValue(settings?.panelSettings, p.id)}
                  deviceColors={settings?.deviceColors || {}}
                  deviceNames={deviceNames}
                  showEventLabels={showEventLabels}
                  chartBgColor={chartBgColor}
                  readOnly={readOnly}
                />
              )}
            </div>
          ))}
          {userTextPanels.map((tp) => (
            <div key={tp.id}>
              <NormalTextPanel
                panel={tp}
                overrideContent={getOwnValue(textOverrides, tp.id)}
                onEdit={onTextEdit}
                onRemove={onRemoveUserPanel}
                chartBgColor={chartBgColor}
                readOnly={readOnly}
              />
            </div>
          ))}
        </ResponsiveGridLayout>
      )}
    </div>
  );
}

// ─── Panel ──────────────────────────────────────────────────────────────────

function Panel({ panel, rows, events, colors, panelSettings, deviceColors, deviceNames, showEventLabels, chartBgColor, readOnly }: {
  panel: ThemePanel;
  rows: NormalizedRow[];
  events: EventRow[];
  colors: string[];
  panelSettings?: PanelSettings;
  deviceColors: DeviceColorMap;
  deviceNames?: Record<string, string>;
  showEventLabels: boolean;
  chartBgColor?: string;
  readOnly?: boolean;
}) {
  const datasets = useMemo(
    () => buildDatasets(panel, rows, colors, deviceColors, deviceNames),
    [panel, rows, colors, deviceColors, deviceNames],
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
    // Determine data time range from datasets to exclude out-of-range events
    let dataMin = Infinity;
    let dataMax = -Infinity;
    for (const ds of datasets) {
      for (const pt of ds.data as { x: number }[]) {
        if (pt.x < dataMin) dataMin = pt.x;
        if (pt.x > dataMax) dataMax = pt.x;
      }
    }

    return events
      .filter((e) => {
        if (e.deviceId && e.deviceId !== "*") return false; // non-custom panels: skip per-device events (except wildcard)
        const ts = parseTs(e.date);
        if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax)) return false;
        return ts >= dataMin && ts <= dataMax;
      })
      .map((e, i) => ({
        [`ev-${i}`]: {
          type: "line" as const, xMin: parseTs(e.date), xMax: parseTs(e.date),
          borderColor: e.color || "#ef4444", borderWidth: 1,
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
      })).reduce((acc, cur) => ({ ...acc, ...cur }), {});
  }, [events, datasets, showEventLabels]);

  const shouldShowEvents = panel.metric !== "air_temp_c";

  const yMin = panelSettings?.yMin ?? panel.yMin;
  const yMax = panelSettings?.yMax ?? panel.yMax;
  const yLabel = panelSettings?.yLabel;
  const showPoints = panelSettings?.showPoints ?? panel.showPoints ?? false;
  const compactLegend = typeof window !== "undefined" && window.innerWidth < 640 && datasets.length > 4;

  return (
    <section
      className="rounded-2xl shadow p-3 flex flex-col h-full"
      style={{ backgroundColor: chartBgColor || "#ffffff" }}>
      <h3 className={`text-sm font-semibold mb-1 ${readOnly ? "" : "panel-drag-handle cursor-move"} select-none`}>
        {readOnly ? "" : "⠿ "}{panel.title}
      </h3>
      <div className="relative flex-1 min-h-0">
        {datasets.length === 0 && (
          <div className="flex h-full items-center justify-center text-sm opacity-80">このグラフのデータがありません</div>
        )}
        {datasets.length > 0 && <Line
          data={{ datasets: chartDatasets }}
          options={{
            responsive: true, maintainAspectRatio: false,
            parsing: false, animation: false,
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
                  displayFormats: { minute: "yyyy/M/d HH:mm", hour: "yyyy/M/d HH:mm", day: "yyyy/M/d", week: "yyyy/M/d", month: "yyyy/M" },
                },
                ticks: {
                  maxTicksLimit: 6,
                  font: { size: 9 },
                },
              },
              y: {
                min: yMin, max: yMax,
                title: yLabel ? { display: true, text: yLabel } : undefined,
              },
            },
            plugins: {
              legend: {
                display: LEGEND_ONLY_IF_MULTIPLE.has(panel.metric) ? datasets.length > 1 : true,
                position: "bottom" as const,
                labels: compactLegend ? {
                  boxWidth: 18,
                  padding: 6,
                  font: { size: 10 },
                  generateLabels: (chart) => ChartJS.defaults.plugins.legend.labels.generateLabels(chart)
                    .map((item) => ({ ...item, text: compactLegendText(item.text) })),
                } : undefined,
              },
              tooltip: { mode: "nearest", intersect: false },
              annotation: {
                annotations: {
                  ...(shouldShowEvents ? annotations : {}),
                  ...(selectedTimestamp === null ? {} : {
                    selectedTime: {
                      type: "line" as const,
                      xMin: selectedTimestamp,
                      xMax: selectedTimestamp,
                      borderColor: "#0f172a",
                      borderWidth: 1.5,
                      borderDash: [4, 3],
                    },
                  }),
                },
              },
            },
            elements: {
              point: { radius: showPoints ? 2 : 0 },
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
    </section>
  );
}

// ─── buildDatasets ──────────────────────────────────────────────────────────

const METRIC_LABELS: Record<string, string> = {
  vwc_pct: "VWC 一般土壌",
  vwc_rock_pct: "VWC ロックウール",
  vwc_coco_pct: "VWC ココピート",
  ec_bulk_dsm: "Bulk EC",
  ec_pore_dsm: "Pore EC",
  ec_pore_coco_dsm: "Pore EC ココピート",
};

function compactLegendText(label: string) {
  const separator = label.lastIndexOf(" - ");
  if (separator < 0) return label;

  const metric = label.slice(separator + 3);
  const compactMetric = {
    "VWC 一般土壌": "土壌",
    "VWC ロックウール": "ロック",
    "VWC ココピート": "ココ",
    "Bulk EC": "Bulk",
    "Pore EC": "Pore",
    "Pore EC ココピート": "Pore ココ",
  }[metric] ?? metric;
  return `${label.slice(0, separator)} - ${compactMetric}`;
}

function buildDatasets(
  panel: ThemePanel,
  rows: NormalizedRow[],
  colors: string[],
  deviceColors: DeviceColorMap,
  deviceNames?: Record<string, string>,
) {
  // Multi-metric mode (for "all" substrate panels)
  if (panel.metrics && panel.metrics.length > 1) {
    return buildMultiMetricDatasets(panel.metrics, rows, colors, deviceColors, deviceNames);
  }

  // Shared metrics (weather): merge all devices into one dataset, dedup by timestamp
  if (SHARED_METRICS.has(panel.metric)) {
    const seen = new Map<number, number>();
    for (const r of rows) {
      const v = (r as Record<string, unknown>)[panel.metric];
      if (typeof v !== "number" || !Number.isFinite(v) || !r.ts) continue;
      const x = parseTs(r.ts);
      if (!Number.isFinite(x)) continue;
      if (!seen.has(x)) seen.set(x, v);
    }
    if (seen.size === 0) return [];
    const data = Array.from(seen.entries()).map(([x, y]) => ({ x, y }));
    data.sort((a, b) => a.x - b.x);
    return [{
      label: panel.title,
      borderColor: colors[0],
      backgroundColor: colors[0] + "20",
      data,
      spanGaps: MAX_CONNECTED_GAP_MS,
    }];
  }

  const groups = new Map<string, {
    color: string;
    label: string;
    deviceId?: string;
    data: { x: number; y: number }[];
  }>();
  let i = 0;
  for (const r of rows) {
    const v = (r as Record<string, unknown>)[panel.metric];
    if (typeof v !== "number" || !Number.isFinite(v) || !r.ts) continue;
    const x = parseTs(r.ts);
    if (!Number.isFinite(x)) continue;
    const key = r.deviceId || "(default)";
    if (!groups.has(key)) {
      const color = getOwnValue(deviceColors, key) || colors[i % colors.length];
      groups.set(key, {
        color,
        label: deviceDisplayName(key, deviceNames),
        deviceId: r.deviceId || undefined,
        data: [],
      });
      i++;
    }
    groups.get(key)!.data.push({ x, y: v });
  }
  return Array.from(groups.values()).map((g) => ({
    label: g.label,
    deviceId: g.deviceId,
    borderColor: g.color,
    backgroundColor: g.color + "20",
    data: g.data.sort((a, b) => a.x - b.x),
    spanGaps: MAX_CONNECTED_GAP_MS,
  }));
}

function buildMultiMetricDatasets(
  metrics: string[],
  rows: NormalizedRow[],
  colors: string[],
  deviceColors: DeviceColorMap,
  deviceNames?: Record<string, string>,
) {
  // Group by device × metric so legend shows device serial numbers
  const groups = new Map<string, {
    color: string;
    label: string;
    deviceId?: string;
    data: { x: number; y: number }[];
  }>();
  let colorIdx = 0;
  for (const r of rows) {
    if (!r.ts) continue;
    const x = parseTs(r.ts);
    if (!Number.isFinite(x)) continue;
    const deviceId = r.deviceId || "(default)";
    for (const metric of metrics) {
      const v = (r as Record<string, unknown>)[metric];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      const key = `${deviceId}::${metric}`;
      if (!groups.has(key)) {
        const metricLabel = METRIC_LABELS[metric] || metric;
        const label = `${deviceDisplayName(deviceId, deviceNames)} - ${metricLabel}`;
        const color = getOwnValue(deviceColors, deviceId) || colors[colorIdx % colors.length];
        groups.set(key, { color, label, deviceId: r.deviceId || undefined, data: [] });
        colorIdx++;
      }
      groups.get(key)!.data.push({ x, y: v });
    }
  }
  return Array.from(groups.values()).map((g) => ({
    label: g.label,
    deviceId: g.deviceId,
    borderColor: g.color,
    backgroundColor: g.color + "20",
    data: g.data.sort((a, b) => a.x - b.x),
    spanGaps: MAX_CONNECTED_GAP_MS,
  }));
}

// ─── Metric label map for chart creation ────────────────────────────────────

const METRIC_OPTIONS: { value: Metric; label: string }[] = [
  { value: "vwc_pct", label: "VWC (体積含水率 %)" },
  { value: "ec_bulk_dsm", label: "Bulk EC (dS/m)" },
  { value: "ec_pore_dsm", label: "Pore EC (dS/m)" },
  { value: "temperature_c", label: "土壌温度 (℃)" },
  { value: "battery_v", label: "バッテリー電圧 (V)" },
  { value: "battery_pct", label: "バッテリー (%)" },
  { value: "rssi_dbm", label: "RSSI (dBm)" },
  { value: "air_temp_c", label: "外気温 (℃)" },
  { value: "precip_1h_mm", label: "降水量 (mm/h)" },
  { value: "sunshine_1h_h", label: "日照時間 (h)" },
  { value: "vwc_rock_pct", label: "VWC ロックウール (%)" },
  { value: "vwc_coco_pct", label: "VWC ココピート (%)" },
  { value: "ec_pore_coco_dsm", label: "Pore EC ココピート (dS/m)" },
];

// ─── Add Panel Toolbar ──────────────────────────────────────────────────────

function AddPanelToolbar({ onAddText, onAddChart, existingPanels, cols }: {
  onAddText: (panel: TextPanelConfig) => void;
  onAddChart: (panel: UserChartPanel) => void;
  existingPanels: number;
  cols: number;
}) {
  const [showChartForm, setShowChartForm] = useState(false);
  const [chartTitle, setChartTitle] = useState("");
  const [chartMetric, setChartMetric] = useState<Metric>("vwc_pct");

  const handleAddText = () => {
    const id = `user-text-${Date.now()}`;
    const y = Math.max(0, existingPanels * 4);
    onAddText({
      type: "text",
      id,
      content: "テキストを入力",
      fontSize: "1rem",
      align: "left",
      position: { x: 0, y, w: Math.min(4, cols), h: 1 },
    });
  };

  const handleAddChart = () => {
    if (!chartTitle.trim()) return;
    const id = `user-chart-${Date.now()}`;
    const y = Math.max(0, existingPanels * 4);
    onAddChart({
      id,
      title: chartTitle.trim(),
      metric: chartMetric,
      x: 0, y, w: 12, h: 4,
    });
    setChartTitle("");
    setShowChartForm(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        onClick={handleAddText}
        className="px-3 py-1 rounded bg-indigo-600 text-white text-xs hover:bg-indigo-700"
      >
        + テキストボックス
      </button>
      {showChartForm ? (
        <div className="flex items-center gap-2 flex-wrap">
          <input
            type="text"
            placeholder="グラフタイトル"
            value={chartTitle}
            onChange={(e) => setChartTitle(e.target.value)}
            className="border rounded px-2 py-1 text-xs w-40"
            maxLength={60}
            onKeyDown={(e) => { if (e.key === "Enter") handleAddChart(); if (e.key === "Escape") setShowChartForm(false); }}
            autoFocus
          />
          <select
            value={chartMetric}
            onChange={(e) => setChartMetric(e.target.value as Metric)}
            className="border rounded px-1 py-1 text-xs"
          >
            {METRIC_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <button
            onClick={handleAddChart}
            disabled={!chartTitle.trim()}
            className="px-2 py-1 rounded bg-emerald-600 text-white text-xs hover:bg-emerald-700 disabled:opacity-40"
          >
            追加
          </button>
          <button
            onClick={() => setShowChartForm(false)}
            className="px-2 py-1 rounded border border-slate-300 text-xs hover:bg-slate-100"
          >
            キャンセル
          </button>
        </div>
      ) : (
        <button
          onClick={() => setShowChartForm(true)}
          className="px-3 py-1 rounded bg-emerald-600 text-white text-xs hover:bg-emerald-700"
        >
          + グラフ
        </button>
      )}
    </div>
  );
}

// ─── Normal Text Panel (for default theme layout) ───────────────────────────

function NormalTextPanel({ panel, overrideContent, onEdit, onRemove, chartBgColor, readOnly }: {
  panel: TextPanelConfig;
  overrideContent?: string;
  onEdit?: (panelId: string, content: string) => void;
  onRemove?: (panelId: string) => void;
  chartBgColor?: string;
  readOnly?: boolean;
}) {
  const content = overrideContent ?? panel.content ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    }
  }, [editing]);

  const handleSave = () => {
    onEdit?.(panel.id, draft);
    setEditing(false);
  };

  if (editing && !readOnly) {
    return (
      <section
        className="rounded-2xl shadow p-3 flex flex-col h-full"
        style={{ backgroundColor: chartBgColor || "#ffffff" }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleSave();
            if (e.key === "Escape") { setDraft(content); setEditing(false); }
          }}
          className="flex-1 resize-none rounded border border-indigo-400 px-2 py-1 outline-none focus:border-indigo-300 text-sm"
        />
        <div className="flex gap-1 justify-end mt-1">
          <button onClick={handleSave} className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px]">保存</button>
          <button onClick={() => { setDraft(content); setEditing(false); }} className="px-2 py-0.5 rounded bg-slate-200 text-[10px]">キャンセル</button>
        </div>
      </section>
    );
  }

  return (
    <section
      className={`group relative rounded-2xl shadow p-3 flex items-center h-full ${readOnly ? "" : "panel-drag-handle cursor-move"}`}
      style={{
        backgroundColor: chartBgColor || "#ffffff",
        fontSize: panel.fontSize ?? "1rem",
        textAlign: panel.align ?? "left",
        whiteSpace: "pre-line",
        lineHeight: 1.3,
      }}
      onDoubleClick={readOnly ? undefined : () => { setDraft(content); setEditing(true); }}
    >
      {content}
      {!readOnly && (
        <div className="panel-controls absolute top-1 right-1 flex gap-0.5 opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
          <button
            onClick={(e) => { e.stopPropagation(); setDraft(content); setEditing(true); }}
            className="px-1.5 py-0.5 rounded bg-indigo-600/80 text-white text-[10px] hover:bg-indigo-700"
            title="編集"
            aria-label="テキストパネルを編集"
          >✎</button>
          <button
            onClick={(e) => { e.stopPropagation(); onRemove?.(panel.id); }}
            className="px-1.5 py-0.5 rounded bg-rose-600/80 text-white text-[10px] hover:bg-rose-700"
            title="削除"
            aria-label="テキストパネルを削除"
          >✕</button>
        </div>
      )}
    </section>
  );
}

// ─── User Panel Wrapper (delete button for user-created chart panels) ───────

function UserPanelWrapper({ panelId, onRemove, children }: {
  panelId: string;
  onRemove: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="group relative h-full">
      {children}
      <div className="panel-controls absolute top-1 right-1 flex opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
        <button
          onClick={(e) => { e.stopPropagation(); onRemove(panelId); }}
          className="px-1.5 py-0.5 rounded bg-rose-600/80 text-white text-[10px] hover:bg-rose-700"
          title="削除"
          aria-label="追加したグラフを削除"
        >✕</button>
      </div>
    </div>
  );
}

// ─── Settings Modal ─────────────────────────────────────────────────────────

function SettingsModal({ settings, panels, rows, allRows, sourceId, schemaType, onSave, onClose, onResetLayout, onSavePreset, onLoadPreset, onDeletePreset }: {
  settings: UserSettings;
  panels: SettingsPanelInfo[];
  rows: NormalizedRow[];
  allRows: NormalizedRow[];
  sourceId: string | null;
  schemaType?: string;
  onSave: (s: Partial<UserSettings>) => void;
  onClose: () => void;
  onResetLayout: () => void;
  onSavePreset: (name: string) => void;
  onLoadPreset: (preset: LayoutPreset) => void;
  onDeletePreset: (presetId: string) => void;
}) {
  const [panelSettings, setPanelSettings] = useState(settings.panelSettings);
  const [deviceColors, setDeviceColors] = useState(settings.deviceColors);
  const [deviceNames, setDeviceNames] = useState(
    sourceId ? getOwnValue(settings.deviceNamesBySource, sourceId) ?? {} : {},
  );
  const [hiddenDevices, setHiddenDevices] = useState(
    sourceId ? getOwnValue(settings.hiddenDevicesBySource, sourceId) ?? {} : {},
  );
  const [showAirTemperature, setShowAirTemperature] = useState(settings.showAirTemperature ?? false);
  const [showPrecipitation, setShowPrecipitation] = useState(settings.showPrecipitation ?? false);
  const [showSunshine, setShowSunshine] = useState(settings.showSunshine ?? false);
  const [showEventLabels, setShowEventLabels] = useState(settings.showEventLabels ?? true);
  const [bgColor, setBgColor] = useState(settings.bgColor ?? "");
  const [chartBgColor, setChartBgColor] = useState(settings.chartBgColor ?? "");
  const [localEvents, setLocalEvents] = useState<EventRow[]>(settings.localEvents ?? []);
  const [newEventDate, setNewEventDate] = useState("");
  const [newEventLabel, setNewEventLabel] = useState("");
  const [newEventColor, setNewEventColor] = useState("#ef4444");
  const [presetName, setPresetName] = useState("");
  const [category, setCategory] = useState<"display" | "axis" | "events" | "layout">("display");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => previousFocus?.focus();
  }, []);

  // Collect unique device IDs from the data
  const deviceIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) if (r.deviceId) set.add(r.deviceId);
    return Array.from(set).sort();
  }, [rows]);
  const nameDeviceIds = useMemo(() => {
    const ids = new Set([...Object.keys(deviceNames), ...Object.keys(hiddenDevices)]);
    for (const row of allRows) if (row.deviceId) ids.add(row.deviceId);
    return [...ids].sort();
  }, [allRows, deviceNames, hiddenDevices]);

  // Collect unique metrics for batch Y-axis control
  const uniqueMetrics = useMemo(() => {
    const seen = new Set<string>();
    return panels.filter((p) => {
      if (seen.has(p.metric)) return false;
      seen.add(p.metric);
      return true;
    }).map((p) => ({ metric: p.metric, title: p.title }));
  }, [panels]);

  const groupedPanels = useMemo(
    () => uniqueMetrics.map((m) => ({
      ...m,
      panels: panels.filter((p) => p.metric === m.metric),
    })),
    [panels, uniqueMetrics],
  );

  const applyBatchYAxis = (
    metric: string,
    patch: { yMin?: number; yMax?: number; updateMin?: boolean; updateMax?: boolean },
  ) => {
    setPanelSettings((prev) => {
      const updates = panels.filter((p) => p.metric === metric).map((p) => [
        p.id,
        {
          ...getOwnValue(prev, p.id),
          ...(patch.updateMin ? { yMin: patch.yMin } : {}),
          ...(patch.updateMax ? { yMax: patch.yMax } : {}),
        },
      ]);
      return { ...prev, ...Object.fromEntries(updates) };
    });
  };

  const DEFAULT_PALETTE = [
    "#0ea5e9", "#22c55e", "#eab308", "#ef4444", "#a855f7",
    "#14b8a6", "#f97316", "#ec4899", "#6366f1", "#84cc16",
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dashboard-settings-title"
        aria-describedby="dashboard-settings-description"
        tabIndex={-1}
        className="flex flex-col bg-white rounded-none sm:rounded-xl shadow-xl w-full h-full sm:h-auto sm:max-w-2xl sm:max-h-[80vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key !== "Tab") return;
          const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
            "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary",
          ) ?? []).filter((element) => !element.closest("[hidden]") &&
            (element.tagName === "SUMMARY" || !element.closest("details:not([open])")));
          if (!focusable.length) {
            e.preventDefault();
            dialogRef.current?.focus();
            return;
          }
          if (e.shiftKey && (document.activeElement === focusable[0] || document.activeElement === dialogRef.current)) {
            e.preventDefault();
            focusable[focusable.length - 1].focus();
          } else if (!e.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
            e.preventDefault();
            focusable[0].focus();
          }
        }}
      >
        <div className="shrink-0 border-b bg-white px-4 pt-4 pb-3 sm:px-6 sm:pt-6">
          <h2 id="dashboard-settings-title" className="text-lg font-bold">ダッシュボード設定</h2>
          <p id="dashboard-settings-description" className="mt-1 text-xs text-slate-500">
            表示・Y軸・イベントの変更は「保存」で反映されます。プリセットとリセットはすぐに反映されます。
          </p>
          <nav aria-label="設定カテゴリ" className="mt-3 flex flex-wrap gap-1">
            {([
              ["display", "表示"], ["axis", "Y軸"], ["events", "イベント"], ["layout", "レイアウト"],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={category === id}
                onClick={() => setCategory(id)}
                className={`rounded px-3 py-1 text-sm ${category === id ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        {/* Batch Y-axis settings by metric */}
        <section className="mb-6" hidden={category !== "axis"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">一括Y軸設定（メトリック別）</h3>
          <div className="space-y-2">
            {uniqueMetrics.map(({ metric, title }) => (
              <div key={metric} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="w-full sm:w-36 truncate font-medium">{title}</span>
                <label>Min:</label>
                <input type="number" step="any" className="border rounded w-16 px-1"
                  aria-label={`${title} 一括最小値`}
                  placeholder="auto"
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : undefined;
                    applyBatchYAxis(metric, { yMin: val, updateMin: true });
                  }} />
                <label>Max:</label>
                <input type="number" step="any" className="border rounded w-16 px-1"
                  aria-label={`${title} 一括最大値`}
                  placeholder="auto"
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : undefined;
                    applyBatchYAxis(metric, { yMax: val, updateMax: true });
                  }} />
                <button
                  className="px-2 py-0.5 text-xs bg-blue-100 text-blue-700 rounded hover:bg-blue-200"
                  onClick={() => {
                    // Find first panel of this metric with settings and apply to all
                    const first = panels.find((p) => p.metric === metric && getOwnValue(panelSettings, p.id));
                    if (first) {
                      const ps = getOwnValue(panelSettings, first.id);
                      applyBatchYAxis(metric, {
                        yMin: ps?.yMin,
                        yMax: ps?.yMax,
                        updateMin: true,
                        updateMax: true,
                      });
                    }
                  }}
                >
                  一括適用
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Panel axis settings */}
        <section className="mb-6" hidden={category !== "axis"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">パネル設定（Y軸）</h3>
          <div className="space-y-4">
            {groupedPanels.map((group) => (
              <details key={group.metric} className="border border-slate-200 rounded p-2">
                <summary className="cursor-pointer text-xs font-semibold text-slate-600">
                  {group.title} ({group.panels.length})
                </summary>
                <div className="mt-2 space-y-2">
                  {group.panels.map((p) => {
                    const ps = getOwnValue(panelSettings, p.id) || {};
                    const update = (patch: Partial<PanelSettings>) => {
                      setPanelSettings((prev) => {
                        const current = getOwnValue(prev, p.id) || {};
                        return { ...prev, [p.id]: { ...current, ...patch } };
                      });
                    };
                    return (
                      <div key={p.id} className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="w-full sm:w-48 truncate font-medium" title={p.displayName || p.title}>
                          {p.displayName || p.title}
                        </span>
                        <span className="hidden sm:inline w-16 truncate font-mono text-slate-500" title={p.id}>{p.id}</span>
                        <label>Min:</label>
                        <input type="number" step="any" className="border rounded w-16 px-1"
                          aria-label={`${p.displayName || p.title} ${p.id} 最小値`}
                          value={ps.yMin ?? ""} placeholder="auto"
                          onChange={(e) => update({
                            yMin: e.target.value ? Number(e.target.value) : undefined,
                          })} />
                        <label>Max:</label>
                        <input type="number" step="any" className="border rounded w-16 px-1"
                          aria-label={`${p.displayName || p.title} ${p.id} 最大値`}
                          value={ps.yMax ?? ""} placeholder="auto"
                          onChange={(e) => update({
                            yMax: e.target.value ? Number(e.target.value) : undefined,
                          })} />
                        <label>ラベル:</label>
                        <input type="text" className="border rounded w-24 px-1"
                          aria-label={`${p.displayName || p.title} ${p.id} 軸ラベル`}
                          value={ps.yLabel ?? ""} placeholder={p.title}
                          onChange={(e) => update({ yLabel: e.target.value || undefined })} />
                      </div>
                    );
                  })}
                </div>
              </details>
            ))}
          </div>
        </section>

        {schemaType === "m5stack" && sourceId && (
        <section className="mb-6" hidden={category !== "display"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">装置の表示名</h3>
          <p className="mb-2 text-xs text-slate-500">設置場所などを任意で入力します。表示名はこのブラウザーに保存され、装置番号も表示されます。</p>
          {nameDeviceIds.length === 0 ? (
            <p className="text-xs text-slate-500">装置番号のあるデータがありません</p>
          ) : (
            <div className="space-y-2">
              {nameDeviceIds.map((id) => (
                <label key={id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono">{id}</span>
                  <input type="text" className="min-w-0 flex-1 rounded border px-2 py-1"
                    aria-label={`${id} の表示名`}
                    placeholder="例：ハウス入口"
                    value={getOwnValue(deviceNames, id) ?? ""}
                    onChange={(e) => setDeviceNames((prev) => ({ ...prev, [id]: e.target.value }))} />
                </label>
              ))}
            </div>
          )}
        </section>
        )}

        {schemaType === "m5stack" && sourceId && (
        <section className="mb-6" hidden={category !== "display"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">センサーの表示</h3>
          <p className="mb-2 text-xs text-slate-500">
            非表示にするとグラフ・記録表・更新状況から除外します。測定データは残り、CSVには含まれます。
          </p>
          {nameDeviceIds.length === 0 ? (
            <p className="text-xs text-slate-500">装置番号のあるデータがありません</p>
          ) : (
            <div className="space-y-2">
              {nameDeviceIds.map((id) => (
                <label key={id} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    aria-label={`${id} を表示`}
                    checked={!getOwnValue(hiddenDevices, id)}
                    onChange={(e) => setHiddenDevices((previous) => ({
                      ...previous, [id]: !e.target.checked,
                    }))}
                  />
                  <span>{deviceDisplayName(id, deviceNames)}</span>
                </label>
              ))}
            </div>
          )}
        </section>
        )}

        {/* Device color settings — M5Stack/Mechatrax only */}
        {schemaType !== "remote-ftp" && (
        <section className="mb-6" hidden={category !== "display"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">デバイス線色</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {deviceIds.map((id, idx) => (
              <div key={id} className="flex items-center gap-2 text-xs">
                <span className="font-mono w-16">{id}</span>
                <input type="color" className="w-8 h-6 border rounded cursor-pointer"
                  aria-label={`${id} の線色`}
                  value={getOwnValue(deviceColors, id) || DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length]}
                  onChange={(e) => setDeviceColors((prev) => ({ ...prev, [id]: e.target.value }))} />
                {getOwnValue(deviceColors, id) && (
                  <button className="text-slate-400 hover:text-red-500"
                    onClick={() => setDeviceColors((prev) => {
                      const next = { ...prev }; delete next[id]; return next;
                    })}>×</button>
                )}
              </div>
            ))}
          </div>
        </section>
        )}

        {/* Metric visibility */}
        <section className="mb-6" hidden={category !== "display"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">表示設定</h3>
          <div className="space-y-2">
            {schemaType === "remote-ftp" && (
              <>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={showAirTemperature}
                    onChange={(e) => setShowAirTemperature(e.target.checked)}
                  />
                  <span>外気温を表示</span>
                </label>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={showPrecipitation}
                    onChange={(e) => setShowPrecipitation(e.target.checked)}
                  />
                  <span>降水量を表示</span>
                </label>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={showSunshine}
                    onChange={(e) => setShowSunshine(e.target.checked)}
                  />
                  <span>日照時間を表示</span>
                </label>
              </>
            )}
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showEventLabels}
                onChange={(e) => setShowEventLabels(e.target.checked)}
              />
              <span>events のラベルを表示</span>
            </label>
          </div>
        </section>

        {/* イベント管理 */}
        <section className="mb-6" hidden={category !== "events"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">イベント管理</h3>
          <p className="text-xs text-slate-500 mb-2">
            グラフ上にイベントラインを追加できます。スプレッドシートの events シートからも自動的に読み込まれます。
          </p>
          {localEvents.length > 0 && (
            <div className="space-y-1 mb-3 max-h-32 overflow-y-auto">
              {localEvents.map((ev, i) => (
                <div key={i} className="flex items-center gap-2 text-xs border rounded px-2 py-1">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: ev.color || "#ef4444" }} />
                  <span className="font-mono shrink-0">{ev.date}</span>
                  <span className="flex-1 truncate">{ev.label}</span>
                  <button className="text-slate-400 hover:text-red-500"
                    aria-label={`${ev.label} のイベントを削除`}
                    onClick={() => setLocalEvents((prev) => prev.filter((_, j) => j !== i))}>×</button>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2 items-end">
            <div>
              <label className="text-xs text-slate-500 block">日付</label>
              <input type="datetime-local" className="border rounded px-1 py-0.5 text-xs"
                aria-label="イベントの日付"
                value={newEventDate} onChange={(e) => setNewEventDate(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-slate-500 block">ラベル</label>
              <input type="text" className="border rounded px-1 py-0.5 text-xs w-32"
                aria-label="イベントのラベル"
                value={newEventLabel} onChange={(e) => setNewEventLabel(e.target.value)}
                placeholder="例: 灌水" />
            </div>
            <div>
              <label className="text-xs text-slate-500 block">色</label>
              <input type="color" className="w-8 h-6 border rounded cursor-pointer"
                aria-label="イベントの色"
                value={newEventColor} onChange={(e) => setNewEventColor(e.target.value)} />
            </div>
            <button
              disabled={!newEventDate || !newEventLabel}
              onClick={() => {
                setLocalEvents((prev) => [...prev, {
                  date: newEventDate.replace("T", " "),
                  label: newEventLabel,
                  color: newEventColor,
                }]);
                setNewEventDate(""); setNewEventLabel("");
              }}
              className="px-2 py-0.5 text-xs rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              追加
            </button>
          </div>
        </section>

        {/* 背景色設定 */}
        <section className="mb-6" hidden={category !== "display"}>
          <h3 className="font-semibold text-sm mb-2 text-slate-700">背景色</h3>
          <div className="flex flex-wrap gap-4">
            <div className="flex items-center gap-2 text-sm">
              <span>全体の背景色</span>
              <input type="color" className="w-8 h-6 border rounded cursor-pointer"
                aria-label="全体の背景色"
                value={bgColor || "#f8fafc"}
                onChange={(e) => setBgColor(e.target.value)} />
              {bgColor && (
                <button className="text-xs text-slate-400 hover:text-red-500"
                  onClick={() => setBgColor("")}>リセット</button>
              )}
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span>グラフの背景色</span>
              <input type="color" className="w-8 h-6 border rounded cursor-pointer"
                aria-label="グラフの背景色"
                value={chartBgColor || "#ffffff"}
                onChange={(e) => setChartBgColor(e.target.value)} />
              {chartBgColor && (
                <button className="text-xs text-slate-400 hover:text-red-500"
                  onClick={() => setChartBgColor("")}>リセット</button>
              )}
            </div>
          </div>
        </section>

        {/* Layout Presets */}
        <section className="mb-6" hidden={category !== "layout"}>
          <h3 className="font-semibold text-sm mb-2">レイアウトプリセット</h3>
          <p className="mb-2 text-xs text-slate-500">
            保存・読み込み・削除はすぐに反映されます。プリセットには「保存」前の変更は含まれません。
          </p>
          <div className="flex gap-2 mb-3">
            <input
              type="text"
              placeholder="プリセット名を入力"
              aria-label="プリセット名"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              className="flex-1 border rounded px-2 py-1 text-sm"
              maxLength={40}
            />
            <button
              onClick={() => { if (presetName.trim()) { onSavePreset(presetName.trim()); setPresetName(""); } }}
              disabled={!presetName.trim()}
              className="px-3 py-1 text-sm rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              現在の状態を保存
            </button>
          </div>
          {(settings.savedPresets ?? []).length === 0 ? (
            <p className="text-xs text-slate-400">保存されたプリセットはありません</p>
          ) : (
            <ul className="space-y-1 max-h-40 overflow-y-auto">
              {(settings.savedPresets ?? []).map((p) => (
                <li key={p.id} className="flex items-center justify-between border rounded px-2 py-1 text-sm">
                  <div className="min-w-0 flex-1">
                    <span className="font-medium truncate block">{p.name}</span>
                    <span className="text-xs text-slate-400">
                      {new Date(p.createdAt).toLocaleDateString("ja-JP")}
                      {p.sourceId && ` · ${p.sourceId}`}
                    </span>
                  </div>
                  <div className="flex gap-1 ml-2 shrink-0">
                    <button
                      onClick={() => onLoadPreset(p)}
                      className="px-2 py-0.5 text-xs rounded bg-indigo-600 text-white hover:bg-indigo-700"
                    >
                      読み込み
                    </button>
                    <button
                      onClick={() => onDeletePreset(p.id)}
                      className="px-2 py-0.5 text-xs rounded border border-rose-300 text-rose-600 hover:bg-rose-50"
                    >
                      削除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        </div>
        {/* Actions */}
        <div className="shrink-0 flex flex-col gap-2 border-t bg-white px-4 py-3 sm:flex-row sm:justify-between sm:px-6">
          <button onClick={onResetLayout} hidden={category !== "layout"}
            className="px-3 py-1 text-sm rounded border border-slate-300 hover:bg-slate-100">
            レイアウトをリセット
          </button>
          <div className="flex gap-2 justify-end">
            <button onClick={onClose}
              className="px-4 py-1 text-sm rounded border border-slate-300 hover:bg-slate-100">
              キャンセル
            </button>
            <button
              onClick={() => onSave({
                panelSettings, deviceColors, showAirTemperature, showPrecipitation, showSunshine, showEventLabels,
                bgColor: bgColor || undefined, chartBgColor: chartBgColor || undefined, localEvents,
                ...(schemaType === "m5stack" && sourceId ? {
                  deviceNamesBySource: {
                    ...settings.deviceNamesBySource,
                    [sourceId]: Object.fromEntries(Object.entries(deviceNames)
                      .map(([id, name]) => [id, name.trim()])
                      .filter(([, name]) => name)),
                  },
                  hiddenDevicesBySource: {
                    ...settings.hiddenDevicesBySource,
                    [sourceId]: Object.fromEntries(Object.entries(hiddenDevices).filter(([, hidden]) => hidden)),
                  },
                } : {}),
              })}
              className="px-4 py-1 text-sm rounded bg-indigo-600 text-white hover:bg-indigo-700">
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
