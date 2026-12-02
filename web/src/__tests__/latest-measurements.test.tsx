import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { formatElapsed, LatestMeasurements } from "../components/LatestMeasurements";

afterEach(cleanup);

it("shows overall and per-metric timestamps for each device", () => {
  const view = render(<LatestMeasurements rows={[
    { deviceId: "a", ts: "2026-01-02T03:00:00Z", vwc_pct: 0 },
    { deviceId: "a", ts: "2026-01-01T03:00:00Z", vwc_pct: 30 },
    { deviceId: "a", ts: "2026-01-04T03:00:00Z", ec_bulk_dsm: 0.4 },
    { deviceId: "b", ts: "invalid", battery_v: 3.2 },
    { deviceId: "c", ts: "2026-01-03T03:00:00Z", vwc_pct: NaN },
    { ts: "2026-01-03T03:00:00Z", temperature_c: 20 },
  ]} />);
  const list = view.container.querySelector<HTMLElement>('[data-testid="latest-device-list"]')!;
  const items = within(list).getAllByRole("listitem");
  const a = items.find((item) => item.textContent?.includes("a"))!;
  expect(within(a).getByText("VWC 土壌").parentElement?.querySelector("time")).toHaveAttribute("datetime", "2026-01-02T03:00:00.000Z");
  expect(within(a).getByText("Bulk EC").parentElement?.querySelector("time")).toHaveAttribute("datetime", "2026-01-04T03:00:00.000Z");
  expect(within(a).getByText("電池電圧").parentElement?.querySelector("time")).toBeNull();
  expect(items.find((item) => item.textContent?.includes("b"))).toHaveTextContent("日時不明");
  expect(items.some((item) => item.textContent?.includes("装置番号なし"))).toBe(true);
  expect(items.some((item) => item.textContent?.includes("c"))).toBe(false);
  expect(view.getAllByText(/更新遅延の判定ではありません/)).toHaveLength(2);
});

it("explains when there are no measurement rows", () => {
  const view = render(<LatestMeasurements rows={[]} />);
  expect(view.getAllByText("測定日時を確認できません")).toHaveLength(2);
});

it("shows only metrics relevant to the selected substrate", () => {
  const view = render(<LatestMeasurements
    rows={[{ deviceId: "a", ts: "2026-01-02T03:00:00Z", vwc_pct: 12, vwc_rock_pct: 20, temperature_c: 22, ec_bulk_dsm: 0.4, battery_v: 3.2 }]}
    metrics={["vwc_rock_pct", "temperature_c", "battery_v"]}
  />);
  const list = view.container.querySelector<HTMLElement>('[data-testid="latest-device-list"]')!;
  const item = within(list).getByRole("listitem");
  expect(within(item).getByText("VWC ロックウール")).toBeInTheDocument();
  expect(within(item).getByText("温度")).toBeInTheDocument();
  expect(within(item).getByText("電池電圧")).toBeInTheDocument();
  expect(within(item).queryByText("VWC 土壌")).not.toBeInTheDocument();
  expect(within(item).queryByText("Bulk EC")).not.toBeInTheDocument();
});

it("keeps the mobile status compact and expandable", () => {
  const view = render(<LatestMeasurements rows={[
    { deviceId: "a", ts: "2026-01-02T03:00:00Z", vwc_pct: 12 },
  ]} />);
  const summary = view.getByText(/1台・最新/);
  const disclosure = summary.closest("details")!;
  expect(disclosure).not.toHaveAttribute("open");
  fireEvent.click(summary);
  expect(disclosure).toHaveAttribute("open");
});

it("formats age without applying a stale-data threshold", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  expect(formatElapsed(now - 210 * 86400000, now)).toBe("210日前");
  expect(formatElapsed(now + 1000, now)).toBe("未来日時");
});
