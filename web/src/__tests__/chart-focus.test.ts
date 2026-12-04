import { expect, it } from "vitest";
import { applyDeviceFocus } from "../chartFocus";

it("emphasizes matching device datasets while retaining other device lines", () => {
  const datasets = [
    { deviceId: "device-a", label: "A", borderColor: "#0088cc", backgroundColor: "#0088cc20", data: [] },
    { deviceId: "device-b", label: "B", borderColor: "#22aa55", backgroundColor: "#22aa5520", data: [] },
    { label: "shared weather", borderColor: "#555555", backgroundColor: "#55555520", data: [] },
  ];

  const focused = applyDeviceFocus(datasets, "device-a");

  expect(focused[0]).toMatchObject({ borderColor: "#0088cc", borderWidth: 2.5 });
  expect(focused[1]).toMatchObject({
    borderColor: "#94a3b8",
    backgroundColor: "rgba(148, 163, 184, 0.08)",
    borderWidth: 1,
  });
  expect(focused[2]).toEqual(datasets[2]);
  expect(datasets[1].borderColor).toBe("#22aa55");
});

it("leaves all dataset styles unchanged when focus is cleared", () => {
  const datasets = [{ deviceId: "device-a", label: "A", borderColor: "#0088cc", data: [] }];
  expect(applyDeviceFocus(datasets, null)).toBe(datasets);
});
