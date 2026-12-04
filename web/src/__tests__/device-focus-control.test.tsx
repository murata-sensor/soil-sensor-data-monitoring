import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChartSelectionProvider } from "../components/ChartSelectionContext";
import { DeviceFocusControl } from "../components/DeviceFocusControl";

afterEach(cleanup);

it("offers a temporary all-or-one device focus control", () => {
  render(
    <ChartSelectionProvider rows={[{ deviceId: "device-a" }, { deviceId: "device-b" }]}>
      <DeviceFocusControl deviceIds={["device-a", "device-b"]} />
    </ChartSelectionProvider>,
  );
  const control = screen.getByRole("combobox", { name: "強調する機器" });

  fireEvent.change(control, { target: { value: "device-b" } });
  expect(control).toHaveValue("device-b");

  fireEvent.change(control, { target: { value: "" } });
  expect(control).toHaveValue("");
});
