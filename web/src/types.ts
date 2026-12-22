export type Role = "admin" | "viewer";

export interface UserRow {
  email: string;
  role: Role;
  enabled: boolean;
}

export interface AclRow {
  email: string;
  sourceId: string;            // "*" allows all sources
  permission: "read";
}

export type AccessMode = "direct" | "proxy";

export type CropSeasonMode = "off" | "auto" | "manual";

export interface CropSeasonDefinition {
  name: string;
  start: string;
  end: string;
}

export interface CropSeasonSettings {
  mode: CropSeasonMode;
  gapDays: number;
  seasons: CropSeasonDefinition[];
}

export interface SourceRow {
  sourceId: string;
  displayName: string;
  spreadsheetId: string;
  sheetName: string;
  headerRow: number;
  siteId: string;
  tz: string;
  accessMode: AccessMode;
  enabled: boolean;
  notes?: string;
}

export interface EventRow {
  date: string;
  label: string;
  color?: string;
  /** If set, show only on panels for this specific deviceId. Omit for global (all devices). */
  deviceId?: string;
  /** When false, the event is hidden. Defaults to true if omitted. */
  enabled?: boolean;
}

export type Metric =
  | "vwc_pct"
  | "vwc_coco_pct"
  | "vwc_rock_pct"
  | "ec_bulk_dsm"
  | "ec_pore_dsm"
  | "ec_pore_coco_dsm"
  | "temperature_c"
  | "battery_v"
  | "battery_pct"
  | "rssi_dbm"
  | "error_flag"
  | "air_temp_c"
  | "precip_1h_mm"
  | "sunshine_1h_h";

export type SubstrateType = "soil" | "rockwool" | "cocopeat" | "all";

export const SUBSTRATE_OPTIONS: { value: SubstrateType; label: string }[] = [
  { value: "soil", label: "一般土壌" },
  { value: "rockwool", label: "ロックウール" },
  { value: "cocopeat", label: "ココピート" },
  { value: "all", label: "全て表示" },
];

export interface ThemePanel {
  id: string;
  title: string;
  metric: Metric;
  /** When set, plot multiple metrics on the same chart (overrides single `metric` for dataset building). */
  metrics?: Metric[];
  x: number; y: number; w: number; h: number;
  yMin?: number; yMax?: number;
  showPoints?: boolean;
}

export interface Theme {
  themeId: string;
  bg: string;
  surface: string;
  text: string;
  accent: string;
  chartColors: string[];
  panels: ThemePanel[];
}

export const DEFAULT_THEME: Theme = {
  themeId: "default",
  bg: "#f8fafc",
  surface: "#ffffff",
  text: "#0f172a",
  accent: "#0ea5e9",
  chartColors: ["#0ea5e9", "#22c55e", "#eab308", "#ef4444", "#a855f7", "#14b8a6"],
  panels: [
    { id: "vwc",   title: "VWC (体積含水率 %)", metric: "vwc_pct",       x: 0, y: 0,  w: 12, h: 4 },
    { id: "bec",   title: "Bulk EC",            metric: "ec_bulk_dsm",   x: 0, y: 4,  w: 12, h: 4 },
    { id: "temp",  title: "土壌温度",           metric: "temperature_c", x: 0, y: 8,  w: 6,  h: 3 },
    { id: "bat",   title: "バッテリー電圧",     metric: "battery_v",     x: 6, y: 8,  w: 6,  h: 3 },
  ],
};

function getSubstratePanels(substrate: SubstrateType): ThemePanel[] {
  switch (substrate) {
    case "soil":
      return [
        { id: "vwc",  title: "VWC (体積含水率 %)", metric: "vwc_pct",       x: 0, y: 0, w: 12, h: 4 },
        { id: "bec",  title: "Bulk EC (dS/m)",     metric: "ec_bulk_dsm",   x: 0, y: 4, w: 12, h: 4 },
        { id: "pec",  title: "Pore EC (dS/m)",     metric: "ec_pore_dsm",   x: 0, y: 8, w: 12, h: 4 },
        { id: "temp", title: "土壌温度 (℃)",       metric: "temperature_c", x: 0, y: 12, w: 12, h: 4 },
      ];
    case "rockwool":
      return [
        { id: "vwc_rock", title: "VWC ロックウール (%)", metric: "vwc_rock_pct",   x: 0, y: 0, w: 12, h: 4 },
        { id: "bec",      title: "Bulk EC (dS/m)",       metric: "ec_bulk_dsm",    x: 0, y: 4, w: 12, h: 4 },
        { id: "temp",     title: "土壌温度 (℃)",         metric: "temperature_c",  x: 0, y: 8, w: 12, h: 4 },
      ];
    case "cocopeat":
      return [
        { id: "vwc_coco", title: "VWC ココピート (%)",    metric: "vwc_coco_pct",      x: 0, y: 0, w: 12, h: 4 },
        { id: "pec_coco", title: "Pore EC ココピート (dS/m)", metric: "ec_pore_coco_dsm", x: 0, y: 4, w: 12, h: 4 },
        { id: "temp",     title: "土壌温度 (℃)",          metric: "temperature_c",     x: 0, y: 8, w: 12, h: 4 },
      ];
    case "all":
      return [
        { id: "vwc_all", title: "VWC 全種 (%)", metric: "vwc_pct", metrics: ["vwc_pct", "vwc_rock_pct", "vwc_coco_pct"], x: 0, y: 0, w: 12, h: 4 },
        { id: "ec_all",  title: "EC 全種 (dS/m)", metric: "ec_bulk_dsm", metrics: ["ec_bulk_dsm", "ec_pore_dsm", "ec_pore_coco_dsm"], x: 0, y: 4, w: 12, h: 4 },
        { id: "temp",    title: "土壌温度 (℃)", metric: "temperature_c", x: 0, y: 8, w: 12, h: 4 },
      ];
  }
}

const OPTIONAL_PANELS: Pick<ThemePanel, "id" | "title" | "metric">[] = [
  { id: "pec", title: "Pore EC (dS/m)", metric: "ec_pore_dsm" },
  { id: "batp", title: "バッテリー残量 (%)", metric: "battery_pct" },
  { id: "bat", title: "バッテリー電圧 (V)", metric: "battery_v" },
  { id: "airt", title: "外気温 (℃)", metric: "air_temp_c" },
  { id: "prec", title: "1h 降水量 (mm)", metric: "precip_1h_mm" },
  { id: "sun", title: "1h 日照 (h)", metric: "sunshine_1h_h" },
  { id: "rssi", title: "WiFi RSSI (dBm)", metric: "rssi_dbm" },
  { id: "err", title: "Error flag", metric: "error_flag" },
];

export function getMeasurementPanels(
  themePanels: ThemePanel[], available: ReadonlySet<Metric>, substrate?: SubstrateType,
): ThemePanel[] {
  const base = substrate ? getSubstratePanels(substrate) : themePanels;
  const panels = base.flatMap((panel) => {
    const metrics = (panel.metrics ?? [panel.metric]).filter((metric) => available.has(metric));
    if (!metrics.length) return [];
    return panel.metrics ? [{ ...panel, metric: metrics[0], metrics }] : [panel];
  });
  const included = new Set(panels.flatMap((panel) => panel.metrics ?? [panel.metric]));
  const ids = new Set(panels.map((panel) => panel.id));
  const h = substrate ? 4 : 3;
  const others = OPTIONAL_PANELS.filter((panel) =>
    substrate ? panel.metric !== "ec_pore_dsm" : panel.metric !== "battery_v");
  let y = panels.reduce((max, panel) => Math.max(max, panel.y + panel.h), 0);
  for (const panel of others) {
    if (available.has(panel.metric) && !included.has(panel.metric) && !ids.has(panel.id)) {
      panels.push({ ...panel, x: 0, y, w: 12, h });
      y += h;
    }
  }
  return panels;
}
