# SPEC — Soil Sensor Data Monitoring

> 本ドキュメントは本リポジトリの技術仕様。地名・個人情報・顧客情報・実 ID は一切記載しない。
> Revision: v2.3（Firebase 認証・ログイン保持・閲覧 Proxy の運用を反映）

## 1. 目的

複数方式の土壌センサ／環境ロガーから得たデータを Google Spreadsheet に蓄積し、
GitHub Pages 上の SPA で可視化する。閲覧は Google アカウントで認証し、
**アカウントごとに参照できるスプレッドシートを個別制御**する。

対応する4系統のシステムを単一フロントエンドで扱えるようにする：

| ID | 系統 | 書込経路 | スプレッドシートのオーナー |
| --- | --- | --- | --- |
| `remote-ftp` | リモート案件（FTP 経由センサ） | GitHub Actions の Python が FTP→正規化→Sheets API で追記 | 本プロジェクト側サービスアカウント |
| `m5stack` | M5Stack ロガー | デバイスから GAS WebApp に HTTP POST | **案件ごとに別の Google アカウント**（既存運用のスプレッドシート） |
| `mechatrax` | Mechatrax Raspberry Pi ロガー | RasPi から GAS WebApp に HTTP POST、GAS が GPS→アメダス天気を付加 | **案件ごとに別の Google アカウント**（既存運用のスプレッドシート） |
| `pc-serial` | PC 直結シリアルロガー（soil-sensor-samples-python） | PC から GAS WebApp に HTTP POST | 案件ごと（選択可） |

`m5stack` と `mechatrax` については **既存スプレッドシート（過去データ含む）をそのまま参照可能**
にすることが要件。本リポジトリで新規に作るのはレジストリ（コントロールプレーン）と SPA／取り込みスクリプトのみ。

## 2. 非機能要件 / セキュリティ原則

- リポジトリは **Public**。よって以下は **絶対に GitHub 上に置かない**:
  - 測定データ（CSV / JSON / XLSX 等）
  - FTP サーバアドレス・認証情報
  - 圃場座標・地名・顧客名・人名・GPS 値
  - サービスアカウント秘密鍵
  - 各種 Spreadsheet ID / Drive フォルダ ID / GAS WebApp URL（個別の運用 ID）
  - 端末 SerialNumber / cellId / IMEI 等
- 上記はすべて **GitHub Actions Secrets** または **レジストリ Spreadsheet** に保存。
- 圃場の固有名詞は **`siteId`（例: `site-a`）** にマッピング。マッピングはレジストリ Spreadsheet にのみ存在。
- pre-commit / CI で `scripts/check_no_pii.py` による禁止語チェック（ローカル `.pii_blocklist.local`）。

## 3. アーキテクチャ概要

```
                  ┌── FTP (remote) ──► GitHub Actions Python ──► Sheets API ──┐
                  │                                                            │
  データソース ──┼── M5Stack ────────► GAS WebApp ───────────► Sheets API ──┤── 各案件の Spreadsheet
                  │                                                            │   （オーナーは案件主／本プロジェクト）
                  ├── Mechatrax RasPi ► GAS WebApp + AMeDAS ─► Sheets API ──┤
                  │                                                            │
                  └── PC シリアル ─────► GAS WebApp ───────────► Sheets API ──┘

                       ┌──────────────────────────────────────────────┐
                       │ Registry Spreadsheet（本プロジェクト所有）   │
                       │   sources / users / acl / theme / layouts    │
                       └──────────────────────────────────────────────┘
                                          ▲
                                          │ GAS API (read/write)
            ┌─────────────────────────────┴────────────────────────────┐
            │ GitHub Pages SPA  (React + Vite + TS)                    │
            │   1. Firebase Authentication で Google ログイン         │
            │   2. GAS Proxy から許可されたレジストリ情報を取得       │
            │   3. 選択したデータを GAS Proxy 経由で取得し正規化・描画 │
            └──────────────────────────────────────────────────────────┘
```

上図は推奨の Firebase + Proxy 構成。GAS が自分の実行者権限でスプレッドシートを読み、
管理 API は別 GAS プロジェクトで Registry を読み書きする。
従来認証で Proxy を設定しない場合の直接読み取りは §5.3 / §6 を参照。

## 4. データモデル

### 4.1 正規化モデル（フロント・分析・CSV 出力で使う共通スキーマ）

| フィールド | 型 | 説明 |
| --- | --- | --- |
| `ts` | ISO8601 (JST) | 計測時刻 |
| `sourceId` | string | レジストリ上の論理 ID（例: `src-001`） |
| `deviceId` | string | シリアル番号や addr |
| `sensorNumber` | string? | デバイス内のセンサ番号（例: `1`, `2`, `3` = 深度別） |
| `temperature_c` | number? | 土壌温度 |
| `vwc_pct` | number? | 体積含水率 |
| `vwc_coco_pct` | number? | ココピート補正 VWC |
| `vwc_rock_pct` | number? | ロックウール補正 VWC |
| `ec_bulk_dsm` | number? | バルク EC |
| `ec_pore_dsm` | number? | 土壌溶液 EC |
| `ec_pore_coco_dsm` | number? | ココ補正 pore EC |
| `battery_v` | number? | バッテリー電圧 |
| `battery_pct` | number? | 残量% (mechatrax) |
| `error_flag` | number? | M5Stack のエラーフラグ |
| `rssi_dbm` | number? | Wi-Fi / セル RSSI |
| `air_temp_c` | number? | 外気温（mechatrax は AC 列、他は weather シート） |
| `precip_1h_mm` | number? | 1h 降水量 |
| `sunshine_1h_h` | number? | 1h 日照時間 |

欠損列は `undefined` のままにする。スキーマアダプタが各ソースの列名から正規化モデルへマップする。

### 4.2 スキーマ別の生データ列（アダプタ入力）

#### `m5stack`（列レイアウト準拠：A〜M）

```
A Date, B SerialNumber, C Date from M5Stack, D Battery(V), E Temperature(degC),
F VWC(%), G VWC Coconut Peat(%), H VWC Rock Wool(%),
I EC bulk(dS/m), J EC pore(dS/m), K EC pore Coco(dS/m),
L Error flag, M WiFi RSI(dBm)
```

- Cloud Logger の CSV 形式もヘッダー名で対応する。`Firmware`、`Id`、`Core2 Battery(V)` は
  正規化モデルに対応する項目がないため読み飛ばす。列順は問わない。
- Cloud Logger 形式の別名: `VWC rock(%)` / `VWC coco(%)`、
  `EC pore coco(dS/m)`、`Error`、`WiFi RSSI(dBm)`。
- `ts = A`、`deviceId = B`。
- 1 デバイス = 1 スプレッドシート（または 1 シート）想定。`siteId` はレジストリで紐付け。

#### `mechatrax`（列レイアウト準拠：A〜AE）

```
A Date, B MCC, C MNC, D area code, E cell id,
F 座標(latitude,longitude), G loc_accuracy,
H locTemp, I locTemp_id, J locPrec, K locPrec_id, L locSun, M locSun_id,
N SerialNumber, O Date from logger,
P Battery capacity(mV), Q Battery残量(%),
R Battery_current(mA), S Battery_voltage(mV), T Battery_temperature(°C),
U addr, V Temperature(degC),
W VWC(%), X VWC_coco(%), Y VWC_rock(%),
Z EC bulk(dS/m), AA EC_pore(dS/m), AB EC_porecoco(dS/m),
AC 外気温, AD 1hの降水量, AE 1hの日照時間
```

- `ts = A`、`deviceId = N`、`siteId` はレジストリで紐付け。
- `AC/AD/AE` は GAS（書き込み側）で AMeDAS から取得済みなので、フロントでは再取得しない。
- 座標 `F`、`MCC/MNC/cellId` 等の通信識別子は **フロントには出さない**（マスキング）。
  解析用には粒度を落とした集約のみ表示。

#### `pc-serial`（列レイアウト準拠：A〜J）

```
A Date, B SerialNumber, C Battery(V), D Temperature(degC),
E VWC(%), F VWC Coconut Peat(%), G VWC Rock Wool(%),
H EC bulk(dS/m), I EC pore(dS/m), J EC pore Coco(dS/m)
```

- `ts = A`、`deviceId = B`。書き込みは `gas/pc_serial_receiver.gs`。
- 送信元は [soil-sensor-samples-python](https://github.com/murata-sensor/soil-sensor-samples-python)
  の `examples/continuous_log.py --upload-url ...`（SLT5005〜SLT5009 を RS-232C / RS-485 / SDI-12 で読む PC）。
- `m5stack` と同じ測定項目を扱うが、有線接続なので `Error flag` / `WiFi RSI(dBm)` 列を持たない。
- 1 本のバス上の複数センサは `SerialNumber` で区別するため、**1 シートに混在させてよい**。

#### `remote-ftp`（既存・現行スクリプト）
- 形式: 旧 35 列 CSV（`requirements/legacy_ftp_exe.py` 準拠）。
- スキーマアダプタは既存の `scripts/sensor_parser.py` を流用。
- 書き込み先は本プロジェクト所有のスプレッドシート。

## 5. レジストリ Spreadsheet（コントロールプレーン）

本プロジェクト所有のスプレッドシートを 1 つ用意し、サービスアカウントを編集者に追加。
SPA は **このレジストリのみ ID を環境変数で持つ**。実データのスプレッドシート ID はレジストリから動的取得。

### 5.0 アクセス制御モデル（重要）

`users` シートの `enabled` 列は **「本人確認済みのアカウントがアプリを利用できるか」** を表す。
Firebase のログイン成功・認証ユーザー作成とは別で、未登録・無効な利用者は GAS で API 利用を拒否する。
`enabled=TRUE` でも `acl` シートに 1 行も無ければ、`viewer` ロールのユーザーは **どのスプレッドシートも見られない**。

参照可能なスプレッドシートはすべて `acl` シートの (email, sourceId) 行で1件ずつ定義する。

| role | enabled | acl 行 | 結果 |
| --- | --- | --- | --- |
| `admin` | `TRUE` | 不要 | 全 `sources` の `enabled=TRUE` 行を閲覧可（admin は acl を経由しない） |
| `viewer` | `TRUE` | `(email, sourceId)` がある | その sourceId だけ閲覧可 |
| `viewer` | `TRUE` | `(email, '*')` がある | 全ソース閲覧可（ワイルドカード） |
| `viewer` | `TRUE` | 1 行も無い | **ログインはできるがソースが何も出ない** |
| 任意 | `FALSE` | 任意 | アプリの API 利用を拒否（Firebase の本人確認自体とは別） |

例（3 ソース・3 ユーザー）:

`sources`:

| sourceId | displayName | enabled |
| --- | --- | --- |
| `src-001` | M5 A 棟 | TRUE |
| `src-002` | Mechatrax B 棟 | TRUE |
| `src-003` | リモート C 圃場 | TRUE |

`users`:

| email | role | enabled |
| --- | --- | --- |
| `alice@example.com` | admin | TRUE |
| `bob@example.com` | viewer | TRUE |
| `carol@example.com` | viewer | TRUE |

`acl`:

| email | sourceId | permission |
| --- | --- | --- |
| `bob@example.com` | `src-001` | read |
| `carol@example.com` | `src-002` | read |
| `carol@example.com` | `src-003` | read |

挙動:

- alice → `src-001`, `src-002`, `src-003` の3つが見える（admin）
- bob   → `src-001` のみ
- carol → `src-002`, `src-003` の 2 つ

> **重要**: 従来認証で Proxy を設定せず直接読み取る場合は、`acl` 上で参照を許可しても
> **そのユーザーの Google アカウントに対して Drive 上で「閲覧者」共有が別途必要**。
> Drive 共有していなければ Sheets API が 403 を返す。詳しくは §5.3 / §6 を参照。

### 5.1 `sources` シート

| 列 | 例 | 説明 |
| --- | --- | --- |
| `sourceId` | `src-001` | 内部ID（英数字） |
| `displayName` | `A 圃場 M5Stack` | UI 表示名（PIIにならないよう注意） |
| `schemaType` | `m5stack` / `mechatrax` / `pc-serial` / `remote-ftp` | アダプタ選択 |
| `spreadsheetId` | `1abc...` | 実データ Spreadsheet ID |
| `sheetName` | `soil_sensor` | タブ名 |
| `headerRow` | `1` | ヘッダ行番号 |
| `siteId` | `site-a` | 圃場ID |
| `tz` | `Asia/Tokyo` | タイムゾーン |
| `accessMode` | `direct` / `proxy` | §6 参照 |
| `enabled` | `TRUE` | 無効化フラグ |
| `notes` | | 任意メモ |

### 5.2 `users` シート

**アプリ利用可否と役割のみ** を定義する。どのスプレッドシートが見えるかは制御しない（それは §5.3 `acl`）。

| 列 | 例 | 説明 |
| --- | --- | --- |
| `email` | `prof@example.com` | Google アカウント |
| `role` | `admin` / `viewer` | `admin` は全 `sources` を見られる + `/admin` を開ける |
| `enabled` | `TRUE` | `FALSE` でアプリの API 利用を拒否。Firebase の本人確認自体とは別 |

### 5.3 `acl` シート（user × source の参照許可表）

`viewer` ロールのユーザーには **この表に行を入れて初めて** スプレッドシートが見えるようになる。

| 列 | 例 | 説明 |
| --- | --- | --- |
| `email` | `prof@example.com` | |
| `sourceId` | `src-001` | `*` で全ソース許可（admin 用） |
| `permission` | `read` | 将来 `write` 拡張用 |

- SPA はログイン後、レジストリの `sources` と `acl` を結合して、ユーザに見せるソース選択 UI を構築する。
- **方式 B（推奨／`accessMode=proxy`）**: SPA は **GAS Read Proxy WebApp** 経由で読む。
  GAS が ID トークン・`users`・ACL を確認し、GAS の実行者権限でデータを読む。閲覧者への Drive 共有は不要。
  **Firebase 認証ではこの方式が必須**。
- **方式 A（従来認証で Proxy 未設定の場合のみ／`accessMode=direct`）**:
  閲覧者自身の Google アカウントで直接 Sheets API を呼び、Sheets 読み取り用の追加許可が必要。
  Drive の閲覧者共有がなければ 403 となる。共有されたシート全体にはアプリ外からもアクセスでき、
  アプリの ACL だけでは制限できない。Mechatrax には使わない。

`VITE_GAS_PROXY_URL` 設定時は `accessMode=direct` の既存行も含めて Proxy を優先し、拒否時に直接読み取りへ戻らない。

### 5.4 `theme` / `layouts` シート

- `theme`: `themeId, json`（フロントの配色・レイアウト・閾値）。
- `layouts`: `sourceId, json`（ソースごとのカスタムレイアウト定義）。§5.5 参照。

### 5.4.1 `events` シート（データソース側）

イベント注釈は Registry ではなく、**各データソースのスプレッドシート**に `events` シートとして配置する。
- ヘッダ: `date, label, color, deviceId?`
- 表示中のデータの時間レンジ外にあるイベントは非表示（横軸が引っ張られない）。
- `events` シートが存在しないソースではイベント非表示（エラーにならない）。

### 5.5 `layouts` シート（カスタムダッシュボードレイアウト）

ソースごとに異なるダッシュボードレイアウトを定義する。未定義のソースはデフォルトレイアウトを使用。
`remote-ftp` スキーマで `layouts` 行が存在しない場合はデータに含まれるデバイス一覧から
**デバイス列レイアウトを自動生成**する（`generateDeviceColumnLayout()`）。

#### LayoutConfig トップレベルフィールド

| フィールド | 型 | 説明 |
| --- | --- | --- |
| `sourceId` | string | 対象ソースの ID |
| `title` | string? | ダッシュボードタイトル |
| `cols` | number | グリッド列数（デフォルト 12） |
| `rowHeight` | number | 行の高さ（px） |
| `bg` / `surface` / `textColor` | string? | 背景色・パネル色・文字色 |
| `devices` | string[]? | デバイスアドレス配列。パネルの `deviceRef` で参照 |
| `deviceLabels` | string[]? | デバイスラベル配列。text パネルの `contentRef` で参照 |
| `panels` | PanelConfig[] | パネル定義配列 |

| 列 | 例 | 説明 |
| --- | --- | --- |
| `sourceId` | `src-remote-a` | 対象ソースの ID |
| `config` | `{"sourceId":"src-remote-a",...}` | LayoutConfig JSON（下記参照） |

#### LayoutConfig JSON スキーマ

```json
{
  "sourceId": "src-remote-a",
  "title": "表示タイトル",
  "cols": 12,
  "rowHeight": 60,
  "bg": "#1a1a1a",
  "surface": "#2a2a2a",
  "textColor": "#ffffff",
  "devices": ["addr1", "addr2"],
  "deviceLabels": ["addr1\nSensor 1: depth 0cm\nSensor 2: depth 5cm", "..."],
  "panels": [ ... ]
}
```

#### パネルタイプ

| type | 用途 | 必須フィールド |
| --- | --- | --- |
| `chart` | 折れ線グラフ | `metric`, `position`, `id`, `title` |
| `gauge` | バッテリー等のゲージ | `deviceFilter`, `position`, `id`, `title` |
| `text` | 任意テキスト表示 | `content`, `position`, `id` |
| `image` | 画像（センサ配置図等） | `src`, `position`, `id` |

#### chart パネルのフィルタ・グルーピング

| フィールド | 型 | 説明 |
| --- | --- | --- |
| `deviceFilter` | `string[]?` | 表示対象デバイス ID。省略=全デバイス |
| `deviceRef` | `number?` | `devices[]` 配列への単一インデックス参照（`deviceFilter` の代替） |
| `sensorFilter` | `string[]?` | 表示対象センサ番号。省略=全センサ |
| `groupBy` | `"deviceId" \| "sensorNumber"` | 線の色分け基準（デフォルト: `deviceId`） |
| `groupLabels` | `Record<string, string>?` | グループ値→表示名マッピング |
| `groupColors` | `Record<string, string>?` | グループ値→線色マッピング |
| `showEvents` | `boolean?` | イベント注釈を表示するか（デフォルト: true） |
| `yMin` / `yMax` | `number?` | Y 軸固定範囲 |

#### gauge パネル

| フィールド | 型 | 説明 |
| --- | --- | --- |
| `deviceFilter` | `string[]` | 対象デバイス（最新値を表示） |
| `deviceRef` | `number?` | `devices[]` 配列への単一インデックス参照 |
| `metric` | `Metric?` | 表示メトリック（デフォルト: `battery_v`） |
| `ranges` | `[number, number, number, number]?` | `[min, yellowStart, greenStart, max]` ゾーン |

#### text パネル追加フィールド

| フィールド | 型 | 説明 |
| --- | --- | --- |
| `content` | `string?` | 表示テキスト（改行可） |
| `contentRef` | `number?` | `deviceLabels[]` 配列へのインデックス参照（`content` の代替） |
| `fontSize` | `string \| number?` | CSSのフォントサイズ。数値は従来どおりpxとして扱う |
| `align` | `string?` | テキスト揃え（`left` / `center` / `right`） |

#### image パネル追加フィールド

| フィールド | 型 | 説明 |
| --- | --- | --- |
| `src` | `string` | 画像 URL |
| `fit` | `string?` | `object-fit` モード（`contain` / `cover`） |

#### position（全パネル共通）

| フィールド | 型 | 説明 |
| --- | --- | --- |
| `x` | number | グリッド列（0-based） |
| `y` | number | グリッド行 |
| `w` | number | 幅（グリッド列数） |
| `h` | number | 高さ（グリッド行数） |

## 6. 認証 / アクセス制御

- 推奨構成は Firebase Authentication の Google プロバイダー + GAS 閲覧 Proxy。
  フロントは短命な Firebase ID トークンを SDK で更新し、API の JSON POST 本文の `idToken` に入れる。
  Sheets の直接読み取り用 OAuth トークンは取得せず、閲覧者にその追加同意を求めない。
- 起動時シーケンス（Proxy 利用時）：
  1. SDK が保存済みセッションを復元する。なければ Google ログイン
  2. ID トークンを付けて閲覧 Proxy の `registry` アクションを呼ぶ
  3. GAS がトークンを検証し、Registry の `users.enabled` と `role` を確認
  4. GAS が `acl` × `sources` から許可対象の情報を返す
  5. ユーザがソースを選択 → Proxy が再度認可してデータを返し、フロントのアダプタで正規化
- `role=admin` のみが `/admin`（後述）にアクセス可。
  管理 API はさらに `ADMIN_ALLOWED_EMAILS` への登録を要求する。

### 従来認証（互換用）

- `VITE_AUTH_PROVIDER` 未設定／`google` では Google Identity Services を使用する。
- Proxy 利用時は Google ID トークンを検証する。Sheets 読み取り用の追加許可は求めない。
- Proxy 未設定の直接読み取り時のみ `https://www.googleapis.com/auth/spreadsheets.readonly` を要求し、
  閲覧者の権限で Registry とデータを読む。Firebase モードとの混用はしない。
- 従来方式の30日保持・One Tap による更新は Firebase の保存期間・自動更新とは別。

### Firebase Authentication（任意の認証方式）

- `VITE_AUTH_PROVIDER=firebase` で Google プロバイダーを使う Firebase Authentication に切り替える。
  未設定／`google` では従来方式を維持する。Firebase モードは `VITE_GAS_PROXY_URL` 必須で、Sheets の直接読み取りを使わない。
- 「この端末にログイン状態を保存する」は初期値未チェック。未チェックはタブ単位のセッション保存、
  チェック時は端末内の永続保存を使う。SDK がトークンを更新し、独自の30日期限は設けない。
  明示ログアウト、セッション失効、アカウント無効化、保存データ削除などでは再ログインを必要とする。
- GAS は管理・閲覧の両プロジェクトに `firebase_auth.gs` を配置し、`AUTH_PROVIDER=firebase` と
  `FIREBASE_PROJECT_ID`・`FIREBASE_API_KEY` を設定する。トークンを Google の `accounts:lookup` に照会して検証し、
  Registry の有効状態・ACL・管理者許可一覧による認可を引き続き行う。
- 測定データの保存先は変更しない。情報管理の承認後に、[切替手順](docs/03_pages_deploy.md#firebase-authentication任意)に従い本番へ適用する。

## 7. フロントエンド

- React 18 + Vite + TypeScript + TailwindCSS + Chart.js（`react-chartjs-2`）+ Zustand（状態管理）。
- 主要ルート：
  - `/login` — Google サインインゲート。
  - `/` — Dashboard。ヘッダ行にデータソース選択・期間フィルタ・CSV ダウンロードを配置。
  - `/admin` — Sources / Users / ACL / Theme / Layouts 編集（GAS Admin API 経由で書込）。
- **期間フィルタ**: 24h / 3d / 7d / 30d / all / custom（カスタム日付範囲）。ユーザーごとに localStorage で保持。
- **カスタムレイアウト**: `layouts` シートに JSON 定義がある場合は `react-grid-layout` でグリッド配置。
  - 無い場合は `schemaType` ごとの既定レイアウト or `remote-ftp` は自動生成。
- ダッシュボード内のチャート構成は `schemaType` ごとに既定レイアウトを持ち、`theme` でユーザカスタム可。
  - 共通: VWC ライン / Bulk EC ライン / 気温・降水複合 / バッテリー監視カード。
  - `m5stack` 追加: Error flag / WiFi RSSI 系列。
  - `mechatrax` 追加: 外気温・1h 降水・1h 日照（AMeDAS 由来）／バッテリー残量%。
  - `pc-serial` 追加: なし（共通レイアウトのみ。`SerialNumber` ごとに系列分割）。
  - `remote-ftp` 追加: 朝9時抽出タブ（`sensor_9am` シート切替）+ イベント注釈縦線。
- **レスポンシブ対応**: モバイルでは 2 カラム自動スタック。ドラッグ・リサイズ無効化。
- CSV ダウンロード：現在表示中のソースの期間フィルタ済みデータを正規化モデルとして書き出す。

## 8. スキーマアダプタ実装方針

- TypeScript 側 `web/src/adapters/{m5stack,mechatrax,pcSerial,remoteFtp}.ts` を新設。
  - 入力: Sheets API `values.get` の `string[][]`（ヘッダ＋データ行）
  - 出力: `NormalizedRow[]`（§4.1）
- 各アダプタは「**ヘッダ名 → 正規化キー**」の対応表で実装し、列順変動に頑健にする。
- 型変換ルール：
  - 数値カラムは `Number(cell)`、空文字／NaN は `undefined`。
  - 日付カラムはタイムゾーン `tz`（`sources.tz`）でパース。
- Python 側にも同じ正規化を行うアダプタを `scripts/adapters/` に置く（CI テスト共通化）。
- 案件によりヘッダ表記が揺れる場合に備え、レジストリ `sources` 行に `columnMap`（JSON 文字列）列を追加して
  個別オーバライドできるようにする（v2.1 で実装）。

## 9. 取り込み（書き込み）系

| 系統 | 書き手 | 場所 |
| --- | --- | --- |
| `remote-ftp` | Python on GitHub Actions | `scripts/ingest_ftp.py`（既存） |
| `m5stack` | GAS WebApp | `gas/m5stack_receiver.gs` |
| `mechatrax` | GAS WebApp + AMeDAS フェッチャ | `gas/mechatrax_receiver.gs`（新規）, `gas/amedas_fetcher.gs`（新規） |
| `pc-serial` | GAS WebApp | `gas/pc_serial_receiver.gs` |

- GAS 側はいずれも `Script Properties` の `INGEST_TOKEN` でデバイス認証。
- 書込スプレッドシートの ID は GAS の `Script Properties` に保持（リポジトリには出さない）。
- M5Stack / Mechatrax の **既存運用スプレッドシートに後付けで追記する**ことも可能（GAS を当該スプレッドシートに紐付けて公開）。

### 9.1 アラート機能（センサ異常・電池残量低下・データ受信停止）

FTP 取り込み時にアラート条件を検知し、同じスプレッドシートの `alerts` シートに書き込む。
GAS トリガー（`gas/alert_mailer.gs`）が `alerts` シートを監視し、新規行を検知してメール送信する。

#### 異常の継続・復旧と通知頻度

- 電池残量低下・測定異常は、センサ（`addr` / `number`）とルールごとに、保存済みの `sensor_raw` と新しい測定を時刻順に評価する。
- 正常から異常になった時は新規発生として通知する。同じ異常が続いている間は、測定ごとの重複通知をしない。異常のまま電池電圧が変動しても新規発生とは扱わない。
- 正常な値に戻った時は `recovery` として復旧を通知する。復旧後の再発や、別センサ・別項目の異常は新たに通知する。欠測・非数値は復旧とは扱わない。
- 継続中の異常も日本時間の暦日ごとに1回、`ongoing_<元のalert_type>`（例: `ongoing_low_battery`）として通知する。その日に同じ異常の新規発生または継続通知を `alerts` に登録済みなら、追加の継続通知はしない。送信待ち（`status=new`）も登録済みとして扱う。
- 継続判定は最新の有効な測定値に基づくため、新しい測定行がない取り込みでも日次通知する。初回適用時、既存の異常が当日未通知なら継続通知する。
- 日次通知は既存の毎日09:30 JSTの取り込みジョブで判定し、その後GASのトリガーで送信する。ジョブが実行・成功しなかった日は送信されない。24時間間隔の制限ではなく、JSTで日付が変わると次の通知対象になる。
- 件名・本文は **新規発生 → 復旧 → 継続中** の順に表示し、重要な変化が継続情報に埋もれないようにする。GAS送信・SMTP直接送信とも同じ順序とする。
- データ受信停止（`data_missing`）は、以下の最終受信時刻に基づく別の重複抑止方式を維持する。

#### `alert_rules` シート（条件設定）

アラート条件はスプレッドシートの `alert_rules` シートで定義する。
コード変更なしに条件の追加・変更・無効化が可能。

| 列 | 型 | 説明 |
| --- | --- | --- |
| `enabled` | `TRUE` / `FALSE` | `FALSE` でルール無効化 |
| `field` | string | 検査対象フィールド名（`bulk_ec`, `vwc`, `battery2`, `soil_temp` 等） |
| `operator` | `==` / `!=` / `<` / `<=` / `>` / `>=` | 比較演算子 |
| `value` | number | 閾値 |
| `alert_type` | string | アラート種別（`sensor_fault`, `low_battery` 等。任意文字列可） |
| `message` | string | メール本文に表示するメッセージ |

初期設定例:

| enabled | field | operator | value | alert_type | message |
| --- | --- | --- | --- | --- | --- |
| TRUE | bulk_ec | == | 32.768 | sensor_fault | 接触不良・故障の疑い |
| TRUE | vwc | == | 3276.8 | sensor_fault | 接触不良・故障の疑い |
| TRUE | battery2 | < | 2.5 | low_battery | 電池残量低下 |

> `alert_rules` シートが存在しない、または有効なルールが 0 件の場合は上記と同等のデフォルトルールが適用される。

#### `monitored_sensors` シート（データ受信停止監視）

| 列 | 型 | 説明 |
| --- | --- | --- |
| `enabled` | `TRUE` / `FALSE` | `FALSE` で監視を無効化 |
| `addr` | string | `sensor_raw` のデバイスアドレス |
| `number` | string | `sensor_raw` のセンサ番号 |
| `max_silence_hours` | number | 日次FTP収録期間の終端までに許容する同一端末の無受信時間（例: 3） |
| `message` | string | メール本文に表示するメッセージ |

日次FTPファイル名の日付から収録期間の終端（ファイル名当日の09:00 JST）を求め、`sensor_9am` の履歴と当日取得データから各 `addr` / `number` 自身の最終受信時刻との差を計算する。他端末の受信時刻は判定に使わない。差が許容時間を超えた端末は `data_missing` として通知するため、Actionsの実行遅延は判定に影響しない。同じ最終受信時刻に対する通知は1回に抑止し、受信復旧後の再停止は新たに通知する。シートが存在しない、または有効な行がない場合は停止監視を行わない。

#### `alerts` シートスキーマ

| 列 | 型 | 説明 |
| --- | --- | --- |
| `timestamp` | ISO8601 (JST) | センサデータの計測時刻 |
| `detected_at` | ISO8601 (JST) | アラート検知日時 |
| `alert_type` | ルールの種別 / `recovery` / `ongoing_<元の種別>` / `data_missing` | 新規発生・復旧・継続中を区別するアラート種別 |
| `addr` | string | デバイスアドレス |
| `sensor_number` | string | センサ番号 |
| `details` | string | 詳細メッセージ |
| `status` | `new` / `sent` | GAS が送信済みにすると `sent` に変わる |

#### メール送信フロー

```
 ingest_ftp.py                  Spreadsheet (alerts sheet)          GAS (alert_mailer.gs)
 ─────────────                  ──────────────────────────          ─────────────────────
  check_alerts() ─ 検知 ──────► append rows (status=new) ──────►  processNewAlerts()
                                                                    │ MailApp.sendEmail()
                                                                    └─► status=sent に更新
```

- GAS は時間ベースのトリガー（5分間隔等）で `processNewAlerts()` を呼ぶ。
- メールはスプレッドシートのオーナーアカウントから送信される（追加認証情報不要）。
- 送信先は GAS の Script Property `ALERT_TO` に設定。
- オプションとして SMTP 直接送信にも対応（`ALERT_SMTP_*` 環境変数設定時）。
- 通知頻度・表示順の改善を適用する際は、Pythonの変更に加えて、既存のApps Scriptプロジェクトの `gas/alert_mailer.gs` も更新する。既存シートの列追加・トリガー追加は不要。

### 9.2 個人向け測定値通知

閲覧者がダッシュボードの「通知設定」で、自分の閲覧権限があるデータソースごとに共通のしきい値を登録・解除できる。
共通しきい値は現在および後から測定記録が入る機器に適用する。既存の個別設定を残し、共通しきい値より優先する。
個別設定を解除した機器は共通しきい値に戻り、共通しきい値がなければ監視対象外になる。
しきい値と現在の測定単位が一致しない場合は比較しない。
最新の測定値が下限未満または上限超過の機器は、プッシュの利用有無にかかわらず、データソースの画面上部に表示する。しきい値と等しい値は範囲内とする。
バッテリーは下限のみ、各 VWC（一般土壌・ココピート・ロックウール）、EC（Bulk・間隙水・ココピート間隙水）、土壌温度は上限・下限を独立して設定する。条件ごとに共通設定と個別設定を適用する。
Web プッシュは利用者が個別に許可・登録したブラウザーだけに FCM HTTP v1 で送信し、送信時も Registry の有効状態と閲覧権限を確認する。
しきい値は利用者・データソースごとの共通設定と個別設定に分け、閲覧 Proxy の Script Properties に保存する。
ブラウザーの Firebase Installation ID と、機器・端末ごとの送信状態も同じ場所に保存し、測定用シートや既存の FTP 警報用メールとは分離する。
FCM に渡す通知データにはメールアドレス、機器名、測定値を含めない。通知を押してログインしたダッシュボードで詳細を確認する。

| データソース | 機器識別子 | 対象の計測列 |
| --- | --- | --- |
| M5Stack / PC シリアル | `SerialNumber` | Battery: `Battery(V)`、VWC: `VWC(%)` / `VWC Coconut Peat(%)` / `VWC Rock Wool(%)`、EC: `EC bulk(dS/m)` / `EC pore(dS/m)` / `EC pore Coco(dS/m)`、土壌温度: `Temperature(degC)` |
| Mechatrax | `SerialNumber` | Battery: 残量（%）を優先し、なければ `Battery_voltage(mV)` を V に換算。VWC: `VWC(%)` / `VWC_coco(%)` / `VWC_rock(%)`、EC: `EC bulk(dS/m)` / `EC_pore(dS/m)` / `EC_porecoco(dS/m)`、土壌温度: `Temperature(degC)` |
| FTP | `addr` | Battery: `battery2` または `battery2[V]`、VWC: `vwc` / `vwc_coco` / `vwc_rock`、EC: `bulk_ec` / `pore_ec` / `pore_ec_coco`、土壌温度: `soil_temp`（各単位付き列名も可） |

`processBatteryNotifications` は登録した通常の記録タブの最新測定を定期判定し、条件に該当したときと、その条件の範囲内に復旧したときに通知する。
値が欠測している場合は判定しない。送信の成否はブラウザーごとに管理し、失敗した端末だけ次回のチェック時に再判定する。
画面の警告表示には閲覧 Proxy の更新が、プッシュ配信には加えて Firebase と時間トリガーの設定が必要。
[デプロイ手順](docs/04_gas_setup.md#b-5-個人向けバッテリー通知を有効にする任意)を参照。

## 10. GitHub Actions

| Workflow | トリガ | 内容 |
| --- | --- | --- |
| `ingest-ftp.yml` | `schedule: cron 30 0 * * *`（UTC = 09:30 JST）& `workflow_dispatch` | `remote-ftp` 系統のみ実行 |
| `deploy-pages.yml` | `push: main` の `web/**` | `web/` をビルドして Pages にデプロイ |
| `ci.yml` | PR / push to main | Python pytest + frontend `npm test` + lint + PII 語句チェック |

## 11. Secrets / Variables

### GitHub Secrets

| Key | 用途 |
| --- | --- |
| `FTP_HOST` / `FTP_USER` / `FTP_PASS` / `FTP_DIR` | `remote-ftp` 系統の FTP 接続 |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | レジストリ書込 / `remote-ftp` データ書込 |
| `REGISTRY_SPREADSHEET_ID` | レジストリ Spreadsheet ID |
| `FTP_SPREADSHEET_ID` | `remote-ftp` 実データ Spreadsheet ID |
| `DRIVE_BACKUP_FOLDER_ID` | （任意）バックアップ先フォルダ |
| `INGEST_FILTER_START` | データ取り込み開始日（ISO-8601 with offset） |
| `FTP_SITE_LATITUDE` / `FTP_SITE_LONGITUDE` | （任意）圧場座標。設定時は Open-Meteo から気象データを取得・付与 |
| `ALERT_SMTP_HOST` / `ALERT_SMTP_PORT` / `ALERT_SMTP_USER` / `ALERT_SMTP_PASS` | （任意）SMTP 直接送信を使う場合のみ |
| `ALERT_FROM` / `ALERT_TO` | （任意）SMTP メール送信元/先。Sheets+GAS 方式を使う場合は不要 |

### Vite ビルド時 Variables（公開許容）

| Variable | 用途 |
| --- | --- |
| `VITE_AUTH_PROVIDER` | `firebase` または `google`。未設定は従来方式の `google` |
| `VITE_FIREBASE_API_KEY` | Firebase Web アプリの API キー。Firebase で必須 |
| `VITE_FIREBASE_PROJECT_ID` | Firebase プロジェクト ID。Firebase で必須 |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase 認証ドメイン。Firebase で必須 |
| `VITE_GOOGLE_CLIENT_ID` | 従来認証の GIS クライアント ID |
| `VITE_REGISTRY_SPREADSHEET_ID` | 従来の直接読み取りで必要なレジストリ ID。Proxy の参照先は GAS 側で指定 |
| `VITE_BASE_PATH` | GitHub Pages のサブパス（例: `/soil-sensor-data-monitoring/`） |
| `VITE_GAS_ADMIN_URL` | 管理書込 GAS WebApp URL（任意） |
| `VITE_GAS_PROXY_URL` | Read Proxy WebApp URL。Firebase・Mechatrax で必須、従来認証でも推奨 |

> 実データの Spreadsheet ID はビルド時には埋め込まない。レジストリから動的に取得する。

## 12. 個人情報チェック

- `scripts/check_no_pii.py` がリポジトリ全文を走査し、`.pii_blocklist.local`（コミット対象外）に列挙した
  地名・人名・顧客名・SerialNumber プレフィックス・既知の座標断片を検出。
- 新規データソースを追加する際は、座標・SerialNumber・案件名などをブロックリストに追加すること。
- CI で実行し、ヒットしたら fail。

## 13. 既存運用スプレッドシートの取り込み手順（運用ノート）

1. Proxy では案件主に依頼して対象スプレッドシートを **閲覧 GAS の実行者** に共有してもらう。
   FTP の書き込み用サービスアカウントへの共有とは別。従来の直接読み取りでは全閲覧者への共有が必要。
2. レジストリ `sources` に行を追加（`schemaType` を選び、`spreadsheetId` / `sheetName` / `headerRow` / `accessMode` を入力）。
3. レジストリ `acl` に閲覧者を追加。
4. SPA を再読み込みして `sources` ドロップダウンに表示されることを確認。
5. ヘッダ名が想定と異なる場合は `sources.columnMap` で上書きする（v2.1）。

## 14. 旧仕様からの差分（v1 → v2）

- 旧 `sensor_raw` / `sensor_9am` の単一スキーマ前提を廃止。代わりに **データソースごとに別スプレッドシート**を許容。
- `config` シート（サイト定義）と `users` シートを **レジストリ Spreadsheet** に統合し、`sources` / `acl` を追加。
- フロントは単一 Spreadsheet 直読みから「**レジストリ → 動的に対象 Spreadsheet を選択**」モデルへ。
- M5Stack / Mechatrax の既存運用スプレッドシートをそのまま参照する読み取り経路を追加（方式 A / B）。
- 気象データは案件により Open-Meteo（旧仕様）または AMeDAS（mechatrax 系統で GAS が付与済み）を使い分け。
