# コアルールキットWeb

Node.js 22.12以降とnpmを使用します。このディレクトリで `npm ci`、`npm run dev` を実行し、表示されたURLの `/BlackPoker/local/core-rule-kit/` を開きます。検証は `npm run check`、`npm test`、`npm run build` です。`dist/` に各ページのHTMLが生成されます。

Astroが静的HTMLを生成し、絞り込みとケース再生だけをブラウザーのTypeScriptで動かします。この2機能はDOM操作で完結するためReactの実行環境は追加していません。

## ケースと版数の更新

`src/data/cases/` に既存JSONと同じ形式でケースを追加します。idは固定URL、relatedは他のケースのid、actionsは使用する公式アクション名です。各stepにターン・チャンス・フォーカス、上から順のステージ、カード状態、操作と理由をすべて記録します。先頭ステップで前提を示し、末尾で結果を示します。表示文は日本語で、個別のUI追加は不要です。公式ルールとアクション定義で照合した版のみverifiedRuleに記載します。

Webの版数・発行日は `tools/actionlist/original/version.json` から取得します。物理キットは `src/data/kits.json` に製品ごとの固定id、製品版数、対象ルール版、対応状況、条件や差分を記録します。旧版の行とidを保持すると対応表の直接リンクを継続できます。製品版数や写真が確認できるまでは未確認とします。変更はGit履歴で追跡できます。

## 公開

`KIT_BASE` に末尾が `/core-rule-kit/` の公開パスを設定してビルドします。PRでは既存のverify_publish_toolsで型、データ、ビルドを検証します。refresh_docsの公式ルールビルドで同じSHAの成果物にキットを同梱し、既存の排他制御・リリース照合で公開します。キット単独で同期する操作はありません。Issueブランチ確認はdocs-only、正式版は既存のmaster公開手順を使用します。Simulatorのリンクは開発版を明示します。
