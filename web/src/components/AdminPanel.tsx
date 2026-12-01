import { useEffect, useRef, useState } from "react";
import { useApp } from "../store";
import { adminGetSheet, adminPutRows, adminSaveTheme } from "../api/admin";
import { isThemeConfig } from "../configValidation";
import { signOut } from "../auth/google";

const SHEETS = ["sources", "users", "acl"] as const;
type Sheet = typeof SHEETS[number];
type AdminNotice = { type: "success" | "error"; message: string };

export default function AdminPanel() {
  const { user, theme, setTheme, setUser } = useApp();
  const accountEmail = user?.email.trim().toLowerCase();
  const [sheet, setSheet] = useState<Sheet>("sources");
  const [rows, setRows] = useState<string[][]>([]);
  const [notice, setNotice] = useState<AdminNotice | null>(null);
  const [themeJson, setThemeJson] = useState<string>(JSON.stringify(theme, null, 2));
  const [revision, setRevision] = useState<string | null>(null);
  const [themeRevision, setThemeRevision] = useState<string | null>(null);
  const [savingTarget, setSavingTarget] = useState<"sheet" | "theme" | null>(null);
  const saving = savingTarget !== null;
  const [reloadKey, setReloadKey] = useState(0);
  const screenActive = useRef(false);

  useEffect(() => {
    screenActive.current = true;
    return () => { screenActive.current = false; };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setRevision(null);
    setRows([]);
    setNotice(null);
    (async () => {
      try {
        const snapshot = await adminGetSheet(user.idToken, sheet);
        if (active) { setRows(snapshot.values); setRevision(snapshot.revision); }
      } catch (e) { if (active) setNotice({ type: "error", message: String(e) }); }
    })();
    return () => { active = false; };
  }, [sheet, accountEmail, reloadKey]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setThemeRevision(null);
    void adminGetSheet(user.idToken, "theme").then((snapshot) => {
      if (!active) return;
      const jsonColumn = snapshot.values[0]?.indexOf("json") ?? -1;
      const json = snapshot.values[1]?.[jsonColumn];
      if (json) setThemeJson(json);
      setThemeRevision(snapshot.revision);
    }).catch((error) => { if (active) setNotice({ type: "error", message: String(error) }); });
    return () => { active = false; };
  }, [accountEmail, reloadKey]);

  if (!user) return <div className="p-8">サインインが必要です。</div>;

  const isCurrentAccount = () => screenActive.current
    && useApp.getState().user?.email.trim().toLowerCase() === user.email.trim().toLowerCase();

  const updateCell = (r: number, c: number, v: string) => {
    const next = rows.map((row) => row.slice());
    while (next.length <= r) next.push([]);
    while (next[r].length <= c) next[r].push("");
    next[r][c] = v;
    setRows(next);
  };
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0);

  const save = async () => {
    if (!revision || saving) return;
    setSavingTarget("sheet");
    try {
      const result = await adminPutRows(user.idToken, sheet, rows, revision);
      if (!isCurrentAccount()) return;
      setRevision(result.revision);
      setNotice({ type: "success", message: `保存しました (${result.written} 行)` });
    } catch (e) { if (isCurrentAccount()) setNotice({ type: "error", message: String(e) }); }
    finally { if (isCurrentAccount()) setSavingTarget(null); }
  };

  const saveTheme = async () => {
    if (!themeRevision || saving) return;
    setSavingTarget("theme");
    try {
      const parsed: unknown = JSON.parse(themeJson);
      if (!isThemeConfig(parsed)) throw new Error("テーマの形式が不正です。設定は保存されていません。");
      const savedRevision = await adminSaveTheme(user.idToken, parsed, themeRevision);
      if (!isCurrentAccount()) return;
      setThemeRevision(savedRevision);
      setTheme(parsed);
      setNotice({ type: "success", message: "テーマを保存しました" });
    } catch (e) { if (isCurrentAccount()) setNotice({ type: "error", message: `テーマを保存できませんでした: ${e}` }); }
    finally { if (isCurrentAccount()) setSavingTarget(null); }
  };

  return (
    <div className="min-h-screen p-3 sm:p-6 bg-slate-50">
      <header className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="text-lg font-semibold">管理画面 (Registry)</h1>
        <div className="flex flex-wrap items-center gap-3">
          <a href="./" className="text-sky-700 underline">← ダッシュボード</a>
          <button
            onClick={() => {
              signOut();
              setUser(null);
            }}
            className="px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          >
            ログアウト
          </button>
        </div>
      </header>

      <nav aria-label="Registryシート" className="mb-4 flex flex-wrap gap-2">
        {SHEETS.map((s) => (
          <button key={s} onClick={() => setSheet(s)} disabled={saving}
            aria-pressed={sheet === s}
            className={`px-3 py-1 rounded ${sheet === s ? "bg-sky-600 text-white" : "bg-white border"}`}>
            {s}
          </button>
        ))}
      </nav>

      {notice && (
        <div
          role={notice.type === "error" ? "alert" : "status"}
          aria-live={notice.type === "error" ? "assertive" : "polite"}
          className={`mb-3 rounded p-3 text-sm ${
            notice.type === "error" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"
          }`}
        >
          {notice.message}
        </div>
      )}

      {revision === null && notice?.type !== "error" && (
        <p role="status" className="mb-3 text-sm text-slate-600">Registryを読み込み中…</p>
      )}

      <div className="max-h-[60vh] overflow-auto bg-white rounded shadow mb-4">
        <table aria-label={`${sheet} の設定`} className="text-sm min-w-max w-full">
          {rows[0] && (
            <thead className="sticky top-0 z-10 bg-slate-100">
              <tr>
                {rows[0].map((cell, ci) => (
                  <th key={ci} scope="col" className="border p-1 text-left">
                    <input
                      aria-label={`列名 ${cell || ci + 1}`}
                      value={cell}
                      disabled={saving}
                      onChange={(e) => updateCell(0, ci, e.target.value)}
                      className="w-32 px-1 py-0.5 outline-none"
                    />
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.slice(1).map((row, ri) => (
              <tr key={ri + 1}>
                {Array.from({ length: Math.max(columnCount, row.length) }, (_, ci) => (
                  <td key={ci} className="border p-1">
                    <input
                      aria-label={`${rows[0]?.[ci] || `列${ci + 1}`} 行${ri + 2}`}
                      value={row[ci] ?? ""}
                      disabled={saving}
                      onChange={(e) => updateCell(ri + 1, ci, e.target.value)}
                      className="w-32 px-1 py-0.5 outline-none"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap gap-2 mb-8">
        <button onClick={save} disabled={!revision || saving} className="px-4 py-2 bg-sky-600 text-white rounded disabled:opacity-50">{savingTarget === "sheet" ? "保存中…" : `${sheet} を保存`}</button>
        <button onClick={() => setRows([...rows, Array.from({ length: Math.max(columnCount, 1) }, () => "")])}
          disabled={!revision || saving} className="px-4 py-2 bg-slate-200 rounded disabled:opacity-50">行追加</button>
        <button disabled={saving} onClick={() => {
          if (window.confirm("編集中の内容を破棄して、最新の設定を読み込みますか？")) {
            setNotice(null);
            setReloadKey((key) => key + 1);
          }
        }} className="px-4 py-2 bg-slate-200 rounded disabled:opacity-50">再読み込み</button>
      </div>

      <section>
        <h2 className="text-md font-semibold mb-2">テーマ (JSON)</h2>
        <label htmlFor="admin-theme-json" className="sr-only">テーマ設定 JSON</label>
        <textarea id="admin-theme-json" value={themeJson} disabled={!themeRevision || saving} onChange={(e) => setThemeJson(e.target.value)}
          className="w-full h-64 font-mono text-xs p-2 border rounded" />
        <div className="mt-2">
          <button onClick={saveTheme} disabled={!themeRevision || saving} className="px-4 py-2 bg-emerald-600 text-white rounded disabled:opacity-50">{savingTarget === "theme" ? "保存中…" : "テーマを保存"}</button>
        </div>
      </section>
    </div>
  );
}
