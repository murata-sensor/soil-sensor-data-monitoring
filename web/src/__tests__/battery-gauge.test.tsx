import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { BatteryGauge } from "../components/BatteryGauge";

afterEach(cleanup);

describe("battery gauge", () => {
  const ranges: [number, number, number, number] = [0, 1, 2, 3];

  it("explains when there is no value instead of showing an empty gauge", () => {
    const view = render(<BatteryGauge title="Battery" value={null} ranges={ranges} />);
    expect(view.getByText("Battery")).toBeInTheDocument();
    expect(view.getByText("データなし")).toBeInTheDocument();
    expect(view.container.querySelector("svg")).not.toBeInTheDocument();
  });

  it("shows zero as a value and draws all zones along the upper semicircle", () => {
    const view = render(<BatteryGauge title="Battery" value={0} ranges={ranges} />);
    expect(view.getByText("0.000")).toBeInTheDocument();
    expect(view.queryByText("データなし")).not.toBeInTheDocument();
    const paths = view.container.querySelectorAll("svg path");
    expect(paths).toHaveLength(3);
    for (const path of paths) {
      expect(path.getAttribute("d")).toMatch(/ A 70 70 0 0 1 /);
    }
    expect(view.container.querySelector("svg line")).toBeInTheDocument();
  });
});
