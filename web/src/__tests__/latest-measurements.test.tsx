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
  const timestamp = new Date(Date.now() - 3 * 86400000).toISOString();
  const view = render(<LatestMeasurements rows={[
    { deviceId: "a", ts: timestamp, vwc_pct: 12 },
  ]} />);
  const summary = view.getByText(/1台・最新/);
  const disclosure = summary.closest("details")!;
  expect(disclosure).not.toHaveAttribute("open");
  fireEvent.click(summary);
  expect(disclosure).toHaveAttribute("open");
});

it("formats elapsed time for past and future timestamps", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  expect(formatElapsed(now - 210 * 86400000, now)).toBe("210日前");
  expect(formatElapsed(now + 1000, now)).toBe("未来日時");
});

it("calls out records older than seven days without claiming a connection failure", () => {
  const now = Date.now();
  const view = render(<LatestMeasurements rows={[
    { deviceId: "old-device", ts: new Date(now - 8 * 86400000).toISOString(), vwc_pct: 12 },
  ]} />);

  expect(view.getByRole("status")).toHaveTextContent("1台の最終測定から7日以上経過しています");
  expect(view.getByRole("status")).toHaveTextContent("該当機器の最終記録は8日前");
  expect(view.getByRole("status")).toHaveTextContent("測定間隔はデータソースによって異なります");
  const detailsSummary = view.getByText("機器ごとの記録を見る");
  const details = detailsSummary.closest("details")!;
  const summary = detailsSummary.closest("summary")!;
  expect(details).not.toHaveAttribute("open");
  expect(summary).toHaveClass("min-h-11");
  fireEvent.click(detailsSummary);
  expect(details).toHaveAttribute("open");
  expect(summary).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(detailsSummary);
  expect(details).not.toHaveAttribute("open");
  expect(summary).toHaveAttribute("aria-expanded", "false");
  const notices = view.getAllByText("7日以上記録なし");
  expect(notices).toHaveLength(2);
  expect(notices.every((notice) => notice.closest("li")?.textContent?.includes("old-device"))).toBe(true);
});

it("temporarily dismisses the stale notice and restores it after records recover", () => {
  const now = Date.now();
  const staleRows = [
    { deviceId: "old-device", ts: new Date(now - 8 * 86400000).toISOString(), vwc_pct: 12 },
  ];
  const recentRows = [
    { deviceId: "old-device", ts: new Date(now - 6 * 86400000).toISOString(), vwc_pct: 20 },
  ];
  const view = render(<LatestMeasurements rows={staleRows} />);

  fireEvent.click(view.getByRole("button", { name: "通知を一時的に閉じる" }));
  expect(view.queryByRole("status")).not.toBeInTheDocument();
  expect(view.getByText(/1台・最新/)).toBeInTheDocument();

  view.rerender(<LatestMeasurements rows={recentRows} />);
  view.rerender(<LatestMeasurements rows={staleRows} />);
  expect(view.getByRole("status")).toHaveTextContent("1台の最終測定から7日以上経過しています");
});

it("marks only the devices whose latest record is older than seven days", () => {
  const now = Date.now();
  const view = render(<LatestMeasurements rows={[
    { deviceId: "old-device", ts: new Date(now - 8 * 86400000).toISOString(), vwc_pct: 12 },
    { deviceId: "recent-device", ts: new Date(now - 86400000).toISOString(), vwc_pct: 20 },
  ]} />);

  expect(view.getByRole("status")).toHaveTextContent("1台の最終測定から7日以上経過しています");
  const notices = view.getAllByText("7日以上記録なし");
  expect(notices).toHaveLength(2);
  expect(notices.every((notice) => notice.closest("li")?.textContent?.includes("old-device"))).toBe(true);
  expect(view.getAllByText("recent-device").every((name) =>
    !name.closest("li")?.textContent?.includes("7日以上記録なし"))).toBe(true);
});

it("lists the oldest device first and reports the age range of stale devices", () => {
  const now = Date.now();
  const view = render(<LatestMeasurements rows={[
    { deviceId: "recent-device", ts: new Date(now - 86400000).toISOString(), vwc_pct: 20 },
    { deviceId: "stale-device", ts: new Date(now - 14 * 86400000).toISOString(), vwc_pct: 12 },
    { deviceId: "also-stale", ts: new Date(now - 8 * 86400000).toISOString(), vwc_pct: 15 },
  ]} />);

  expect(view.getByRole("status")).toHaveTextContent("該当機器の最終記録は14日前〜8日前");
  const list = view.container.querySelector<HTMLElement>('[data-testid="latest-device-list"]')!;
  expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("stale-device");
});

it("does not show a stale notice when the newest record is within seven days", () => {
  const view = render(<LatestMeasurements rows={[
    { deviceId: "recent-device", ts: new Date(Date.now() - 6 * 86400000).toISOString(), vwc_pct: 20 },
  ]} />);

  expect(view.queryByRole("status")).not.toBeInTheDocument();
  expect(view.queryByRole("button", { name: "機器ごとの記録を見る" })).not.toBeInTheDocument();
  expect(view.queryByText("7日以上記録なし")).not.toBeInTheDocument();
});
