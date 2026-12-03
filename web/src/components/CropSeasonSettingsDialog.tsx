import { useState, type FormEvent } from "react";
import type { CropSeasonDefinition, CropSeasonMode, CropSeasonSettings } from "../types";
import { validateCropSeasonSettings } from "../cropSeasonSettings";

interface Props {
  sourceName: string;
  settings: CropSeasonSettings;
  onSave: (settings: CropSeasonSettings) => void;
  onClose: () => void;
}

export function CropSeasonSettingsDialog({ sourceName, settings, onSave, onClose }: Props) {
  const [mode, setMode] = useState<CropSeasonMode>(settings.mode);
  const [gapDays, setGapDays] = useState(String(settings.gapDays));
  const [seasons, setSeasons] = useState<CropSeasonDefinition[]>(settings.seasons.map((season) => ({ ...season })));
  const [error, setError] = useState<string | null>(null);

  const updateSeason = (index: number, patch: Partial<CropSeasonDefinition>) => {
    setSeasons((current) => current.map((season, seasonIndex) =>
      seasonIndex === index ? { ...season, ...patch } : season));
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const candidate: CropSeasonSettings = {
      mode,
      gapDays: Number(gapDays),
      seasons: seasons.map((season) => ({
        name: season.name.trim(),
        start: season.start,
        end: season.end,
      })).sort((a, b) => a.start.localeCompare(b.start)),
    };
    const validationError = validateCropSeasonSettings(candidate);
    if (validationError) {
      setError(validationError);
      return;
    }
    onSave(candidate);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-3">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="crop-season-settings-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-4 shadow-xl sm:p-6"
      >
        <form onSubmit={save}>
          <h2 id="crop-season-settings-title" className="text-lg font-semibold">
            作期設定：{sourceName}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            設定はこのアカウントのこのブラウザーに保存され、他の利用者には共有されません。
          </p>

          <label htmlFor="crop-season-mode" className="mt-4 block text-sm font-medium">
            作期の分け方
          </label>
          <select
            id="crop-season-mode"
            value={mode}
            onChange={(event) => {
              const nextMode = event.target.value;
              if (nextMode !== "off" && nextMode !== "auto" && nextMode !== "manual") return;
              setMode(nextMode);
              if (nextMode === "manual" && seasons.length === 0) {
                setSeasons([{ name: "", start: "", end: "" }]);
              }
              setError(null);
            }}
            className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2"
          >
            <option value="off">作期で絞り込まない</option>
            <option value="auto">記録間隔から推定候補を作る</option>
            <option value="manual">作期の日付を自分で設定する</option>
          </select>

          {mode === "auto" && (
            <div className="mt-4">
              <label htmlFor="crop-season-gap" className="block text-sm font-medium">
                境界候補にする記録間隔（日）
              </label>
              <input
                id="crop-season-gap"
                type="number"
                min="1"
                max="365"
                step="1"
                value={gapDays}
                onChange={(event) => setGapDays(event.target.value)}
                className="mt-1 w-32 rounded border border-slate-300 px-3 py-2"
              />
              <p className="mt-1 text-xs text-amber-800">
                通信停止や故障でも区切られることがあります。推定候補を確認して利用してください。
              </p>
            </div>
          )}

          {mode === "manual" && (
            <fieldset className="mt-4 space-y-3">
              <legend className="text-sm font-medium">作期名と期間（開始日・終了日を含む）</legend>
              {seasons.map((season, index) => (
                <div key={index} className="rounded border border-slate-200 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <label className="min-w-0 flex-1 text-sm">
                      作期名
                      <input
                        aria-label={`作期名 ${index + 1}`}
                        value={season.name}
                        maxLength={40}
                        onChange={(event) => updateSeason(index, { name: event.target.value })}
                        className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5"
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={`作期${index + 1}を削除`}
                      onClick={() => setSeasons((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      className="mt-5 rounded border border-slate-300 px-2 py-1 text-sm text-slate-700"
                    >
                      削除
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="text-sm">
                      開始日
                      <input
                        aria-label={`作期${index + 1}の開始日`}
                        type="date"
                        value={season.start}
                        onChange={(event) => updateSeason(index, { start: event.target.value })}
                        className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5"
                      />
                    </label>
                    <label className="text-sm">
                      終了日
                      <input
                        aria-label={`作期${index + 1}の終了日`}
                        type="date"
                        value={season.end}
                        onChange={(event) => updateSeason(index, { end: event.target.value })}
                        className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5"
                      />
                    </label>
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setSeasons((current) => [...current, { name: "", start: "", end: "" }])}
                className="rounded border border-sky-700 px-3 py-1.5 text-sm text-sky-800"
              >
                作期を追加
              </button>
            </fieldset>
          )}

          {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded border border-slate-300 px-4 py-2">
              キャンセル
            </button>
            <button type="submit" className="rounded bg-sky-700 px-4 py-2 text-white">
              作期設定を保存
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
