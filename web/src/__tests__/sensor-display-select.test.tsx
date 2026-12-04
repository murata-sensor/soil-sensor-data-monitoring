import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { ChartSelectionProvider, useChartSelection } from "../components/ChartSelectionContext";
import { SensorDisplaySelect } from "../components/SensorDisplaySelect";

afterEach(cleanup);

function SensorSelectProbe({ onFilterChange }: { onFilterChange: (value: string) => void }) {
  const { focusedDeviceId, setFocusedDeviceId } = useChartSelection();
  const [filterValue, setFilterValue] = useState("all");
  return (
    <>
      <output data-testid="focus">{focusedDeviceId ?? "none"}</output>
      <SensorDisplaySelect
        deviceIds={["device-a", "device-b"]}
        filterValue={filterValue}
        focusedDeviceId={focusedDeviceId}
        onFilterChange={(value) => {
          setFilterValue(value);
          onFilterChange(value);
        }}
        onFocusChange={setFocusedDeviceId}
      />
    </>
  );
}

it("combines device filtering and cross-chart focus in one selector", () => {
  const onFilterChange = vi.fn();
  render(
    <ChartSelectionProvider rows={[{ deviceId: "device-a" }, { deviceId: "device-b" }]}>
      <SensorSelectProbe onFilterChange={onFilterChange} />
    </ChartSelectionProvider>,
  );
  const control = screen.getByRole("combobox", { name: "センサー：" });
  expect(screen.getByRole("group", { name: "機器を強調（ほかも表示）" })).toBeInTheDocument();

  fireEvent.change(control, { target: { value: "focus:device-b" } });
  expect(screen.getByTestId("focus")).toHaveTextContent("device-b");
  expect(control).toHaveValue("focus:device-b");
  expect(onFilterChange).toHaveBeenLastCalledWith("all");

  fireEvent.change(control, { target: { value: "id:device-a" } });
  expect(screen.getByTestId("focus")).toHaveTextContent("none");
  expect(control).toHaveValue("id:device-a");
  expect(onFilterChange).toHaveBeenLastCalledWith("id:device-a");
});
