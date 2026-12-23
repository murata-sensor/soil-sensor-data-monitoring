# 04. Google Apps Script セットアップ

このページは Google Apps Script（**GAS**、Googleが提供するJavaScript実行環境）を
スプレッドシートに紐付けて WebApp として公開する手順です。

GAS は用途ごとにプロジェクトを分けます。特に Registry の管理 API と閲覧 API は、それぞれ別プロジェクトが必要です:

| 種類 | バインドするスプレッドシート | 配置するファイル | 用途 |
| ---- | ---------------------------- | ---------------- | ---- |
| **(A) 受信用** | **各データ用スプレッドシート** に1つずつ | `wireless_logger_receiver.gs` / `weather_logger_receiver.gs`（+ `amedas_fetcher.gs`）/ `pc_serial_receiver.gs` | デバイスからの POST を受けて行を追記 |
| **(B) Registry 管理用** | Registry にバインド、または ID 指定の独立プロジェクト | `admin_api.gs`（Firebase では + `firebase_auth.gs`） | 管理画面の読み書き |
| **(B) Registry 閲覧用** | 管理用とは別プロジェクト。同じ Registry を参照 | `read_proxy.gs`（Firebase では + `firebase_auth.gs`、個人通知では + `battery_notifications.gs`） | 閲覧 Proxy。Firebase では必須 |
| **(C) 旧アラート送信用** | 既存の FTP データ用スプレッドシート | `alert_mailer.gs` | FTP 取り込み終了に伴い、既存トリガーの停止を確認 |

> 旧 v1 にあった `weather_fetcher.gs`（Open-Meteo）はリポジトリに残っていますが、
> 受信時に気象を付加する構成では `amedas_fetcher.gs` を使います。

---

## GAS エディタの基本操作（共通）

各セクションで「Apps Script エディタを開いて〜」と書いてあるとき、以下の操作を指します。

### 0-1. エディタを開く

1. 対象のスプレッドシートをブラウザで開く
2. 上部メニュー「**拡張機能**」をクリック
3. ドロップダウンから「**Apps Script**」を選ぶ
4. 新しいタブで GAS エディタが開く

### 0-2. 既定の `Code.gs` を削除して、リポジトリのファイルを貼る

1. GAS エディタ左サイドバーの「**ファイル**」セクションに `Code.gs` がある
2. ファイル名右の「**︙**」（三点メニュー）→ 「**削除**」 → 「OK」
3. 「ファイル」セクションの **「+」** → 「**スクリプト**」 を選び、リポジトリ側のファイル名と同じ名前を入力（例: `wireless_logger_receiver`、`.gs` は自動付与）
4. リポジトリの該当するスクリプトを VS Code 等で開いて **全文コピー**
5. GAS エディタの空のスクリプトに **全文貼り付け**
6. 上部の **💾 保存** アイコン（または `Ctrl+S`）で保存
7. 複数ファイルを貼るときは 3-6 を繰り返す

### 0-3. スクリプトプロパティを設定

1. GAS エディタ左サイドバーの **歯車アイコン「プロジェクトの設定」** をクリック
2. 画面下部 **「スクリプト プロパティ」** セクション → 「**スクリプト プロパティを追加**」
3. プロパティ名と値を入力 → 「**スクリプト プロパティを保存**」

### 0-4. WebApp としてデプロイする

1. GAS エディタ画面右上の青いボタン **「デプロイ」** → ドロップダウンで「**新しいデプロイ**」を選ぶ
2. 左側の歯車「**種類の選択**」 → 「**ウェブアプリ**」 を選ぶ
3. 右側のフォーム:
   - **説明**: 任意（例: `v1`）
   - **次のユーザーとして実行**: 「**自分**（あなたのメール）」
   - **アクセスできるユーザー**:
     - 受信用（A / A'）と read_proxy → 「**全員**」
     - admin_api → 「**全員**」（中で ID トークン検証するため OK）
4. 「**デプロイ**」を押す
5. 初回はアクセス権限の確認ダイアログが出る:
   - 「**アクセスを承認**」を押す
   - 自分の Google アカウントを選択
   - 「Google で確認されていません」と出たら「**詳細**」→ 「**安全ではないページに移動**」を押す
   - 「許可」を押す
6. デプロイ完了画面で「**ウェブアプリ URL**」（`https://script.google.com/macros/s/.../exec` の形式）が表示される → **コピーして控える**

### 0-5. デプロイ後にコードを修正したときの再デプロイ

1. 右上「デプロイ」 → 「**デプロイを管理**」
2. 既存デプロイの右の **鉛筆アイコン「編集」**
3. 「バージョン」プルダウンを「**新バージョン**」に変える
4. 「デプロイ」 → **URL は変わらないまま** 反映される

> **新しいデプロイにすると URL が変わる** ので、運用後は「デプロイを管理 → 編集 → 新バージョン」の流れを必ず使うこと。

### 既存の受信デプロイを更新する場合

無線ロガー・気象データ付きロガーの既存プロジェクトでは、保存先を指定している場合、
旧 `*_TARGET_SHEET` プロパティの値を `TARGET_SHEET` に設定してから更新します。
旧設定だけが残っていると `target_sheet_migration_required` を返し、別のタブへの誤書き込みを防ぎます。
保存先を指定していなければ、引き続き既定の `soil_sensor` に書き込みます。
PC シリアル受信の `PC_SERIAL_TARGET_SHEET` は変更不要です。

旧受信スクリプトを新しいファイルの内容で置き換えます。新旧の `doPost` を同じプロジェクトに併置しないでください。
[既存デプロイを更新](#0-5-デプロイ後にコードを修正したときの再デプロイ)すれば URL は変わらず、POST の項目名や既存シートの列順・見出しも変更不要です。

---

## A. 受信用 GAS（無線ロガー）

無線ロガーのデータ用スプレッドシート 1 つに対して、この設定を 1 回行います。

### A-1. ファイルを配置

0-1 〜 0-2 の手順で **データ用スプレッドシート** に紐付けて、`gas/wireless_logger_receiver.gs` を貼る。

### A-2. スクリプトプロパティ

0-3 の手順で以下を設定:

| キー | 値 | 必須 |
| --- | --- | --- |
| `INGEST_TOKEN` | 送信側と共有する任意のランダム文字列 | 必須 |
| `TARGET_SHEET` | 書き込み先シート名。デフォルト `soil_sensor` | 任意 |

### A-3. WebApp デプロイ

0-4 の手順でデプロイ → ウェブアプリ URL を控える。これを **送信側の POST 先 URL** にする。

### A-4. POST フォーマット

ウェブアプリ URL に `Content-Type: application/json` で送信します。

```json
{
  "token": "<INGEST_TOKEN>",
  "serialNumber": "sensor-001",
  "battery_v": 4.83,
  "temperature_c": 21.31,
  "vwc_pct": 0.0,
  "vwc_coco_pct": 0.1,
  "vwc_rock_pct": 0.1,
  "ec_bulk_dsm": 0.008,
  "ec_pore_dsm": 0,
  "ec_pore_coco_dsm": 65.5,
  "error_flag": 0,
  "rssi_dbm": -79
}
```

空のタブでは初回の書き込み時に見出し行を自動で作成します。
書き込まれる列（A〜M）: `Date / SerialNumber / Date from logger / Battery(V) / Temperature(degC) / VWC(%) / VWC Coconut Peat(%) / VWC Rock Wool(%) / EC bulk(dS/m) / EC pore(dS/m) / EC pore Coco(dS/m) / Error flag / WiFi RSI(dBm)`

---

## A'. 受信用 GAS（気象データ付きロガー）

気象データを付加するデータ用スプレッドシート 1 つに対して、この設定を 1 回行います。

### A'-1. ファイルを配置

0-1 〜 0-2 の手順で **データ用スプレッドシート** に紐付け、以下 2 ファイルを貼る:

- `gas/weather_logger_receiver.gs`
- `gas/amedas_fetcher.gs`

### A'-2. スクリプトプロパティ

| キー | 値 | 必須 |
| --- | --- | --- |
| `INGEST_TOKEN` | 送信側と共有するランダム文字列 | 必須 |
| `TARGET_SHEET` | 書き込み先シート名。デフォルト `soil_sensor` | 任意 |

### A'-3. WebApp デプロイ

0-4 の手順でデプロイ → URL を控え、送信側の POST 先に設定。

> POST 本文に `latitude` / `longitude` が含まれていれば AMeDAS から最寄り観測点の外気温・降水・日照を自動付与（AC/AD/AE 列）。
> 取得失敗時はそれらの列だけ空欄で書き込みは継続する。

書き込まれる列（A〜AE）は [SPEC §4.2](../SPEC.md#42-既存シートのヘッダー例) を参照。

---

## A''. 受信用 GAS（PC シリアルロガー / pc-serial）

PC にシリアル接続した土壌センサの測定値を受け取ります。
送信側は [soil-sensor-samples-python](https://github.com/murata-sensor/soil-sensor-samples-python) の
`examples/continuous_log.py --upload-url ...` です。

### A''-1. ファイルを配置

0-1 〜 0-2 の手順で **PC ロガー用のデータスプレッドシート** に紐付けて、`gas/pc_serial_receiver.gs` を貼る。

### A''-2. スクリプトプロパティ

| キー | 値 | 必須 |
| --- | --- | --- |
| `INGEST_TOKEN` | PC 側と共有する任意のランダム文字列 | 必須 |
| `PC_SERIAL_TARGET_SHEET` | 書き込み先シート名。デフォルト `soil_sensor` | 任意 |

### A''-3. WebApp デプロイ

0-4 の手順でデプロイ → ウェブアプリ URL を控える。これを PC 側で指定する。

```powershell
$env:SOIL_UPLOAD_TOKEN = "<INGEST_TOKEN>"
$product = Read-Host "接続するセンサーの型番（対応型番は送信スクリプトの --help を参照）"
python .\examples\continuous_log.py --product $product --port COM3 --address 1,2 `
    --interval 300 --out data.csv `
    --upload-url https://script.google.com/macros/s/XXXXX/exec
```

ヘッダ行（A〜J）は初回 POST 時に自動作成されます。

### A''-4. POST フォーマット

1 台分：

```json
{
  "token": "<INGEST_TOKEN>",
  "serialNumber": "24107928",
  "ts": "2026-07-31T14:30:00+09:00",
  "battery_v": 3.311,
  "temperature_c": 21.5,
  "vwc_pct": 45.2,
  "vwc_coco_pct": 44.1,
  "vwc_rock_pct": 43.8,
  "ec_bulk_dsm": 0.51,
  "ec_pore_dsm": 1.82,
  "ec_pore_coco_dsm": 1.75
}
```

同じバス上の複数台をまとめて送る場合（`continuous_log.py` はこちらを使います）：

```json
{ "token": "<INGEST_TOKEN>", "rows": [ { "serialNumber": "...", "...": 0 } ] }
```

センサの区別は `serialNumber` で行うため、1 本のバスの複数センサを 1 シートに
まとめられます（ダッシュボードでは自動的に別系列になります）。

書き込まれる列（A〜J）: `Date / SerialNumber / Battery(V) / Temperature(degC) / VWC(%) / VWC Coconut Peat(%) / VWC Rock Wool(%) / EC bulk(dS/m) / EC pore(dS/m) / EC pore Coco(dS/m)`

> **送信間隔の目安**: 1 POST ごとにフィルタ再作成が入るため 1〜2 秒かかります。
> GAS の無料枠（スクリプト実行時間 90 分/日）に収めるため、`--interval` は
> **5 分以上** を推奨します。

---

## B. Registry 用 GAS（admin_api と read_proxy は別プロジェクト）

両ファイルはそれぞれ `doPost` を定義するため、**同じ GAS プロジェクトに置かないでください**。
同じコードに異なるデプロイ名を付けても API は分離されません。

### B-1. ファイルを配置

1. `script.google.com` で管理 API 用と閲覧 API 用のスタンドアロンプロジェクトを別々に作る。
2. 管理 API 用には `gas/admin_api.gs` を配置する。
3. 閲覧 API 用には `gas/read_proxy.gs` を配置する。
   **両方のプロジェクト**に `gas/firebase_auth.gs` も追加する。
   ヘルパーを加えても管理・閲覧の API 本体は同じプロジェクトへまとめない。
4. それぞれに、次の Script Properties を登録する。

既存のスプレッドシートにバインドされた単独 API は、`REGISTRY_SPREADSHEET_ID` を省略して継続利用できます。

#### 既存プロジェクトに両方の API が入っている場合

既存プロジェクトを閲覧 Proxy 用として使い、管理 API 用のプロジェクトを1つ追加する方法で分離できます。
同じ Registry を使うため、分離のために新しいスプレッドシートを作る必要はありません。

まず既存コードと公開版番号を控え、新しい管理 API 用プロジェクトに更新済みの `gas/admin_api.gs` と `gas/firebase_auth.gs` を配置します。
次節の項目を設定して WebApp を配備し、`/exec` URL を控えます。この段階では既存の公開版・設定・接続先を変更しません。

その後、設定編集を止めて切り替えます。既存プロジェクトの API 本体を更新済み `gas/read_proxy.gs` に整理し、Firebase ヘルパーも配置して、
必要な Script Properties を確認して公開版を更新します。トリガーや別用途の処理が入っている場合は、削除・保存前に影響を確認してください。
GitHub Variables の管理 URL を新しい管理 API の URL にし、閲覧 URL も対応する Proxy の URL と照合して、Pages を更新します。
旧管理画面と新管理 API では保存方法が異なるため、GAS と画面の切り替え中は管理操作を再開しないでください。

### B-2. スクリプトプロパティ

| キー | 値 | 用途 |
| --- | --- | --- |
| `REGISTRY_SPREADSHEET_ID` | Registry スプレッドシートの ID | スタンドアロンの両 API で必須。実際の ID は公開リポジトリに保存しない |
| `ADMIN_ALLOWED_EMAILS` | `you@example.com,prof@example.com` | 管理 API だけに登録。対象者は `users` でも `role=admin`・`enabled=TRUE` が必要 |
| `FIREBASE_PROJECT_ID` | Firebase Web アプリの `projectId` | 両 API に必須 |
| `FIREBASE_API_KEY` | 同じ Firebase プロジェクトの API キー | 両 API に必須。GAS から利用できる制限設定のもの |

登録操作は **歯車 → プロジェクトの設定 → スクリプト プロパティ**。
Firebase の `projectId` と Web 用 `apiKey` は [Firebase コンソールで取得](03_pages_deploy.md#事前設定)する。
API キーにブラウザーのリファラー制限を付けている場合は GAS では使えないため、
同じプロジェクトでサーバー照会用キーを用意し、Identity Toolkit API のみに API 制限を設定する。
Firebase のトークン検証と、Registry の `users`・`acl`・管理者許可一覧による認可は別々に行う。

#### 従来認証から Firebase へ移行する場合

両 API のコードと Firebase ヘルパー・プロパティを準備し、[Pages の切替手順](03_pages_deploy.md#切替確認切り戻し)に従う。
旧 `AUTH_PROVIDER`・`GOOGLE_OAUTH_CLIENT_ID` は使用しない。旧トークンは拒否するため、利用停止中に GAS と Pages を揃えて反映する。

### B-3. admin_api を WebApp デプロイ

0-4 の手順でデプロイ → URL を **GitHub Variables の `VITE_GAS_ADMIN_URL`** に登録（[`03_pages_deploy.md`](03_pages_deploy.md) 手順 1）。

### B-4. read_proxy を WebApp デプロイ（必須）

Registry とすべてのデータソースの閲覧に必要です。

1. **閲覧 API 専用プロジェクト**で「デプロイ → 新しいデプロイ」
2. 「ウェブアプリ」を選び、実行を「自分」、アクセスを「全員」にする
3. デプロイ → URL を **GitHub Variables の `VITE_GAS_PROXY_URL`** に登録

> `read_proxy.gs` を実行するアカウント（あなた、または GAS オーナー）に、
> 対象データ用スプレッドシートが **Drive 上で「閲覧者」共有されている** 必要があります。
> 案件主に「`<GAS オーナーのメール>` だけに閲覧者共有してください」と依頼すれば OK。

更新時は「デプロイを管理 → 編集 → 新しいバージョン」で反映してください。
URL を変更した場合は GitHub Variables の変更と Pages の再ビルドも必要です。
古い脆弱な API デプロイはアーカイブしてください。保存しただけでは既存 `/exec` に反映されません。

列名で判定するダッシュボードを公開する前に、閲覧 API の `read_proxy.gs` と、
個人向け通知を使う場合は同じプロジェクトの `battery_notifications.gs` を同じリポジトリ版に更新してください。
`schemaType` 列なしで管理画面から保存する場合は、管理 API の `admin_api.gs` も更新します。

Proxy はヘッダーから認識した測定列だけを返します。許可するタブは主タブと `events`、および
`sources.allowedSheetNames` に JSON 配列（例: `["sensor_9am","sensor_2025"]`）で明示したタブです。
旧 `schemaType=remote-ftp` 行の `sensor_raw`・`sensor_9am` は従来どおり候補に含めます。
他ソースの主タブとして登録されたタブには、そのソースの ACL も適用されます。

**既存の Drive 共有はコード更新だけでは取り消せません。** Registry と実データの直接共有・
リンク共有・グループ共有・ウェブ公開を見直し、一般閲覧者が Google Sheets 側から生データを取得できない状態にしてください。
管理者と各 GAS 実行アカウントに必要な共有は維持します。

### B-5. 個人向けバッテリー通知を有効にする（任意）

**画面の警告表示**だけ使う場合は、**閲覧 Proxy のプロジェクト**で `read_proxy.gs` を更新し、`battery_notifications.gs` を追加して、B-4 の手順で既存の公開版を更新します。
利用者がダッシュボードの「通知設定」で保存したしきい値に対して警告を表示します。バッテリーの下限に加え、対象の測定列があるデータソースでは VWC（一般土壌・ココピート・ロックウール）、EC（Bulk・間隙水・ココピート間隙水）、土壌温度の上限・下限をそれぞれ設定できます。トリガーや Firebase の追加設定は不要です。画面表示のみの場合は、旧個人通知用の `processBatteryNotifications` トリガーがあれば停止します。

バッテリー電圧と残量の両方を記録する場合は、「バッテリーの測定項目」から電圧（V）または残量（%）を選びます。未設定なら電圧が最初に表示されます。既存のしきい値は保存した単位のままです。切り替える場合は、新しい単位でしきい値を入力して保存します。単位選択を反映するには、閲覧用 GAS の `battery_notifications.gs` を更新してから Web を公開します。

データソースの共通しきい値と機器別のしきい値は、ログイン中の利用者ごとに閲覧 Proxy の Script Properties に保存されます。測定用スプレッドシートへの列追加は不要です。
既存環境に測定項目の通知を追加するには、閲覧 Proxy の公開版を更新し、Pages を再ビルド・公開します。既存のバッテリー設定と Web プッシュ登録はそのまま使えます。設定済みの時間トリガーは作り直しません。

ローカル開発サーバーも `VITE_GAS_PROXY_URL` の公開版 `/exec` に接続します。「接続先の閲覧 Proxy はバッテリー通知に対応していません」と表示された場合は、接続先が旧版のままでないか、上記 2 ファイルを追加・更新した版をデプロイ済みかを確認してください。ブラウザーの通知許可や Firebase の設定だけではこの表示は変わりません。

**Web プッシュ配信**も使う場合は、次の設定を追加します。

1. [Pages 側の Web プッシュ設定](03_pages_deploy.md#web-プッシュ任意)と同じ Firebase プロジェクトで、Google Cloud の **Firebase Cloud Messaging API** と **FCM Registration API** を有効にします。Firebase コンソールで **Web Push 証明書**の公開鍵を発行します。
2. 閲覧 Proxy を [Firebase と同じ標準 Google Cloud プロジェクト](https://developers.google.com/apps-script/guides/cloud-platform-projects#use_a_different_standard_project)に関連付けます。WebApp の実行者と時間トリガーの実行者には、同プロジェクトで `cloudmessaging.messages.create` を含む権限（例: **Firebase Cloud Messaging API 管理者**）が必要です。Cloud プロジェクトの切り替え後は再承認が必要になります。
3. 閲覧 Proxy の Script Properties に `BATTERY_PUSH_PROJECT_ID` を追加し、Pages の `VITE_FIREBASE_PROJECT_ID` と同じ **プロジェクト ID** を入れます。GAS のプロジェクト設定で `appsscript.json` を表示し、マニフェストの `oauthScopes` に FCM のスコープを加えます。マニフェストに未指定の場合、現在の閲覧 API と Web プッシュに必要なスコープは以下です。

   ```json
   "oauthScopes": [
     "https://www.googleapis.com/auth/spreadsheets",
     "https://www.googleapis.com/auth/script.external_request",
     "https://www.googleapis.com/auth/firebase.messaging"
   ]
   ```

4. 閲覧 Proxy の公開版を更新し、スプレッドシート読み取りと FCM 呼び出しを承認します。同じアカウントで時間主導型トリガー `processBatteryNotifications` を 1 つ登録します（例: 15 分おき）。既に個人通知用の同名トリガーがある場合は重複登録せず、再承認後に動作を確認します。
5. Pages を再ビルドし、閲覧者として測定値が記録されたデータソースを選びます。「通知設定」でしきい値を保存し、「この端末にプッシュ通知を送る」で許可します。「テスト通知を送る」で端末に表示されることを確認し、対象機器のしきい値超過・下回りと復旧も確認します。

「テスト通知を送る」だけなら、しきい値の保存や時間トリガーは不要です。端末登録後すぐに試せます。

通知はメールを送らないため、個人通知用だった `BATTERY_ALERT_DASHBOARD_URL` は不要です。
判定対象は Registry の `sources.sheetName` に登録した通常の記録タブです。測定データ・メールアドレスはプッシュの本文に載せません。送信失敗時は Apps Script の実行ログとダッシュボードの送信結果を確認してください。

---

## C. 旧 FTP アラートの停止（alert_mailer）

旧 FTP 取り込みは終了し、新規アラートは生成しません。既存の GAS トリガーはリポジトリ更新だけでは停止しないため、
FTP 専用の `processNewAlerts` を管理画面で停止し、不要な `ALERT_TO` を整理してください。
過去のアラートには宛先や設備を識別できる情報が残り得ます。既存ログや `alerts` シートの共有と保持期間を確認してください。
この手順は、閲覧 Proxy の個人向け測定値通知には影響しません。

---

## クォータ・制限事項

- GAS UrlFetchApp: 20,000 calls/day（個人アカウント）
- スクリプト実行時間: 1 回 6 分
- 受信処理 / AMeDAS 解決は数秒で完了するので通常は問題なし
- AMeDAS テーブルは CacheService に 6 時間キャッシュしているので毎回フェッチしない

---

## トラブルシューティング

### 「承認が必要です」とエラーになる

→ 0-4 手順 5 の権限承認をやっていない。GAS エディタで任意の関数を一度 ▶ 実行して承認ダイアログを通す。

### `Unauthorized` で 401 が返る（受信用）

→ POST 本文の `token` がスクリプトプロパティの `INGEST_TOKEN` と一致していない。

### admin_api の書き込みが `403` になる

→ ログイン中のメールが `ADMIN_ALLOWED_EMAILS` に入っていない、または `users.role` が `admin` でない。

### proxy 経由で `403`

→ GAS オーナーのアカウントに、対象スプレッドシートが Drive 共有されていない。

### URL を控え忘れた

→ 「デプロイ → デプロイを管理」で既存デプロイを開けば URL を確認できる。
