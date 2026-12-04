import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { MeasurementTable } from "../components/MeasurementTable";

afterEach(cleanup);

it("shows unchanged values and intervals per device without interpreting anomalies", async () => {
  const view = render(<MeasurementTable deviceNames={{ a: "Greenhouse" }} rows={[
    { deviceId: "a", ts: "2026-01-01T04:30:00Z", vwc_pct: 0 },
    { deviceId: "b", ts: "2026-01-01T03:00:00Z", vwc_pct: 42 },
    { deviceId: "a", ts: "2026-01-01T00:00:00Z", vwc_pct: 30 },
    { deviceId: "a", ts: "invalid", vwc_pct: 20 },
    { ts: "2026-01-01T02:00:00Z", vwc_pct: 15 },
    { ts: "2026-01-01T01:00:00Z", vwc_pct: 10 },
  ]} />);
  fireEvent.click(view.getByText("測定値を表で確認"));
  const table = await view.findByRole("table");
  const rows = within(table).getAllByRole("row");
  expect(rows[1]).toHaveTextContent("Greenhouse (a)");
  expect(rows[1].querySelector("time")).toHaveAttribute("datetime", "2026-01-01T04:30:00.000Z");
  fireEvent.click(within(rows[1]).getByText(/2026\/01\/01/));
  expect(rows[1]).toHaveTextContent("2026-01-01T04:30:00Z");
  expect(rows[1]).toHaveTextContent("4時間 30分");
  expect(within(rows[1]).getByText("0")).toBeInTheDocument();
  expect(rows[2]).toHaveTextContent("b");
  expect(rows[2]).not.toHaveTextContent("時間");
  expect(rows[3]).toHaveTextContent("装置番号なし");
  expect(rows[3]).not.toHaveTextContent("時間");
  expect(rows.at(-1)).toHaveTextContent("invalid（日時を解釈できません）");
  expect(view.getByText(/欠測や異常の判定ではありません/)).toBeInTheDocument();

  fireEvent.change(view.getByRole("combobox", { name: "装置：" }), { target: { value: "id:a" } });
  expect(within(table).getAllByRole("row")).toHaveLength(4);
  expect(within(table).queryByText("42")).not.toBeInTheDocument();
});

it("paginates records and retains intervals across page boundaries", async () => {
  const view = render(<MeasurementTable rows={Array.from({ length: 26 }, (_, index) => ({
    deviceId: "a", ts: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(), vwc_pct: index,
  }))} />);
  fireEvent.click(view.getByText("測定値を表で確認"));
  const cards = await view.findByRole("region", { name: "測定記録一覧" });
  expect(cards).toHaveClass("max-h-[50vh]", "overflow-y-auto");
  expect(within(cards).getByText("測定記録 1〜25件 / 26件")).toHaveClass("sticky", "top-0");
  expect(await view.findByText("1 / 2ページ（26件）")).toBeInTheDocument();
  expect(within(view.getByRole("table")).getAllByRole("row")).toHaveLength(26);
  expect(within(view.getByRole("table")).getAllByRole("row").at(-1)).toHaveTextContent("1分");
  fireEvent.click(view.getByRole("button", { name: "次へ" }));
  expect(view.getByText("2 / 2ページ（26件）")).toBeInTheDocument();
  expect(within(cards).getByText("測定記録 26〜26件 / 26件")).toBeInTheDocument();
  expect(view.getByRole("button", { name: "次へ" })).toBeDisabled();
  expect(within(view.getByRole("table")).getAllByRole("row")).toHaveLength(2);
});

it("explains an empty selected period", async () => {
  const view = render(<MeasurementTable rows={[]} />);
  fireEvent.click(view.getByText("測定値を表で確認"));
  expect(await view.findByText("表示期間に記録がありません")).toBeInTheDocument();
});

it("renders compact record cards and reports shared sensor filter changes", async () => {
  const onDeviceFilterChange = vi.fn();
  const rows = [
    { deviceId: "a", ts: "2026-01-01T04:30:00Z", vwc_pct: 12 },
    { deviceId: "b", ts: "2026-01-01T03:00:00Z", vwc_pct: 42, temperature_c: 20 },
  ];
  const view = render(
    <MeasurementTable
      rows={rows}
      deviceNames={{ a: "Greenhouse" }}
      deviceFilter="all"
      availableDeviceIds={["a", "b"]}
      onDeviceFilterChange={onDeviceFilterChange}
    />,
  );
  fireEvent.click(view.getByText("測定値を表で確認"));
  const cards = await view.findByTestId("measurement-cards");
  expect(cards).toHaveTextContent("Greenhouse");
  expect(cards).toHaveTextContent("42");
  expect(view.getByRole("link", { name: "ページ上部へ戻る" })).toHaveClass("min-h-11");
  fireEvent.change(view.getByRole("combobox", { name: "装置：" }), { target: { value: "id:b" } });
  expect(onDeviceFilterChange).toHaveBeenCalledWith("id:b");

  view.rerender(
    <MeasurementTable
      rows={rows}
      deviceNames={{ a: "Greenhouse" }}
      deviceFilter="id:b"
      availableDeviceIds={["a", "b"]}
      onDeviceFilterChange={onDeviceFilterChange}
    />,
  );
  const filteredCards = await view.findByTestId("measurement-cards");
  expect(filteredCards).toHaveTextContent("42");
  expect(within(filteredCards).queryByText("12", { exact: true })).not.toBeInTheDocument();
});

it("keeps a globally selected device available when it has no rows in the selected range", async () => {
  const view = render(<MeasurementTable
    rows={[{ deviceId: "a", ts: "2026-01-01T04:30:00Z", vwc_pct: 12 }]}
    deviceFilter="id:b"
    availableDeviceIds={["a", "b"]}
    onDeviceFilterChange={vi.fn()}
  />);
  fireEvent.click(view.getByText("測定値を表で確認"));
  expect(await view.findByRole("combobox", { name: "装置：" })).toHaveValue("id:b");
  expect(view.getByText("表示期間に記録がありません")).toBeInTheDocument();
});
