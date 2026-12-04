import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { format } from "date-fns";
import { ChartValueReadout } from "../components/ChartValueReadout";

afterEach(cleanup);

it("shows compact series values and the nearest measurement times against one selected time", () => {
  const onClose = vi.fn();
  const view = render(<ChartValueReadout
    datasets={[
      { label: "Sensor A", borderColor: "#123456", data: [{ x: 1_000, y: 22.5 }] },
      { label: "Sensor B", borderColor: "#abcdef", data: [{ x: 1_500, y: 18 }] },
    ]}
    timestamp={1_000}
    onClose={onClose}
    chartTitle="VWC"
    isActive
  />);

  expect(view.getByRole("region", { name: "VWCの選択時刻の測定値" }))
    .toHaveTextContent(format(new Date(1_000), "MM/dd HH:mm"));
  expect(view.getByRole("region", { name: "VWCの選択時刻の測定値" })).toHaveClass("absolute");
  expect(view.getByText("22.5")).toBeInTheDocument();
  expect(view.getByText("18")).toBeInTheDocument();
  expect(view.getByText(`測定 ${format(new Date(1_500), "HH:mm")}`)).toBeInTheDocument();
  fireEvent.click(view.getByRole("button", { name: "解除" }));
  expect(onClose).toHaveBeenCalledOnce();
});

it("shows synchronized values in unselected charts without duplicating live controls", () => {
  const view = render(<ChartValueReadout
    datasets={[
      { label: "Sensor A", borderColor: "#123456", data: [{ x: 1_000, y: 22.5 }] },
    ]}
    timestamp={1_000}
    onClose={vi.fn()}
    chartTitle="Bulk EC"
    isActive={false}
  />);

  expect(view.getByRole("region", { name: "Bulk ECの選択時刻の測定値" })).toHaveTextContent("22.5");
  expect(view.getByRole("region", { name: "Bulk ECの選択時刻の測定値" }))
    .not.toHaveTextContent(/選択 [0-9]{2}\/[0-9]{2}/);
  expect(view.queryByRole("button", { name: "解除" })).not.toBeInTheDocument();
});
