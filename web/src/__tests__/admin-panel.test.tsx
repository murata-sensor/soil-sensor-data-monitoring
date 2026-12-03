import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AdminPanel from "../components/AdminPanel";
import * as adminApi from "../api/admin";
import { useApp } from "../store";
import { DEFAULT_THEME } from "../types";

afterEach(() => {
  cleanup();
  useApp.getState().setUser(null);
  useApp.getState().setTheme(DEFAULT_THEME);
  vi.restoreAllMocks();
});

describe("admin Registry table", () => {
  it("adds an editable row with accessible field names and saves it", async () => {
    vi.spyOn(adminApi, "adminGetSheet").mockImplementation(async (_token, sheet) => ({
      values: sheet === "theme"
        ? [["themeId", "json"], ["default", JSON.stringify(DEFAULT_THEME)]]
        : [["sourceId", "displayName"], ["synthetic-source", "Synthetic source"]],
      revision: `${sheet}-revision`,
    }));
    const saveRows = vi.spyOn(adminApi, "adminPutRows").mockResolvedValue({
      written: 3,
      revision: "saved-revision",
    });
    useApp.getState().setUser({ email: "admin@example.test", idToken: "synthetic-token" });

    render(<AdminPanel />);

    expect(await screen.findByRole("textbox", { name: "sourceId 行2" }))
      .toHaveValue("synthetic-source");
    fireEvent.click(screen.getByRole("button", { name: "行追加" }));
    expect(screen.getByRole("textbox", { name: "sourceId 行3" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "displayName 行3" })).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "sources を保存" }));
    await waitFor(() => expect(saveRows).toHaveBeenCalledWith(
      "synthetic-token",
      "sources",
      [["sourceId", "displayName"], ["synthetic-source", "Synthetic source"], ["", ""]],
      "sources-revision",
    ));
    expect(await screen.findByRole("status")).toHaveTextContent("保存しました (3 行)");
  });

});
