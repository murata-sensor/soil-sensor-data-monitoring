# 気象データ統合ガイド (Weather Data Integration Guide)

## 概要

現在は Mechatrax の受信時に AMeDAS の気象データを取得します。旧 FTP データに保存済みの気象列は引き続き表示できます。

| 経路 | 対象 schemaType | データソース | 実装 |
| --- | --- | --- | --- |
| **AMeDAS** | `mechatrax` | 気象庁 10 分値 JSON (公開) | `gas/amedas_fetcher.gs` (GAS, POST受信時に自動) |

取得される気象フィールド:

- **気温** (`air_temp_c`): 外気温（°C）
- **降雨量** (`precip_1h_mm`): 1 時間降水量（mm）
- **日照時間** (`sunshine_1h_h`): 1 時間日照時間（h）

## AMeDAS 経路（mechatrax 系統）

### 動作

Mechatrax デバイスが POST 時に送信する `latitude` / `longitude` を使い、
`gas/amedas_fetcher.gs` が最寄りの AMeDAS 観測点を検索して気象データを自動付与します。

- 書き込み先: スプレッドシートの AC〜AE 列（外気温 / 1h降水量 / 1h日照時間）
- キャッシュ: AMeDAS 観測点テーブルを 6 時間キャッシュ（GAS CacheService）
- フォールバック: 取得失敗時は該当列を空欄にし、書き込み自体は継続

### 設定

特別な設定は不要。`gas/mechatrax_receiver.gs` と `gas/amedas_fetcher.gs` を同じ GAS プロジェクトに配置するだけで動作します。
詳細は [`04_gas_setup.md`](04_gas_setup.md) セクション A' を参照。

## データスキーマ

### 正規化モデル（共通）

```python
@dataclass
class NormalizedRow:
    ...
    air_temp_c: float | None = None
    precip_1h_mm: float | None = None
    sunshine_1h_h: float | None = None
```

### Google Sheets 列（remote-ftp: `sensor_raw` / `sensor_9am`）

```
date | addr | number | battery1 | battery2 | bulk_ec | vwc | soil_temp | air_temp | precip_1h | sunshine_1h
```

### Google Sheets 列（mechatrax: AC〜AE）

```
AC: 外気温 | AD: 1hの降水量 | AE: 1hの日照時間
```

## トラブルシューティング

### AMeDAS データが空欄です（Mechatrax）

1. POST ボディに `latitude` / `longitude` が含まれているか確認
2. GAS の実行ログ（Apps Script エディタ → 実行数）でエラーを確認
3. AMeDAS の観測点データは 6 時間キャッシュされる。新しい観測点追加直後はキャッシュ切れを待つ

## 参考: AMeDAS データソース（Mechatrax 用）

`gas/amedas_fetcher.gs` が使用する JMA 公開エンドポイント:

- 最新時刻: `https://www.jma.go.jp/bosai/amedas/data/latest_time.txt`
- 観測点マップ: `https://www.jma.go.jp/bosai/amedas/data/map/yyyymmddHHmm00.json`

取得項目: `temp`（気温）, `precipitation1h`（1時間降水量）, `sun1h`（1時間日照時間）

最寄り観測点の検索はユークリッド距離（緯度・経度の差分）で行い、品質フラグが正常な値のみ使用。
