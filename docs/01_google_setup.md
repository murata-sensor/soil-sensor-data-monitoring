# 01. Google 側セットアップ（Registry / データ用 Spreadsheet）

> **前提**: Google アカウントと GitHub リポジトリを用意する。

Firebase Authentication の準備と Google ログインの有効化は
[Pages の Firebase 設定](03_pages_deploy.md#firebase-authentication必須)に従います。
シートの閲覧は GAS 経由です。ブラウザーの Sheets API 用 OAuth クライアントや、
旧 FTP 取り込み用のサービスアカウント鍵は作成しません。

## 0. アクセス制御の考え方

1. Firebase は Google アカウントで本人を確認します。Registry の `users` に
   `enabled=TRUE` で登録した人だけが API を利用できます。
2. `viewer` にどのデータソースを見せるかは、Registry の `acl` で個別に許可します。
   `admin` はすべての有効なソースを閲覧できます。管理 API で設定を書き換える場合は、
   GAS の `ADMIN_ALLOWED_EMAILS` にも登録します。

例えば `bob@example.com` を `viewer` として有効化し、`acl` で `src-001` の `read` を許可すると、
Bob は `src-001` だけをアプリで閲覧できます。`users` の登録だけでは測定値を閲覧できません。

一般閲覧者にはシートを直接共有しません。閲覧 GAS の実行者に必要な読み取り権限を付け、
利用者ごとの許可は `users` と `acl` で設定します。

## 1. Registry スプレッドシートを作成する

Registry は「どのデータソースがあるか」「誰が何を見られるか」を管理するための表です。
センサーの測定値は別のシートに保存します。

### 1-1. 空のスプレッドシートを作成する

1. [Google Sheets](https://sheets.google.com) を開き、「空白のスプレッドシート」を選びます。
2. `SoilSensorRegistry` のような名前を設定します。地名・顧客名は付けないでください。

### 1-2. タブを作成する

既定のタブを `sources` に改名し、`users`、`acl`、`theme`、`layouts` を追加します。

### 1-3. 各タブの 1 行目にヘッダを入力する

下表のヘッダを各タブの A1 へ貼り付け、「データ → テキストを列に分割」でカンマを指定すると入力できます。

| タブ | A1 から順に入力するヘッダ |
| --- | --- |
| `sources` | `sourceId,displayName,schemaType,spreadsheetId,sheetName,headerRow,tz,accessMode,enabled,notes` |
| `users` | `email,role,enabled` |
| `acl` | `email,sourceId,permission` |
| `theme` | `themeId,json` |
| `layouts` | `sourceId,config,year`（`year` は任意） |

| `sources` の列 | 値の例 | 意味 |
| --- | --- | --- |
| `sourceId` | `src-001` | 内部 ID。英数字とハイフンを使う |
| `displayName` | `A 棟 M5Stack` | ダッシュボードの表示名 |
| `schemaType` | `m5stack` / `mechatrax` / `pc-serial` / `remote-ftp` | データ形式。`remote-ftp` は取り込み済みデータの閲覧用 |
| `spreadsheetId` | `1abcDEF...xyz` | 実データ用スプレッドシートの ID |
| `sheetName` | `soil_sensor` | データが入っているタブ名 |
| `headerRow` | `1` | ヘッダの行番号 |
| `tz` | `Asia/Tokyo` | タイムゾーン |
| `accessMode` | `proxy` | 旧行の `direct` も Proxy 経由で読む |
| `enabled` | `TRUE` | `FALSE` で一覧から除外する |
| `notes` | 任意 | 管理用のメモ |

`users` にはメールアドレス、`admin` または `viewer`、有効状態を入力します。
`acl` はメールアドレスと `sourceId` の組ごとに `permission=read` を入力します。
`sourceId=*` は全ソースを許可するため、必要な場合だけ使ってください。
`theme` と `layouts` には最初はデータ行がなくても構いません。
設定例やカスタムレイアウトは [管理者ガイド](05_admin_guide.md) を参照してください。

### 1-4. Registry スプレッドシートの ID を控える

シート URL の `/d/` と `/edit` の間が ID です。リポジトリには記録せず、
[管理・閲覧 GAS の Script Properties](04_gas_setup.md#b-2-スクリプトプロパティ)
の `REGISTRY_SPREADSHEET_ID` に設定します。ブラウザー向けのビルド変数には設定しません。

### 1-5. データ用スプレッドシートを準備する

- **M5Stack / Mechatrax / PC シリアルの新規案件**: データ用シートを作り、
  [GAS の受信 API](04_gas_setup.md) を配置します。
- **既存案件**: 現在のデータ用シートを使えます。取り込み済みの FTP データも同様に閲覧できますが、新規 FTP 取り込みは行いません。

データ用シートの ID とタブ名を Registry の `sources` に登録します。
閲覧用 GAS の実行者には必要なシートのみ「閲覧者」共有し、照会だけを行う利用者には直接共有しません。
既存のリンク・グループ共有やウェブ公開にも注意してください。

## チェックリスト

- [ ] Registry を作成し、5 つのタブとヘッダを用意した
- [ ] 管理・閲覧 GAS に Registry の ID を設定した
- [ ] データ用シートを `sources` に登録し、閲覧 GAS に必要な権限を付けた
- [ ] Registry とデータ用シートは一般閲覧者に直接共有されていない
- [ ] [Firebase の事前設定](03_pages_deploy.md#事前設定)で Web アプリ・Google ログイン・承認済みドメインを設定した
- [ ] [GitHub Variables](03_pages_deploy.md#1-variables-を登録する)に Firebase と閲覧 Proxy の値を登録した

次のステップ → [GAS セットアップ](04_gas_setup.md)
