import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChartSelectionProvider, useChartSelection } from "../components/ChartSelectionContext";

afterEach(cleanup);

function ChartProbe({ id }: { id: string }) {
  const { selection, timeRange, focusedDeviceId, selectTimestamp, clearSelection, setFocusedDeviceId } = useChartSelection();
  return (
    <section>
      <output data-testid={`${id}-selection`}>
        {selection ? `${selection.chartId}:${selection.timestamp}` : "none"}
      </output>
      <output data-testid={`${id}-range`}>
        {timeRange ? `${timeRange.min}:${timeRange.max}` : "none"}
      </output>
      <output data-testid={`${id}-focus`}>{focusedDeviceId ?? "none"}</output>
      <button onClick={() => selectTimestamp(id, 1_000)}>select {id}</button>
      <button onClick={() => clearSelection(id)}>close {id}</button>
      <button onClick={() => setFocusedDeviceId("device-a")}>focus {id}</button>
    </section>
  );
}

it("shares the selected timestamp and common time range across charts", () => {
  render(
    <ChartSelectionProvider rows={[
      { ts: "2026-01-01T00:00:00Z" },
      { ts: "2026-01-02T00:00:00Z" },
    ]}>
      <ChartProbe id="first" />
      <ChartProbe id="second" />
    </ChartSelectionProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "focus first" }));
  fireEvent.click(screen.getByRole("button", { name: "select first" }));

  expect(screen.getByTestId("first-focus")).toHaveTextContent("device-a");
  expect(screen.getByTestId("second-focus")).toHaveTextContent("device-a");
  expect(screen.getByTestId("first-selection")).toHaveTextContent("first:1000");
  expect(screen.getByTestId("second-selection")).toHaveTextContent("first:1000");
  expect(screen.getByTestId("first-range")).toHaveTextContent(
    `${Date.parse("2026-01-01T00:00:00Z")}:${Date.parse("2026-01-02T00:00:00Z")}`,
  );

  fireEvent.click(screen.getByRole("button", { name: "close first" }));
  expect(screen.getByTestId("second-selection")).toHaveTextContent("none");
});

it("clears the selection when the displayed rows change", () => {
  const view = render(
    <ChartSelectionProvider rows={[
      { ts: "2026-01-01T00:00:00Z" },
      { ts: "2026-01-02T00:00:00Z" },
    ]}>
      <ChartProbe id="first" />
      <ChartProbe id="second" />
    </ChartSelectionProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "select first" }));
  fireEvent.click(screen.getByRole("button", { name: "focus first" }));

  view.rerender(
    <ChartSelectionProvider rows={[
      { ts: "2026-02-01T00:00:00Z" },
      { ts: "2026-02-02T00:00:00Z" },
    ]}>
      <ChartProbe id="first" />
      <ChartProbe id="second" />
    </ChartSelectionProvider>,
  );

  expect(screen.getByTestId("first-selection")).toHaveTextContent("none");
  expect(screen.getByTestId("second-focus")).toHaveTextContent("none");
  expect(screen.getByTestId("first-range")).toHaveTextContent(
    `${Date.parse("2026-02-01T00:00:00Z")}:${Date.parse("2026-02-02T00:00:00Z")}`,
  );
});
