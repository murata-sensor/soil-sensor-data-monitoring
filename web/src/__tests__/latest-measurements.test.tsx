import { afterEach, expect, it } from "vitest";
import { cleanup, render, within } from "@testing-library/react";
import { LatestMeasurements } from "../components/LatestMeasurements";

afterEach(cleanup);

it("shows the latest valid measurement time per device, independently of row order", () => {
  const view = render(<LatestMeasurements rows={[
    { deviceId: "a", ts: "2026-01-02T03:00:00Z", vwc_pct: 0 },
    { deviceId: "a", ts: "2026-01-01T03:00:00Z", vwc_pct: 30 },
    { deviceId: "a", ts: "2026-01-04T03:00:00Z", rssi_dbm: -70 },
    { deviceId: "b", ts: "invalid", battery_v: 3.2 },
    { deviceId: "c", ts: "2026-01-03T03:00:00Z", vwc_pct: NaN },
    { ts: "2026-01-03T03:00:00Z", temperature_c: 20 },
  ]} />);
  const items = view.getAllByRole("listitem");
  const a = items.find((item) => item.textContent?.startsWith("a："))!;
  expect(within(a).getByText(/2026/).closest("time")).toHaveAttribute("datetime", "2026-01-02T03:00:00.000Z");
  expect(items.find((item) => item.textContent?.startsWith("b："))).toHaveTextContent("b：日時不明");
  expect(view.getByText(/装置番号なし/)).toBeInTheDocument();
  expect(items.some((item) => item.textContent?.startsWith("c："))).toBe(false);
  expect(view.getByText(/表示期間には連動せず/)).toBeInTheDocument();
});

it("explains when there are no measurement rows", () => {
  const view = render(<LatestMeasurements rows={[]} />);
  expect(view.getByText("測定日時を確認できません")).toBeInTheDocument();
});
