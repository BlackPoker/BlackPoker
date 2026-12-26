# GitHub環境設定

## ブランチの役割

| ブランチ | 役割 |
| --- | --- |
| `develop` | 開発用のデフォルトブランチ。通常のPRの向き先。 |
| `master` | レビューと検証を経た最新正式版。 |
| `6th`、`7th`、`8th`、`9th` など | 世代ごとの公式ルール。 |
| 作業ブランチ | Issue単位の開発と確認。 |
| `gh-pages` | GitHub Pagesの生成物。公開元はルート。 |

正式リリースタグ `vX.Y.Z` は正式版のコミットを指す固定参照です。

## refresh_docs

アクションリストと公式ルールのHTML/PDF生成、および公式ルール・検証済みSimulator確認サイト (`playtest/`) の公開を担当します。毎日4:00 (日本時間) の定期実行は、デフォルトが `develop` になった後に開発版公式ルールのみを更新します（Simulatorのテスト・ビルドは実行しません）。`tools/core-rule-kit/` 配下の変更が `develop` に入ったときも、自動で起動して同じ公開を行います。公開が終わる前に `develop` が進むと中止になり、次の公開で反映します。作業・世代ブランチは手動実行でき、`deploy_scope`（`docs-only` [既定] / `full` / `simulator-only`）で公開対象を選択します。`master` 向けPRは公開せずにビルドします。安定版の公開は、現在の `master` のSHAを指す正式タグを `tags` に指定した手動実行で行います。

手動 `full` / `simulator-only` 実行時は、`verify_simulator` が同一リポジトリ・同一ブランチ・同一SHAで生成し保持期間内の検証済みArtifactのみを解決・SHA-256検証して公開します（対象SHAの検証済みArtifactが未存在または期限切れの場合、`simulator-only` は失敗停止し、`full` は公式ルールのみ公開してSimulator公開を保留します）。公開ジョブは生成物を確認し、対象の公開先だけを更新します。更新前に `gh-pages` の先端を取得し、他の公開が先に反映された場合は新しい先端に対象の生成物を適用し直します。ビルドや整合性検証に失敗すると公開は行われません。ブランチ先端が生成後に進んだ場合は古い成果物の公開を中止します。

## verify_simulator

Simulatorの依存関係導入、全件テスト（想定外SKIP検査を含む）、`playable:check`、`compare:rules-vnext`、`scenario:rules-vnext`、TypeScript・Viteビルド、および整合性マニフェスト (`verification-manifest.json`) を含むArtifact生成を担当します。`master`・`gh-pages`・`[0-9]*th` 以外のブランチへのSimulator関連push、`develop`/`master` 向けSimulator関連PR（仮想マージコミットを検証のみ・非公開）、および手動実行（`publish` 入力で検証後の自動公開有無を選択）で起動します。push時および手動 `publish: true` 時は、検証成功後に再利用可能ワークフローとして `refresh_docs` を呼び出し、同一run内の検証済みArtifactを `playtest/` へ公開します（`master` と `[0-9]*th` 世代サイトへのSimulator公開は禁止されています）。

なお、PR時の品質検証では `actions/checkout` がチェックアウトした仮想マージコミットのSHA（`git rev-parse HEAD`）を `commitSha`・`checkedOutSha`・`VITE_BUILD_SHA`・`build-sha.txt` として記録し、PR元の `headSha`・`baseSha`・PR番号は別メタデータとして記録します。Artifact名は公開用（`verified-simulator-<SHA>`）とPR検証用（`verified-simulator-pr-<番号>-merge-<checkoutSHA>`）で区別し、PR由来Artifactの公開は禁止しています。

### 運用上の注意（公開SHA・Artifact保持期間）

- **公式ルールのみの更新とSimulatorの公開SHA**: 公式ルール文書やアクション定義だけを変更して `refresh_docs` を実行した場合、Simulatorは更新されないため、`playtest/build-sha.txt` のSHAは変わりません。
- **公式ルールとSimulatorの公開SHAの差異**: 公式ルールの `build-sha.txt` と Simulator側の `playtest/build-sha.txt` が異なるCommit SHAを指すこと自体は、両者を個別のワークフローで検証・公開する運用上の正常な状態です。
- **Artifactの保持期間**: `verify_simulator` が生成する検証済みSimulator Artifactの保持期間は **7日間** です。
- **期限切れと既存公開サイトの保護**: Artifactの保持期限が切れても、既に `gh-pages` へ公開されている確認サイト（`playtest/`）が削除・巻き戻しされることはありません。
- **期限切れ後のSimulator再公開**: 保持期限切れ後に同一または最新コミットのSimulatorを再度公開したい場合は、先に `verify_simulator` を再実行して検証済みArtifactを再生成した上で公開する必要があります。
- **責務の境界**: `refresh_docs` ではSimulatorのテスト（`npm test` 等）およびビルド（`npm run build`）を一切実行しません。

## verify_publish_tools

`tools/dev/` 配下の公開・Artifact連携スクリプト（`publish-docs.sh`, `publish-playtest.sh`, `verify-simulator-artifact.py`, `resolve-simulator-artifact.py` 等）や公開ワークフローを変更した際に、隔離テスト（`tools/dev/tests/*.tests.sh`）を継続実行して検証するワークフローです。公式ルールの定時公開やSimulatorの通常更新時には起動しません。

### 公開先

- 安定版は [HTML](https://blackpoker.github.io/BlackPoker/master/) と [PDF](https://blackpoker.github.io/BlackPoker/master/blackpoker.pdf) を提供します。
- 開発版は [HTML](https://blackpoker.github.io/BlackPoker/develop/) と [PDF](https://blackpoker.github.io/BlackPoker/develop/blackpoker.pdf) を提供します。
- 世代別と単一階層の作業ブランチは従来のパスを使います。既存の `BlackPoker/<名前>` も維持します。その他の階層付きブランチは `_branches/<ブランチ名のSHA-256>/` に公開します。公開先は `python tools/dev/docs-target.py refs/heads/<ブランチ>` で確認できます。
- ルールサイトの更新では、同じ公開先の `playtest/` と `tutorial/` を保持します。両機能の既存PRの移行と公式ルールサイトへの統合は [#662](https://github.com/BlackPoker/BlackPoker/issues/662) で追跡します。
- 新しい公開物と生成元SHAの対応は、対象ディレクトリの `build-sha.txt` と Actions の実行履歴で確認します。

## リリース手順

1. `develop` から今回リリースする変更を選び、対象世代ブランチ向けのPRにまとめます。新版の場合は、採用するソースから世代ブランチを準備します。`tools/actionlist/original/version.json` の版と日付、変更履歴RSTとその一覧を更新します。
2. 世代側の候補をビルドし、HTML、PDF、アクションリスト、版の表示、リンクを確認します。Simulator・Tutorialの公開範囲に変更があれば関連する検証も実施します。
3. 検証済みの世代の内容を昇格用PRで `master` に反映します。公式ルールとアクション定義のツリーを世代側と照合し、ブランチ固有の運用ファイルの差分を確認します。レビューと必須チェックの成功を確認してからマージします。マージ後は `master` と対象世代ブランチのリリース対象ファイルを照合し、`master` だけにある採用対象の差分は世代ブランチ向けPRで反映します。差分がなければ照合結果を記録します。
4. マージ後の `master` の正確なSHAに新しい `vX.Y.Z` タグを付けます。既存タグは移動しません。Actionsの `refresh_docs` を `master`、`tags=vX.Y.Z` で手動実行し、対象世代ブランチからも手動実行します。対象世代ブランチはリリースIssueに明記し、`version.json` の `target_ver` と照合します。2026-11-23時点の最新世代ブランチは `9th` です。公開先は `conf.py` の版数表示ではなく、実行時のブランチrefを `tools/dev/docs-target.py` に渡した結果で決まります。
5. `master` と対象世代ブランチそれぞれのActions成功とPagesへの反映を確認し、両サイトのHTML/PDF、変更履歴、アクションリストのリンク、生成元SHAとActions runのURLを記録します。反映後にGitHub Releaseの案内を公開します。

作業の記録は [リリースIssue](../.github/ISSUE_TEMPLATE/release-task.md) のチェック項目を使います。Codex / Antigravityでの段階別の確認と承認境界は [リリース用手順](release-ai-dlc.md) を参照してください。

## 初回の切替

1. `master`、対象世代、`gh-pages` の先端と保護設定、公開物、未完了PRを記録し、保全用の固定参照を用意します。未完了の開発PRの移行先を事前に確認します。
2. 現行 `master` の開発履歴を保持する `develop` を用意し、公開workflowと運用文書の変更は `develop` 向けのPRで反映します。昇格候補のツリーは検証済みの第9版を基礎に作り、公開処理など必要な運用ファイルを選んで載せます。現行 `master` を親に持つ昇格PRを使い、ソースと定義に未採用の変更が混ざっていないことを照合します。
3. 開発版を確認し、`develop` をデフォルトに切り替えます。通常開発の必須チェックと既存PRの向き先を確認します。旧定期実行の完了を確認してから、安定版更新へ進みます。
4. `master` へのPRとレビューを必須にし、強制更新・削除を禁止します。安定版公開を許可するタグの作成権限を管理します。昇格PRのビルドを確認し、切替対象とロールバック点を記録してから安定版を公開します。
5. `master` と `develop` のHTML/PDF、世代別URL、既存確認サイト、`playtest/`、`tutorial/` を確認します。既存の配信workflowが期待どおり起動することを確認します。

## 復旧

公開前に失敗した場合は、失敗した段階で作業を止めます。既に設定を切り替えた場合は、変更したデフォルトブランチ・保護設定・PRの向き先を記録と照合し、必要な設定を戻します。

公開後に問題が分かった場合は、前回の正常な `gh-pages` のSHAから問題のある公開先だけを復元し、通常の追加コミットで反映します。同時に他の公開先の差分が含まれていないことを確認します。安定版ソースの修正が必要な場合は `master` 向けPRで修正し、検証済みSHAに新しい正式タグを付け直します。既存タグと履歴は保持します。
