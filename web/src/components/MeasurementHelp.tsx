export function MeasurementHelp() {
  return (
    <details className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">測定項目の説明</summary>
      <dl className="mt-3 space-y-2">
        <div>
          <dt className="font-semibold">VWC（体積含水率、%）</dt>
          <dd>培地全体の体積に対する水の体積の割合です。</dd>
        </div>
        <div>
          <dt className="font-semibold">Bulk EC（バルクEC、dS/m）</dt>
          <dd>水や固体などを含む培地全体の電気伝導率です。</dd>
        </div>
        <div>
          <dt className="font-semibold">Pore EC（間隙水EC、dS/m）</dt>
          <dd>培地のすき間にある水に着目した電気伝導率です。測定・推定方法はセンサーによって異なります。</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-slate-600">値の解釈は培地・センサー・栽培条件によって異なります。適切な範囲は実験条件に合わせて確認してください。</p>
    </details>
  );
}
