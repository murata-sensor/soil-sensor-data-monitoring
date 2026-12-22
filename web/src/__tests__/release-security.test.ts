import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { toCsv } from "../csv";
import type { SourceRow } from "../types";

vi.mock("../auth/google", async (importOriginal) => ({
  ...await importOriginal<typeof import("../auth/google")>(),
  getValidIdToken: vi.fn(async (token: string) => token),
}));

const source: SourceRow = {
  sourceId: "synthetic-source", displayName: "synthetic",
  spreadsheetId: "synthetic-book", sheetName: "sensor_raw", headerRow: 1,
  siteId: "synthetic-site", tz: "Asia/Tokyo", accessMode: "direct", enabled: true,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("account display-state isolation", () => {
  it("clears shared theme and selection on sign-out", async () => {
    const { useApp } = await import("../store");
    const { DEFAULT_THEME } = await import("../types");
    useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-token" });
    useApp.getState().setTheme({ ...DEFAULT_THEME, themeId: "synthetic-private-theme" });
    useApp.getState().setSelectedSource("synthetic-private-source");
    useApp.getState().setUser(null);
    expect(useApp.getState().theme).toEqual(DEFAULT_THEME);
    expect(useApp.getState().selectedSourceId).toBeNull();
  });

  it("resets shared display state when changing accounts", async () => {
    const { useApp } = await import("../store");
    const { DEFAULT_THEME } = await import("../types");
    useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-token" });
    useApp.getState().setTheme({ ...DEFAULT_THEME, themeId: "synthetic-private-theme" });
    useApp.getState().setSelectedSource("synthetic-private-source");
    useApp.getState().setUser({ email: "other@example.test", idToken: "synthetic-other-token" });
    expect(useApp.getState().theme).toEqual(DEFAULT_THEME);
    expect(useApp.getState().selectedSourceId).toBeNull();
  });

  it("preserves settings when refreshing the same account", async () => {
    const { useApp } = await import("../store");
    const { DEFAULT_THEME } = await import("../types");
    const theme = { ...DEFAULT_THEME, themeId: "synthetic-private-theme" };
    useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-token" });
    useApp.getState().setTheme(theme);
    useApp.getState().setSelectedSource("synthetic-private-source");
    useApp.getState().setUser({ email: "VIEWER@example.test", idToken: "synthetic-renewed-token" });
    expect(useApp.getState().theme).toEqual(theme);
    expect(useApp.getState().selectedSourceId).toBe("synthetic-private-source");
  });
});

describe("late dashboard requests", () => {
  it.each([null, { email: "other@example.test", idToken: "synthetic-other-token" }])(
    "does not restore old account data after leaving the screen: %j", async (nextUser) => {
      const api = await import("../api/sheets");
      const { useApp } = await import("../store");
      const { DEFAULT_THEME } = await import("../types");
      let completeRegistry: (data: Awaited<ReturnType<typeof api.loadAllRegistry>>) => void = () => {};
      vi.spyOn(api, "loadAllRegistry").mockImplementation(() => new Promise((resolve) => { completeRegistry = resolve; }));
      useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-token" });
      const { default: Dashboard } = await import("../components/Dashboard");
      const view = render(createElement(Dashboard));
      await waitFor(() => expect(api.loadAllRegistry).toHaveBeenCalled());
      view.unmount();
      useApp.getState().setUser(nextUser);
      await act(async () => {
        completeRegistry({
          sources: [source], users: [{ email: "viewer@example.test", role: "viewer", enabled: true }],
          acl: [{ email: "viewer@example.test", sourceId: source.sourceId, permission: "read" }],
          theme: { ...DEFAULT_THEME, themeId: "synthetic-private-theme" }, layouts: [],
        });
      });
      expect(useApp.getState().user).toEqual(nextUser);
      expect(useApp.getState().theme).toEqual(DEFAULT_THEME);
      expect(useApp.getState().selectedSourceId).toBeNull();
    },
  );

  it("does not retry a failed registry request after the screen closes", async () => {
    vi.useFakeTimers();
    const api = await import("../api/sheets");
    const { useApp } = await import("../store");
    vi.spyOn(api, "loadAllRegistry").mockRejectedValue(new Error("synthetic 429"));
    useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-token" });
    const { default: Dashboard } = await import("../components/Dashboard");
    const view = render(createElement(Dashboard));
    await act(async () => {});
    expect(api.loadAllRegistry).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.loadAllRegistry).toHaveBeenCalledTimes(1);
  });
});

describe("late admin saves", () => {
  it("preserves unsaved admin edits when only the same account's credentials change", async () => {
    const api = await import("../api/admin");
    const { useApp } = await import("../store");
    const { DEFAULT_THEME } = await import("../types");
    vi.spyOn(api, "adminGetSheet").mockImplementation(async (_token, sheet) => ({
      values: sheet === "theme" ? [["themeId", "json"], [DEFAULT_THEME.themeId, JSON.stringify(DEFAULT_THEME)]]
        : [["sourceId"], ["synthetic-original-source"]],
      revision: "synthetic-revision",
    }));
    useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-token" });
    const { default: AdminPanel } = await import("../components/AdminPanel");
    const view = render(createElement(AdminPanel));
    await waitFor(() => expect(view.getByDisplayValue("synthetic-original-source")).toBeEnabled());
    const themeInput = view.container.querySelector("textarea")!;
    await waitFor(() => expect(themeInput).toBeEnabled());
    fireEvent.change(view.getByDisplayValue("synthetic-original-source"), { target: { value: "synthetic-unsaved-source" } });
    fireEvent.change(themeInput, { target: { value: "synthetic-unsaved-theme" } });
    await act(async () => {
      useApp.getState().setUser({ email: "VIEWER@example.test", idToken: "synthetic-renewed-token" });
    });
    expect(view.getByDisplayValue("synthetic-unsaved-source")).toBeInTheDocument();
    expect(themeInput).toHaveValue("synthetic-unsaved-theme");
    expect(api.adminGetSheet).toHaveBeenCalledTimes(2);
  });

  it.each(["renewal", "signout"])("handles a pending theme save during %s", async (change) => {
    const api = await import("../api/admin");
    const { useApp } = await import("../store");
    const { DEFAULT_THEME } = await import("../types");
    const savedTheme = { ...DEFAULT_THEME, themeId: "synthetic-updated-theme" };
    vi.spyOn(api, "adminGetSheet").mockImplementation(async (_token, sheet) => ({
      values: sheet === "theme" ? [["themeId", "json"], [savedTheme.themeId, JSON.stringify(savedTheme)]] : [["sourceId"]],
      revision: "synthetic-revision",
    }));
    let completeSave: (revision: string) => void = () => {};
    vi.spyOn(api, "adminSaveTheme").mockImplementation(() => new Promise((resolve) => { completeSave = resolve; }));
    useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-token" });
    const { default: AdminPanel } = await import("../components/AdminPanel");
    const view = render(createElement(AdminPanel));
    const button = view.getByRole("button", { name: "テーマを保存" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    if (change === "signout") {
      view.unmount();
      useApp.getState().setUser(null);
    } else {
      act(() => { useApp.getState().setUser({ email: "viewer@example.test", idToken: "synthetic-renewed-token" }); });
    }
    await act(async () => { completeSave("synthetic-saved-revision"); });
    expect(useApp.getState().theme).toEqual(change === "signout" ? DEFAULT_THEME : savedTheme);
    if (change === "renewal") expect(button).toBeEnabled();
  });
});

describe("protected API routing", () => {
  it("uses renewed credentials for protected requests", async () => {
    vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.invalid/proxy");
    vi.stubEnv("VITE_GAS_ADMIN_URL", "https://example.invalid/admin");
    const { getValidIdToken } = await import("../auth/google");
    vi.mocked(getValidIdToken).mockResolvedValueOnce("renewed-registry")
      .mockResolvedValueOnce("renewed-data").mockResolvedValueOnce("renewed-events")
      .mockResolvedValueOnce("renewed-admin");
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      ok: true, revision: "initial", values: [], sheetName: source.sheetName, sheetNames: [source.sheetName],
    }) });
    vi.stubGlobal("fetch", fetch);
    const api = await import("../api/sheets");
    const { adminGetSheet } = await import("../api/admin");
    await api.loadAllRegistry("expired");
    await api.loadDataSource(source, "expired");
    await api.loadSourceEvents(source, "expired");
    await adminGetSheet("expired", "sources");
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).idToken))
      .toEqual(["renewed-registry", "renewed-data", "renewed-events", "renewed-admin"]);
  });

  it("does not send a request when renewal fails", async () => {
    vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.invalid/proxy");
    const { getValidIdToken } = await import("../auth/google");
    vi.mocked(getValidIdToken).mockRejectedValueOnce(new Error("SIGN_IN_REQUIRED"));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { loadAllRegistry } = await import("../api/sheets");
    await expect(loadAllRegistry("expired")).rejects.toThrow("SIGN_IN_REQUIRED");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requests the filtered registry without first reading raw Sheets", async () => {
    vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.invalid/proxy");
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetch);
    const { loadAllRegistry } = await import("../api/sheets");
    await loadAllRegistry("synthetic-token");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe("https://example.invalid/proxy");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ action: "registry", idToken: "synthetic-token" });
  });

  it("never falls back to direct Sheets after a proxy denial", async () => {
    vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.invalid/proxy");
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: false, error: "forbidden" }) });
    vi.stubGlobal("fetch", fetch);
    const { loadAllRegistry, loadDataSource, loadSourceEvents } = await import("../api/sheets");
    await expect(loadAllRegistry("synthetic-token")).rejects.toThrow("forbidden");
    await expect(loadDataSource(source, "synthetic-token")).rejects.toThrow("forbidden");
    await expect(loadSourceEvents(source, "synthetic-token")).rejects.toThrow("forbidden");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array(3).fill("https://example.invalid/proxy"));
  });

  it("requests measurements and allowed tabs together through the proxy with legacy direct metadata", async () => {
    vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.invalid/proxy");
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      ok: true, sheetName: "sensor_9am", sheetNames: ["sensor_raw", "sensor_9am"],
      values: [["ts", "deviceId", "vwc_pct"], ["2026-01-01T00:00:00Z", "device-1", "30"]],
    }) });
    vi.stubGlobal("fetch", fetch);
    const { loadDataSource } = await import("../api/sheets");
    expect(await loadDataSource(source, "synthetic-token", "sensor_9am")).toMatchObject({
      sheetName: "sensor_9am", sheetNames: ["sensor_raw", "sensor_9am"],
      rows: [{ ts: "2026-01-01T00:00:00Z", deviceId: "device-1", vwc_pct: 30 }],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe("https://example.invalid/proxy");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      action: "measurements", preferredSheetName: "sensor_9am",
    });
  });

  it.each(["", "http://example.invalid/proxy"])("does not send any reads with an invalid proxy URL (%s)", async (url) => {
    vi.stubEnv("VITE_GAS_PROXY_URL", url);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const api = await import("../api/sheets");
    const token = "synthetic-token";
    await expect(api.loadAllRegistry(token)).rejects.toThrow("VITE_GAS_PROXY_URL");
    await expect(api.loadDataSource(source, token)).rejects.toThrow("VITE_GAS_PROXY_URL");
    await expect(api.loadSourceEvents(source, token)).rejects.toThrow("VITE_GAS_PROXY_URL");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("treats a missing optional events tab differently from a proxy error", async () => {
    vi.stubEnv("VITE_GAS_PROXY_URL", "https://example.invalid/proxy");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ ok: false, error: "sheetName not found" }),
    }));
    const { loadSourceEvents } = await import("../api/sheets");
    await expect(loadSourceEvents(source, "synthetic-token")).resolves.toEqual({ events: [], replacements: [] });
  });
});

describe("admin edit conflicts", () => {
  it("sends the loaded revision and returns the new revision", async () => {
    vi.stubEnv("VITE_GAS_ADMIN_URL", "https://example.invalid/admin");
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, values: [["key"]], revision: "initial" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, written: 1, revision: "updated" }) });
    vi.stubGlobal("fetch", fetch);
    const { adminGetSheet, adminPutRows } = await import("../api/admin");
    const snapshot = await adminGetSheet("synthetic-token", "sources");
    expect(await adminPutRows("synthetic-token", "sources", snapshot.values, snapshot.revision))
      .toEqual({ written: 1, revision: "updated" });
    expect(JSON.parse(fetch.mock.calls[1][1].body).expectedRevision).toBe("initial");
  });

  it("reports stale edits without silently retrying the overwrite", async () => {
    vi.stubEnv("VITE_GAS_ADMIN_URL", "https://example.invalid/admin");
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: false, error: "conflict" }) });
    vi.stubGlobal("fetch", fetch);
    const { adminPutRows } = await import("../api/admin");
    await expect(adminPutRows("synthetic-token", "sources", [["key"]], "stale"))
      .rejects.toThrow("保存されていません");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects an outdated admin API that provides no revision", async () => {
    vi.stubEnv("VITE_GAS_ADMIN_URL", "https://example.invalid/admin");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, values: [] }) }));
    const { adminGetSheet } = await import("../api/admin");
    await expect(adminGetSheet("synthetic-token", "sources")).rejects.toThrow("管理APIの更新が必要");
  });
});

describe("admin lockout protection", () => {
  it("explains why duplicate user identities cannot be saved", async () => {
    vi.stubEnv("VITE_GAS_ADMIN_URL", "https://example.test/admin");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: false, error: "invalid_users" }) }));
    const { adminPutRows } = await import("../api/admin");
    await expect(adminPutRows("synthetic-token", "users", [], "initial"))
      .rejects.toThrow("メールアドレスが重複");
  });

  it("explains why removing the last administrator is refused", async () => {
    vi.stubEnv("VITE_GAS_ADMIN_URL", "https://example.invalid/admin");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: false, error: "admin_required" }) }));
    const { adminPutRows } = await import("../api/admin");
    await expect(adminPutRows("synthetic-token", "users", [], "initial"))
      .rejects.toThrow("有効な管理者を少なくとも1人");
  });
});

describe("CSV export", () => {
  it("quotes delimiters, quotes and newlines", () => {
    expect(toCsv([{ label: 'first,"second"\nthird', value: -5 }]))
      .toBe('label,value\r\n"first,""second""\nthird",-5');
  });

  it("neutralizes formula-like strings without changing negative numbers", () => {
    for (const value of ["=1+1", "+1+1", "-1+1", "@SUM(1)", "\t=1+1", "\r\n=1+1"]) {
      expect(toCsv([{ value }])).toContain("'" + value);
    }
    expect(toCsv([{ value: -5 }])).toBe("value\r\n-5");
  });
});
