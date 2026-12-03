import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { format } from "date-fns";
import { ChartValueReadout } from "../components/ChartValueReadout";

afterEach(cleanup);

it("shows large series values against one selected time and closes on request", () => {
  const onClose = vi.fn();
  const view = render(<ChartValueReadout
    datasets={[
      { label: "Sensor A", borderColor: "#123456", data: [{ x: 1_000, y: 22.5 }] },
      { label: "Sensor B", borderColor: "#abcdef", data: [{ x: 1_500, y: 18 }] },
    ]}
    timestamp={1_000}
    onClose={onClose}
  />);

  expect(view.getByRole("region", { name: "グラフの選択時刻の測定値" }))
    .toHaveTextContent(format(new Date(1_000), "yyyy/MM/dd HH:mm:ss"));
  expect(view.getByText("22.5")).toBeInTheDocument();
  expect(view.getByText("18")).toBeInTheDocument();
  expect(view.getByText(`測定 ${format(new Date(1_500), "MM/dd HH:mm:ss")}`)).toBeInTheDocument();
  fireEvent.click(view.getByRole("button", { name: "閉じる" }));
  expect(onClose).toHaveBeenCalledOnce();
});
