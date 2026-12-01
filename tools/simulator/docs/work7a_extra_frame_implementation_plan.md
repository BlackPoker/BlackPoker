# BlackPoker Simulator 作業7A：エクストラフレーム実装ロードマップ・テスト戦略書（SIM-01〜SIM-15）

- **作業番号 / 対象 Issue**: 作業7A / [BlackPoker/BlackPoker#691](https://github.com/BlackPoker/BlackPoker/issues/691)（親 Issue: [#690](https://github.com/BlackPoker/BlackPoker/issues/690)／前工程: [#551](https://github.com/BlackPoker/BlackPoker/issues/551) 初期開発完了・[#689](https://github.com/BlackPoker/BlackPoker/issues/689) 共通開発手順整備完了）
- **開発基点**: `develop`（`e20340eae9ff94e60bb221b4e1d900c3f3dae326`、PR [#688](https://github.com/BlackPoker/BlackPoker/pull/688)・PR [#693](https://github.com/BlackPoker/BlackPoker/pull/693) 統合済み）
- **役割分担**: 本書は親 Issue `#690` 配下の **`SIM-01`〜`SIM-15` の実装計画・責務・受入条件・依存関係・変更競合・検証方法・実装順序** を管理する。`Q-001`〜`Q-014` の確定裁定内容および未確定事項の詳細は [`work7a_extra_frame_rule_questions.md`](./work7a_extra_frame_rule_questions.md) を正本として参照すること（複数資料での裁定重複管理を禁止する）。
- **識別番号の扱い**: **`SIM-01`〜`SIM-15` は設計上の識別番号** であり、実際の GitHub Issue 番号ではない。本資料の完了後、依存関係と優先度に従って必要な Issue から `#690` の Sub-issues として順次起票する（一括起票しない）。
- **関連資料**:
  - アーキテクチャ設計書: [`work7a_extra_frame_architecture.md`](./work7a_extra_frame_architecture.md)
  - 全切札・全アクション棚卸し: [`work7a_extra_frame_inventory.md`](./work7a_extra_frame_inventory.md)
  - 公式ルール仕様確認・裁定確定台帳: [`work7a_extra_frame_rule_questions.md`](./work7a_extra_frame_rule_questions.md)

---

## 1. 依存関係管理・変更競合・旧設計からの変更理由

### 1.1 依存関係・競合の 4 区分管理

本ロードマップでは以下 4 種類を明確に区別し、不要な全面直列化を避けつつ安全な並行開発を実現する：

1. **技術的な実装依存（第1.2節 Mermaid 図・第2節「先行依存」の正本）**: 先行 Issue の DSL・API・データ構造なしに実装・単体検証が成立しない依存。
2. **未確定裁定への依存**:
   - `U-01`（`Q-008` 単体抽出後の残存カード未合致ケース・状態/付与効果継承）→ **`SIM-08`**, **`SIM-14`** の計画段階で確認（`SIM-01`〜`SIM-07`・`SIM-09`〜`SIM-13` は阻害しない）。
   - `U-02`（`Q-013` 巨人再チャージ・間接組合せ・複数巨人義務）→ **`SIM-14`** の計画段階で確認。
3. **先行 Issue の `develop` マージ待ち**: 本資料（`#691`）の `develop` マージ完了が `SIM-01` 着手の前提。また原則として技術的先行 Issue の PR が `develop` へマージされた後に後続 Issue の専用 worktree を最新 `develop` から作成する（`dev-notes/ai-dlc.md` 準拠）。
4. **共通変更ファイルによる競合リスク（第1.4節 変更競合マトリクス）**: 技術的に並行開発可能な Issue 同士（例：`SIM-03`〜`SIM-07`、あるいは別作業 [#692](https://github.com/BlackPoker/BlackPoker/issues/692)）が同じファイルを編集する場合のリベース・差分追従管理。

### 1.2 技術的依存関係フローチャート（SSOT：第2節表と 100% 一致・循環依存ゼロ）

```mermaid
flowchart TD
    B691["#691: 作業7A設計資料最新化 (本資料)"] --> SIM01["SIM-01 (旧7B-1): 切札状態・保存則・情報公開・G-11バッチ墓地"]
    SIM01 --> SIM02["SIM-02 (旧7B-2): 切札評価M1・未割当切札・常在基盤M8"]

    SIM02 --> SIM03["SIM-03 (旧7B-3): エクストラSetup・順次初期公開M2"]
    SIM02 --> SIM04["SIM-04 (旧7B-4a): keyUnit・$C・動的ラベルM3"]
    SIM02 --> SIM05["SIM-05 (旧7B-4b): 誘発拡張・即時誘発途中中断M5"]
    SIM02 --> SIM06["SIM-06 (旧7B-4c): 生成経緯回数制限・サブリクエスト・ステージ選択M6a"]
    SIM02 --> SIM07["SIM-07 (旧7B-4d): 非公開確認・カード順序・盤面操作M6b"]
    SIM02 --> SIM09["SIM-09 (旧7C-C1): 汎用切札4・革命・要塞・クローズ"]
    SIM02 --> SIM10["SIM-10 (旧7C-C2): activeComponent直結12アクション"]

    SIM04 --> SIM08["SIM-08 (旧7B-4e): 2枚組特殊兵士・全領域探索・単体抽出M4"]
    SIM05 --> SIM08
    SIM06 --> SIM08
    SIM07 --> SIM08

    SIM04 --> SIM11["SIM-11 (旧7C-C3): keyUnit連動5アクション"]
    SIM10 --> SIM11

    SIM05 --> SIM12["SIM-12 (旧7C-C4): エンド即時誘発・破棄誘発・複合盤面9アクション"]
    SIM07 --> SIM12
    SIM09 --> SIM12
    SIM10 --> SIM12
    SIM11 --> SIM12

    SIM06 --> SIM13["SIM-13 (旧7C-C5): 援軍・追撃・救済・修繕・ドレイン5アクション"]
    SIM07 --> SIM13
    SIM09 --> SIM13

    SIM08 --> SIM14["SIM-14 (旧7C-C6): 特殊兵士6体・Jack/King 20アクション"]
    SIM09 --> SIM14

    SIM03 --> SIM15["SIM-15 (旧7D): mast-extra統合・UI・全層E2E・公開"]
    SIM09 --> SIM15
    SIM10 --> SIM15
    SIM11 --> SIM15
    SIM12 --> SIM15
    SIM13 --> SIM15
    SIM14 --> SIM15
```

### 1.3 旧依存関係からの変更理由（根拠の明記）

| 変更対象 | 旧案の依存関係 | 新ロードマップの依存関係 | 変更理由と実コード・仕様上の根拠 |
|---|---|---|---|
| **`SIM-05` と `SIM-09`** | （要確認：C1 は 7B-2 直結＋`要塞`/`革命` 再接続） | **`SIM-09` は `SIM-05` に依存しない**（`SIM-02` のみ依存） | `examples/fortress.yaml`（`action.counterattack`: `event: cardMoved`）および `revolution.yaml`（`action.revolutionDraw`: `event: actionResolved`）は現行の `TriggerResolver` と `SIM-02` の `unitCondition` 接続のみで動作し、`SIM-05` が新設する `requestCreated` / `cardsDiscarded` / `unitMovedToGrave` / 即時誘発途中中断を必要としないため。ただし双方が `TriggerResolver` 等に触れる場合の競合観点は第1.4節で別管理する。 |
| **`SIM-10 → SIM-11`** | `7B-4 (M3)` → `7C-C3`（`C2` からの依存記載あり） | **`SIM-04, SIM-10 → SIM-11`**（維持） | `C3` で追加する `slash`, `allure`, `negotiate`, `switch` は、`SIM-10`（`C2`）で先に作成する表切札コンポーネント `trump.s2`, `trump.h3`, `trump.d3`, `trump.c4`（`quickSoldierSummon*` 側）へ `grantLabel` と固有アクションを追加する関係にあり、`SIM-10` マージ後に進めるのが定義競合なく安全。 |
| **`SIM-09 → SIM-12`** | `7B-4 (M5, M6), C1` → `C4` | **`SIM-05, SIM-07, SIM-09, SIM-10, SIM-11 → SIM-12`**（維持・精緻化） | `C4` は `休戦`・`リセット` での裏切札復帰（`SIM-09` `secretTrump`）、`幻影`（`SIM-11` 先行の `trump.h7` へ誘発追記）、`充足`（`SIM-10` 先行の `trump.d9` へ誘発追記）を必要とするため。 |
| **`SIM-13`（旧 `C5`）の依存** | `7B-4 (M6), C2` → `C5` | **`SIM-06, SIM-07, SIM-09 → SIM-13`**（`SIM-10` を外し `SIM-09` へ変更） | 調査の結果、`C5` の 5 切札（`♠3, ♡2, ♡5, ♡8, ♢8`）はいずれも `C2`（`SIM-10`）で追加する切札コンポーネント・アクションを一切使用せず、既存 `setAllUnitState`・`dealDamage` と `SIM-06`/`SIM-07` 基盤のみで成立する。一方、`♡5 追撃` は効果で自分の切札を裏切札化する（`setTrumpFace(down)` → `trump.secretTrump`）ため、`secretTrump` を整備する **`SIM-09` への依存** へ変更する方が仕様と正確に一致する。 |
| **`SIM-14`（旧 `C6`）の依存** | `7B-4 (M4,M5,M6), C1〜C4` → `C6` | **`SIM-08, SIM-09 → SIM-14`**（過剰直列を解消） | `C6` の特殊兵士 6 体（Jack 4＋King 2）は専用の切札・キャラクター定義であり、`C2`・`C3`・`C4` の切札定義へ追記しない。技術的依存は `M4` 2枚組・全領域探索基盤（`SIM-08`）と `secretTrump` / `character.giant` 統合起点（`SIM-09`）のみである。`暴動` や `誘惑`/`幻影` との横断的な結合検証は統合フェーズ **`SIM-15`** に集約し、開発上の不要な直列化を避ける。 |

### 1.4 並行開発可能性と変更競合マトリクス（[#692](https://github.com/BlackPoker/BlackPoker/issues/692) 含む）

| 並行可能グループ | 共通して変更し得るファイル / モジュール | 競合リスクと調整ルール |
|---|---|---|
| **`SIM-03` 〜 `SIM-07`（共通基盤群）** | `RulePackage.ts`, `LegalPatternGenerator.ts`, `ActionRequestValidator.ts`, `CommandRegistry.ts`, `commandHandlers.ts`, `GameSession.ts`, `GameSessionSnapshotCodec.ts` | いずれも技術的には `SIM-02` 後から並行着手可能だが、Core 中核ファイルでのコンフリクトを避けるため、**先行 PR マージ後に後続 worktree へ最新 `develop` を追従・再検証** する。特に **`SIM-05`（`TriggerProcessingCoordinator` / `GameSession` / `CommandRegistry`）** は影響範囲が広いため単独設計レビューを先行させる。 |
| **`SIM-05` / `SIM-06` と [#692](https://github.com/BlackPoker/BlackPoker/issues/692)（コアフローデバッガー）** | `GameSession.ts`, `TriggerProcessingCoordinator.ts`, `CommandRegistry.ts`, `CoreBattlePlaytest.tsx` | `#692` は `#691` の前提ではないが、コアフローの停止点・継続状態追跡において `SIM-05`（即時誘発途中中断再開）・`SIM-06`（サブリクエスト）・`SIM-15`（UI統合）と同じ Core/UI ファイルに触れる可能性があるため、双方の設計レビュー時に変更境界を確認する（`#692` 自体の設計・実装は別 Issue で扱う）。 |
| **`SIM-09` と `SIM-10`** | `src/data/rules-vnext/` 配下の新規/既存 YAML、`RulePackageSelector.ts` | 別ファイル配置にすれば技術依存・変更競合ともに小さく、**高い並行性で同時進行可能**。 |
| **`SIM-13` と `SIM-14`** | `src/data/rules-vnext/` 配下の新規 YAML（C5 vs C6） | C5 と C6 で切札が完全に分離しているため、`SIM-08` + `SIM-09` 完了後は **並行開発可能**。 |

### 1.5 公式ルール Issue との依存関係・開発区分整理（`SIM-01`〜`SIM-15`）

公式ルール側の修正が未完了のものを含むため、本計画では **①公式ルール修正待ち不要の共通基盤**、**②作者裁定確定済みだが公式ルール原本への反映（該当 Issue/PR の `develop` マージ）を実装開始条件／同期条件として待つ機能**、**③作者裁定自体の一部未確定を含む機能（`U-01`/`U-02`）**、**④第10版定義統合（`#675`/`#678`）待ち不要** の 4 観点を明確に区別する。

1. **基本原則（公式先行方針の尊重と共通基盤開発の非停止）**:
   - **`#671`・`#672`・`#673`** には「公式ルール側を先行し、修正・確定後に `#551`（Simulator）へ引き継ぐ／先行実装しない」方針が明記されているため、対象機能の本番実装には **該当公式ルール Issue の修正 PR が `develop` へマージされていること** を実装開始条件（`#672` の `SIM-02` では公式定義同期点）とする。同様に **`#644`・`#674`・`#634`・`#677`（PR `#683`）** の公式反映待ちも関係機能へ明示する。
   - 一方、公式ルール修正に依存しない共通基盤（**`#691` マージ後の `SIM-01`、`SIM-04`、`SIM-05`、および `SIM-02`/`SIM-03`/`SIM-08` の純粋共通エンジン機構**）の開発は停止させず並行推進する。
   - **第10版 Issue（`#675`, `#678`）の完了は 9.2 エクストラ実装の前提にしない**（既確定の基本仕様および必要時 `U-01`/`U-02` 確認のみで実装する）。
2. **`#672`（未割当の切札）の特記事項**:
   - 未割当の切札（対象54枚・固有能力/ラベルなし・対象化可能）の基本裁定は確定済みであり、`unassignedTrump` は **正式 ID 候補** だが公式原本（`act-frame.yaml` 等）へは未反映である。
   - **`#672` は `SIM-01` の開始を一切阻害しない**。`SIM-02` では「ハードコードなしの汎用 `unitCondition` フォールバック評価基盤実装」と「`#672` PR の `develop` マージ後の正式コンポーネント ID・定義同期」を分離管理する。

| ID | ①公式修正待ちなし共通基盤 | ②公式原本反映（PR `develop` マージ）待ち条件 | ③作者裁定未確定 | ④第10版統合待ち |
|---|---|---|---|---|
| **`SIM-01`** | **該当（全面先行可）** | **なし**（`#669` は参考；`#671`/`#672`/`#673` 非阻害） | なし | **待ち不要** |
| **`SIM-02`** | **該当（汎用 `unitCondition` 機構・`M1`/`M8`/操作3種）** | **`#672`**（`unassignedTrump` 正式 ID・定義への追従同期時のみマージ必須；例外分岐先入れ禁止） | なし | **待ち不要**（`#678` 非依存） |
| **`SIM-03`** | 一部（`#630`/PR `#686` 済；排他予約・順次公開基盤） | **`#672`**（Joker 含む全54枚予約の公式仕様本番反映） | なし | **待ち不要** |
| **`SIM-04`** | **該当（全面先行可）** | **なし**（現行 `act-frame.yaml` 準拠） | なし | **待ち不要** |
| **`SIM-05`** | **該当（全面先行可）** | **なし**（`#670`/PR `#684` `develop` マージ済、`Q-010` Issue 不要確定） | なし | **待ち不要** |
| **`SIM-06`** | 汎用 `requestSubAction` 実行機構のみ | **`#671`**（直接限定回数制限）・**`#673`**（効果内ステージ選択＋共通無効化）の `develop` マージ | なし | **待ち不要** |
| **`SIM-07`** | 一般盤面操作プリミティブのみ | **`#677`（PR `#683`）**・**`#674`**・**`#634`**・**`#644`** の `develop` マージ | なし | **待ち不要** |
| **`SIM-08`** | 一部（2枚組合体/分裂・多スート・`untargetable` 等） | なし（第9.2公式先行指定外） | **`U-01`**（`Q-008` 抽出後残カード細部） | **待ち不要**（`#675` 基本仕様先行可） |
| **`SIM-09`** | —（`革命`/`要塞`/`クローズ` は現行基準） | **`#672`** の `develop` マージ（`unassignedTrump` 本番コンポーネント統合条件） | なし | **待ち不要** |
| **`SIM-10`** | 大部分（`威圧`/`蘇生`/`防壁追加`/`喪失`/`休息`/召喚） | **`#673`** の `develop` マージ（`相殺` 共通無効化表記との整合条件） | なし | **待ち不要** |
| **`SIM-11`** | **該当（公式修正待ちなし）** | **なし** | なし | **待ち不要** |
| **`SIM-12`** | `幻影`/`充足`/`手札補充`（PR `#684` 済）・`暴動` 等 | **`#673`** の `develop` マージ（`休戦`/`悪あがき` の共通無効化確定条件） | なし | **待ち不要** |
| **`SIM-13`** | — | **`#671`・`#674`・`#634`・`#677`（PR `#683`）** の `develop` マージ | なし | **待ち不要** |
| **`SIM-14`** | — | **`#644`・`#673`・`#674`** の `develop` マージ | **`U-02`**（`Q-013` 巨人細部；未解消なら `U-01` も） | **待ち不要**（`#675`/`#678` 非依存） |
| **`SIM-15`** | — | 上記 9.2 公式全件（`#671`〜`#674`, `#644`, `#634`, `#677`/PR `#683`）＋ **`#669`** 整合確認 | `U-01`, `U-02` 解消済前提 | **待ち不要**（`#678` 非依存） |

#### 公式ルール Issue の推奨対応順序（Simulator 並行開発向け）
Simulator 側で `#691` マージ後の `SIM-01` → `SIM-02`（汎用基盤）／`SIM-04`／`SIM-05` を進める間に、公式ルール側は以下の順で対応することでブロッカーを順次解消できる。
1. **第1優先（即完了＋広範ブロッカー解除）**: **PR `#683`（`#677` 救済順序）** のレビュー完了・マージ → **`#672`（未割当の切札）** の `act-frame.yaml`/本文反映マージ（`SIM-02` 同期・`SIM-03`・`SIM-09` 解放）。
2. **第2優先（共通機構・複数グループ横断）**: **`#673`（リクエスト無効化共通定義）**（`SIM-06`, `SIM-10` 相殺, `SIM-12` 休戦/悪あがき, `SIM-14` 策士 解放）および **`#671`（直接アタック回数制限）**（`SIM-06`, `SIM-13` 解放）。
3. **第3優先（所有表記・順序整合）**: **`#644`（破砕士）**・**`#674`（所有表記見直し・援軍等）**・**`#634`（オーナー順序）** の反映（`SIM-07`, `SIM-13`, `SIM-14` 解放）。
4. **並行・10.0枠**: **`#669`（Fog 同時墓地移動）** は統合前整合（`SIM-15` 前）までに反映；**`#675` / `#678`** は第10版へ分離（`U-01`/`U-02` のみ該当計画時に確認）。

---

## 2. SIM-01〜SIM-15 詳細計画一覧（各 Issue 必須 10 項目）

### 2.1 共通基盤 Issue 群（旧 作業7B：`SIM-01`〜`SIM-08`）

#### **`SIM-01`（旧 `7B-1`）：データ・秘匿・保存則・バッチ墓地化整合**
1. **タイトル案**: `[KAIZEN] Simulator: 切札状態管理・カード保存則・情報公開基盤・バッチ墓地移動を整合する`
2. **目的**: 既存の `player.trump`/`player.trumps` 分裂、保存則欠落、裏切札メタデータ漏洩リスク、ログ領域名欠落を先行解消し、併せて `G-11`（複数枚墓地移動のバッチ化）の責務を一元実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-1` / `G-01`〜`G-07`, **`G-11`（責務一元化）**
4. **対象コンポーネント**: `OfficialRegulationMatchSetup.ts`, `ScenarioCompiler.ts`, `createCoreBattlePlaytest.ts`, `cardUtils.ts`, `ObservationFactory.ts`, `SemanticFingerprintCalculator.ts`, `CoreBattlePlaytest.tsx`, `StagePanel.tsx`, `CanonicalMatchLog.ts`, `MatchLogRecorder.ts`, `ViewerAwareGameEventFormatter.ts`, `LegalPatternGenerator.ts`, `ReplayViewerModal.tsx`, `commandHandlers.ts`（`discardCardsHandler`, `takeUntilLegacyCardHandler`）
5. **関連公式ルール Issue**: [#551](https://github.com/BlackPoker/BlackPoker/issues/551)（初期開発引き継ぎ）、[#669](https://github.com/BlackPoker/BlackPoker/issues/669)（バッチ墓地移動整合参考）
6. **先行依存**: `#691` の `develop` マージ（※本資料確定・作業開始条件。公式修正待ちなし；`#671`/`#672`/`#673` 非阻害、第10版待ち不要）
7. **受入条件**:
   - 内部状態を `player.trumps`（複数）へ統一（読取フォールバックは旧スナップショット互換のみ維持）。
   - `verifyCardConservation()` / `OfficialSetupAuditor` が `player.trumps` 内の物理カード ID を集計・重複検証すること。
   - `ObservationFactory.mapUnit()` が相手裏切札の `componentId` / `kind` / `labels` / カード情報を完全マスク（`trump.secretTrump`）すること（P1/P2 対称）。
   - `SemanticFingerprintCalculator` が `p.trumps` の `opaqueCardId` を正規化すること。
   - `StagePanel` が生 `gameState.stage.requests` ではなく `observation.stageRequests` のみを描画すること。
   - `CardZoneName` / `normalizeCardLocation()` / `ViewerAwareGameEventFormatter` に `"trump"` を追加し非公開境界を保護すること。全 `createObservation` 呼び出しへ `{ components }` を伝播すること。
   - **`G-11` 責務整理**: `discardCardsHandler`（複数枚破棄時）と `takeUntilLegacyCardHandler`（レガシー探索時の非該当複数枚送り）を `addCardsBatchToGrave` / `GraveTopCoordinator` 経由へ統一し、作業 6 の共通キーカード後処理（`finalizeRequestKeyCards`）との境界を混同せず維持すること（※実装計画調査時に回帰リスク・変更規模が大きいと判断した場合は、この 2 Handler のみ独立 Issue へ分割提案可）。
   - 既存 282 テストファイル（3,912 PASS, 許可済み 1 SKIP, 0 FAIL）および新規の秘匿・保存則・バッチ墓地テストが全 PASS。
8. **必要な検証**: 新規単体/秘匿/保存則/StagePanel/バッチ墓地テスト、全テスト・build（ローカル＋`verify_simulator`）。
9. **公開確認の要否**: **要**（`StagePanel.tsx` / `CoreBattlePlaytest.tsx` の UI 描画経路変更を含むため `issue-<N>/playtest/` の HTTP・`build-sha.txt` 一致・表示確認を実施）。
10. **作者判断の要否**: 不要（ただし `G-11` を分割する場合のみ設計承認を取得）。

#### **`SIM-02`（旧 `7B-2`）：切札コンポーネント動的評価・基本操作・常在能力基盤**
1. **タイトル案**: `[KAIZEN] Simulator: 切札コンポーネント動的評価・基本操作・常在能力基盤を実装する`
2. **目的**: `unitCondition` による `secretTrump` / 表切札 / `unassignedTrump` のデータ駆動評価、基本切札操作 Handler 3 種、`zone: "trump"` ターゲット列挙、および `♢5 喪失` 用常在抑止フックを構築する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-2` / `M1`, `M8`, `G-09`（`zone: "trump"`）
4. **対象コンポーネント**: `RulePackage.ts`, `ActionActivationConditionEvaluator.ts`, `TriggerResolver.ts`, `ActionTargetService.ts`, `LegalPatternGenerator.ts`, `ActionRequestValidator.ts`, `ResolutionTargetValidator.ts`, `PatternExecutor.ts`, `AbilityEvaluator.ts`, `commandHandlers.ts`（`setTrumpFace`, `moveTrumpToGrave`, `moveCardToTrump`）
5. **関連公式ルール Issue**: [#672](https://github.com/BlackPoker/BlackPoker/issues/672)（未割当の切札）、[#678](https://github.com/BlackPoker/BlackPoker/issues/678)（9.x 方針）
6. **先行依存**: `SIM-01`（※汎用評価・基本操作基盤は公式修正待ちなし。ただし `未割当の切札` 正式コンポーネント ID/定義の公式同期は公式 `#672` PR の `develop` マージを完了条件とする；例外分岐先入れ禁止、第10版 `#678` 待ち不要）
7. **受入条件**:
   - `unitCondition` により `face: "down"` は `trump.secretTrump`、`face: "up"` は一致表切札、一致なしは **`trump.unassignedTrump`**（候補 ID）へ動的解決されること。
   - `ActionActivationConditionEvaluator.activeComponent` が `TriggerResolver` と評価ロジックを共有し SSOT 化されること。
   - `ActionTargetService` 等が `zone: "trump"` ターゲットを列挙・検証し、`fog.close`（`openLock`）による表化禁止が機能すること。
   - `setTrumpFace`、`moveTrumpToGrave`、`moveCardToTrump` が物理カード ID 保存則と `GraveTopCoordinator` を遵守すること。
   - `AbilityEvaluator.isStateChangePrevented` が `action.charge` 効果によるチャージ変更のみを禁止し、`チャージ` のリクエスト・解決・`ドロー` 誘発や他アクションによるチャージ化を妨げないこと（`Q-014`）。
8. **必要な検証**: ダミー基盤 YAML による裏→表→未割当→クローズ封印→破壊→墓地復帰・喪失テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（エンジン基盤のみで公開 UI/公式ルール非変更；自動起動 `verify_simulator` の成功・`build-sha.txt` のみ確認し目視省略理由記録）。
10. **作者判断の要否**: 不要（`#672` で別 ID 確定時に YAML のみ同期）。

#### **`SIM-03`（旧 `7B-3`）：エクストラ開始手順・3 領域排他予約・先後順次初期公開**
1. **タイトル案**: `[KAIZEN] Simulator: エクストラ開始手順・3領域排他予約・先後順次初期公開基盤を実装する`
2. **目的**: `FrameDefinition.components`、Joker 含む全 54 枚からの 3 領域排他予約（切札 2・シナリオ 3・レア 1）、裏防壁＋裏プリセット兵士、および先攻公開→後攻観測後公開の順次開始手順を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-3` / `M2`, `G-08`（`pack` / `rareCards` / `trumps` ハッシュ）
4. **対象コンポーネント**: `RegulationDefinition.ts`, `RegulationRulePackageSelector.ts`, `PhysicalCardReservation.ts`, `TrumpSelectionService.ts`, `OfficialRegulationMatchSetup.ts`, `OfficialRegulationMatchFactory.ts`, `PlaytestEnvironmentController.ts`, `GameSession.ts`, `ReplayPlanV1`, `StateHasher.ts`
5. **関連公式ルール Issue**: [#630](https://github.com/BlackPoker/BlackPoker/issues/630)（PR `#686`）、[#672](https://github.com/BlackPoker/BlackPoker/issues/672)
6. **先行依存**: `SIM-02`（※`#630`/PR `#686` 反映済み・順次公開/排他予約基盤は先行可。Joker含む全54枚予約の公式仕様本番反映は公式 `#672` PR の `develop` マージを完了・統合前提とする。第10版待ち不要）
7. **受入条件**:
   - `RegulationRulePackageSelector` が `format.components ∪ frame.components` を結合すること。
   - `PhysicalCardReservation` が `trumps` × `scenarioHand` × `rareCards`（計 6 枚・Joker 含む 40〜54 枚・同スート/同数字切札許可）を排他検証すること。
   - 裏防壁・裏プリセット兵士（非兵士引き直し 3.9.1 準用）→ 先攻決定（同値墓地TOP対応）→ 先攻公開（兵士チャージ・召喚酔いなし・1T攻撃可＋切札1枚）→ 後攻観測後公開 → Turn 1 開始が `DecisionRequest` としてゲーム内フェーズなしで完了すること。
   - `StateHasher` 拡張と `ReplayReconstructionService` / `Undo` 分岐再現および `verifyCardConservation` PASS。
8. **必要な検証**: Setup / 順次公開 / 観測境界 / Replay / Undo / 保存則テスト、既存 7 レギュ回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（UI 統合は `SIM-15`；自動 CI のみ確認）。
10. **作者判断の要否**: 不要（`Q-001` / `Q-002` 確定済み）。

#### **`SIM-04`（旧 `7B-4` 分割a）：キーユニット・コスト `$C`・動的ラベル付与**
1. **タイトル案**: `[KAIZEN] Simulator: キーユニット・コストC・動的ラベル付与機構を実装する`
2. **目的**: `ActionDefinition.keyUnit`（`actUnit`）、キーユニットを `charge` → `drive` にするコスト `$C`、および表切札による動的ラベル合成 `getEffectiveLabels()` を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-4a` / `M3`
4. **対象コンポーネント**: `RulePackage.ts`, `CostParser.ts`, `CostResolver.ts`, `AbilityEvaluator.ts`, `LegalPatternGenerator.ts`, `ActionRequestValidator.ts`, `PatternExecutor.ts`, `CommandRegistry.ts`, `EffectInterpreter.ts`, `GameSessionSnapshotCodec.ts`
5. **関連公式ルール Issue**: なし（現行 `act-frame.yaml` 準拠）
6. **先行依存**: `SIM-02`（※公式ルール修正待ちなし・第10版待ち不要）
7. **受入条件**:
   - `AbilityEvaluator.getEffectiveLabels()` が静的ラベルと有効な表切札 `grantLabel` を都度合成し、切札の裏化・喪失で即座に消滅すること（2 スートキャラへの重複付与含む）。
   - `ActionDefinition.keyUnit` の候補列挙（`LegalPatternGenerator`）・検証（`ActionRequestValidator`）・`cost: "C"` 支払・`CommandContext.keyUnit` 参照・Snapshot 保持が特定アクション ID へ依存せず動作すること。
8. **必要な検証**: `M3` 単体・Core Flow・Snapshot 復元テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要。

#### **`SIM-05`（旧 `7B-4` 分割b）：誘発拡張・即時誘発の効果途中中断・再開共通基盤**
1. **タイトル案**: `[KAIZEN] Simulator: 誘発拡張および即時誘発の効果途中中断・再開基盤を実装する`
2. **目的**: 新トリガーイベント（`requestCreated`, `cardsDiscarded`, `unitMovedToGrave`）を追加し、`#670`（`BDR-6`）の即時化に伴って必要となった **即時誘発の効果途中中断・再開基盤** を独立した共通基盤として整備する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-4b` / `M5`
4. **対象コンポーネント**: `TriggerResolver.ts`, `TriggerProcessingCoordinator.ts`, `GameSession.ts`, `CommandRegistry.ts`, `EffectInterpreter.ts`, `GameSessionSnapshotCodec.ts`（関連競合候補 Issue: `#692`）
5. **関連公式ルール Issue**: [#670](https://github.com/BlackPoker/BlackPoker/issues/670)（PR `#684`・`BDR-6`）、[#692](https://github.com/BlackPoker/BlackPoker/issues/692)（共通変更対象競合のみ注意）
6. **先行依存**: `SIM-02`（※PR `#684` `develop` マージ済み・公式ルール修正待ちなし・第10版待ち不要）
7. **受入条件（第8節方針に基づく必須 9 項目＋イベント要件）**:
   - `requestCreated` / `cardsDiscarded`（同時破棄バッチにつき 1 回発火・破棄枚数バインド；コスト/効果/エンド調整全経路対応）/ `unitMovedToGrave`（`componentId` 単位）が宣言的トリガーで動作すること。
   - **特定の切札や `幻影` 専用の分岐を Core へ追加せず**、既存の `EffectContinuation` 等を活用して以下を満たす共通機構とすること（具体的な Core 改修方式は `SIM-05` の調査・設計レビュー段階で決定）：
     1. 即時誘発の効果途中での対話選択（`WAITING_FOR_DECISION` 返却）ができること。
     2. 複数段階（例：選択 1 → 選択 2）の中断・再開ができること。
     3. 再開完了後に後続の誘発処理（同着の即時/通常誘発 `requestBuffer`）が `9.4.1` 順で整合すること。
     4. 正式な誘発チェック位置（コアフロー `[5]`）を維持すること。
     5. Stage・Chance・Focus（`pendingDirectFocusPlayer` 含む）と整合すること。
     6. キーカード後処理（`finalizeRequestKeyCards` / 墓地 TOP 選択）と整合すること。
     7. Snapshot・Replay・Undo の中断復元／分岐再現と整合すること。
     8. 非公開情報保護を維持すること。
     9. 物理カードの保存則を維持すること。
8. **必要な検証**: 即時誘発途中 2 段階中断・複数同時誘発（9.4.1）・Snapshot/Replay/Undo・非公開・保存則テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: **設計レビュー必須**（`SIM-05` 着手時の調査・計画承認段階で `TriggerProcessingCoordinator` / `GameSession` の具体改修方式を決定）。

#### **`SIM-06`（旧 `7B-4` 分割c）：リクエスト生成経緯による回数制限・サブリクエスト・効果内ステージ選択**
1. **タイトル案**: `[KAIZEN] Simulator: リクエスト生成経緯による回数制限・サブリクエスト・効果内ステージ選択基盤を実装する`
2. **目的**: 直接/間接リクエストを区別する生成経緯機構、効果内サブリクエスト発行（`requestSubAction`）、および効果解決時ステージリクエスト選択（空ステージ/0件許容・共通無効化連携）を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-4c` / `M6`（前半）
4. **対象コンポーネント**: `RulePackage.ts`, `ActionRequest` 型, `CommandRegistry.ts`, `ActionRequestValidator.ts`, `LegalPatternGenerator.ts`, `commandHandlers.ts`（`requestSubAction`, ステージ選択 Command）
5. **関連公式ルール Issue**: [#671](https://github.com/BlackPoker/BlackPoker/issues/671), [#673](https://github.com/BlackPoker/BlackPoker/issues/673)
6. **先行依存**: `SIM-02`（※公式先行方針尊重：公式 `#671` および `#673` の修正 PR が `develop` へマージされていることを本機能の本番実装開始条件とする。汎用 `requestSubAction` 基本枠のみ公式非依存・第10版待ち不要）
7. **受入条件**:
   - リクエスト生成経緯（`requestOrigin: "direct" | "effect" | "trigger"`）を導入し、スタイル（`timing`/`speed`）と混同しないこと。
   - `usageLimit` が直接リクエスト限定の場合、間接リクエスト（`requestOrigin: "effect"`）は制限に含めず、直接権利を消費・加算・リセットしないこと。他条件・制約・通常スピードは維持すること。
   - `requestSubAction` がコスト免除（`skipCost`）・墓地等指定カードからのキーバインド・対象バインドに対応し、不発/被無効化時に作業 6 の `finalizeRequestKeyCards()` でキーカードが墓地回収されること（`Q-006`）。
   - 効果内ステージリクエスト選択が空ステージ・0 件時にも安全にスキップし、選択時は既存 `cancelStageRequest()`（独立後処理＋`action.counter` 限定 `uncounterable` 貫通＋被無効化側2枚キー墓地TOP選択後の中断再開）と整合すること（`Q-005`）。
8. **必要な検証**: 直接⇔間接アタック・コスト無間接装備（不発/被カウンター回収）・空ステージ/2枚キー無効化後再開テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要。

#### **`SIM-07`（旧 `7B-4` 分割d）：非公開カード確認・複数プレイヤー順序選択・柔軟盤面操作**
1. **タイトル案**: `[KAIZEN] Simulator: 非公開カード確認・複数プレイヤーカード順序選択・柔軟盤面操作基盤を実装する`
2. **目的**: `chooser` 拡張、可変個数ユニット選択＋合計サイズ、非公開ライフ確認（`inspectAndSplitTopLifeCards`）、複数オーナーカード単位自由並替（`moveAllMatchingUnitsToOwnerLifeTop`）、防壁分裂・並替、ライフ底移動を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-4d` / `M6`（後半）
4. **対象コンポーネント**: `EffectInterpreter.ts`, `LegalPatternGenerator.ts`, `commandHandlers.ts`（`moveSelectedUnitsToGraveyard`, `transformSelectedUnits`, `reorderFieldUnits`, `inspectAndSplitTopLifeCards`, `moveAllMatchingUnitsToOwnerLifeTop`, `moveUnitCardsToZone`）, `ViewerAwareGameEventFormatter.ts`, `ObservationFactory.ts`
5. **関連公式ルール Issue**: [#644](https://github.com/BlackPoker/BlackPoker/issues/644), [#674](https://github.com/BlackPoker/BlackPoker/issues/674), [#677](https://github.com/BlackPoker/BlackPoker/issues/677)（PR `#683`）, [#634](https://github.com/BlackPoker/BlackPoker/issues/634)
6. **先行依存**: `SIM-02`（※一般盤面操作プリミティブのみ公式非依存。`援軍`・`救済`・`ドレイン`・`破砕士` 用統合 API は公式 `#677`[PR `#683`]・`#674`・`#634`・`#644` の修正 PR の `develop` マージを仕様確定・統合前提とする。第10版待ち不要）
7. **受入条件**:
   - `chooser`（`opponent` / `targetPlayer` / `unitOwner`）で決定主体を相手・対象・各オーナーへ正しく切り替えること。
   - `inspectAndSplitTopLifeCards` が **実行者本人のみに非公開提示**（相手への公開イベント 0 件）し、選択 1 枚のみ通常公開で場に出し、残 1 枚を非公開でライフ底へ戻すこと（残 1 枚時対応含む）。
   - `moveAllMatchingUnitsToOwnerLifeTop` が解決時対象ユニット全構成カードを **カード単位で自由並替** させ、双方入力時は **ターンプレイヤー → 非ターンプレイヤー順**・順序非公開で受け付け、全配置完了後に解決終了すること。
   - `moveUnitCardsToZone(bottom)`（オーナー順序選択）、`transformSelectedUnits`（2枚組→2防壁分裂）、`reorderFieldUnits`、`moveSelectedUnitsToGraveyard`（バッチ墓地送り＋合計サイズ出力）が `EffectContinuation` と `GraveTopCoordinator` 上で動作すること。
8. **必要な検証**: 非公開漏洩ゼロ検証（DOM/Observation/Log）、両オーナー順次・カード非隣接並替・相手選択・ライフ底移動テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要。

#### **`SIM-08`（旧 `7B-4` 分割e）：2 枚組特殊兵士・全領域探索・単体抽出・コンポーネント再評価**
1. **タイトル案**: `[KAIZEN] Simulator: 2枚組特殊兵士・全領域探索・単体抽出・コンポーネント再評価基盤を実装する`
2. **目的**: 2 枚合体ユニット生成/分裂、多スート判定、`unmountable`/`untargetable`、自 8 領域探索・単体カード抽出・4.1.3 再評価基盤を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7B-4e` / `M4`, `G-08`（`pack` シャッフル含むハッシュ）, `G-09`（`untargetable`）
4. **対象コンポーネント**: `RulePackage.ts`, `ActionTargetService.ts`, `AbilityEvaluator.ts`, `CharacterTransformService.ts`, `commandHandlers.ts`（`summonMultiCardTrumpUnit`, `searchAndSummonTrumpUnit`, `shuffleZone`）, `StateHasher.ts`
5. **関連公式ルール Issue**: [#675](https://github.com/BlackPoker/BlackPoker/issues/675)（`Q-008`）
6. **先行依存**: `SIM-04`, `SIM-05`, `SIM-06`, `SIM-07`（※2枚組・探索共通機構自体は公式修正待ちなし・第10版 `#675`/`#678` 統合完了待ち不要。ただし `U-01`[`Q-008` 単体抽出残カード細部] の作者裁定確認を設計・実装計画段階の開始条件とする）
7. **受入条件**:
   - `summonMultiCardTrumpUnit` が切札表状態解決時検証・キーカードとの 2 枚組生成・重複墓地移動回避を遵守すること。
   - `untargetable`（対象不可除外）、`unmountable`（装備不可除外）、複数スート保持ユニット判定が動作すること。
   - `searchAndSummonTrumpUnit` が **自 8 領域（ステージ除外）** について **プレイヤーが探索順を選び、発見後残り探索を打ち切り、閲覧した非公開領域のみ決定論的にシャッフルし、未開封パックを維持** すること。
   - 複数枚ユニットから対象 1 枚を単体抽出した後、残存カードを元領域に残して 4.1.3 コンポーネント再評価（`U-01` 確定方針準拠）を行うこと。`StateHasher` が `pack`・`rareCards`・`trumps` を完全にハッシュすること。
8. **必要な検証**: 合体・分裂・自 8 領域探索（シード再現）・単体抽出再評価・保存則テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: **要確認（`U-01`：`Q-008` 細部 — 抽出後残存カード未合致ケース・状態/付与効果継承を本 Issue 計画段階で確認）**。

---

### 2.2 切札・アクション実装 Issue 群（旧 作業7C：`SIM-09`〜`SIM-14`）

#### **`SIM-09`（旧 `7C-C1`）：Group C1（汎用切札操作 4＋革命・要塞・クローズ・裏/未割当切札）**
1. **タイトル案**: `[KAIZEN] Simulator: エクストラ Group C1（汎用切札操作・革命・要塞・クローズ）を実装する`
2. **目的**: `裏切札`・`未割当の切札`（`#672`）・`♠A 革命`・`♣9 要塞`・`fog.close` および汎用切札操作 4 アクションを正式 DSL・Core Flow 上で完結させる。
3. **旧作業番号 / G・M・C番号**: 旧 `7C-C1` / 3 切札（＋未割当注記）・6 アクション・1 フォグ
4. **対象コンポーネント**: `src/data/rules-vnext/` 新規切札/フォグ/アクション YAML、既存 `examples/{revolution,fortress}.yaml` の正規統合・統合テスト
5. **関連公式ルール Issue**: [#669](https://github.com/BlackPoker/BlackPoker/issues/669), [#672](https://github.com/BlackPoker/BlackPoker/issues/672)（`Q-002`）, `Q-011`
6. **先行依存**: `SIM-02`（※既存の `cardMoved` / `actionResolved` 誘発処理で完結するため **`SIM-05` には依存しない**。また `未割当の切札` 定義を含む本番コンポーネント統合には公式 `#672` PR の `develop` マージを実装開始条件とする。第10版待ち不要）
7. **受入条件**:
   - `secretTrump`, `unassignedTrump`（能力なし・対象化可・破壊一致ルール維持）, `trump.sA` (`革命`), `trump.c9` (`要塞`), `fog.close` が定義・評価されること。
   - `quickOpen`, `open`, `close`, `trumpDestroy`, `revolutionDraw`, `counterattack`（防壁 1 体につき 1 回 2 点）の正常系・異常系（`closeFog` 封印、エンド時全 Fog 同時墓地移動、`Joker` 等未割当表切札対象化）・保存則が PASS すること。
8. **必要な検証**: Core Flow 統合・保存則・既存 `revolution.test.ts` / `counterattack.test.ts` 完全 PASS、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要（`#672` 正式 ID が決まれば追従同期のみ）。

#### **`SIM-10`（旧 `7C-C2`）：Group C2（`activeComponent`＋既存 Handler 直結 12 アクション）**
1. **タイトル案**: `[KAIZEN] Simulator: エクストラ Group C2（activeComponent直結12アクション）を実装する`
2. **目的**: `♠4 威圧`, `♠5 蘇生`, `♢A 防壁追加`, `♢4 相殺`, `♢5 喪失` の全機能および `♠2, ♡3, ♢3, ♣4, ♢9` 側の既存 Handler 直結アクション群（計 5 切札完了・12 アクション）を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7C-C2` / 5 切札・12 アクション
4. **対象コンポーネント**: `src/data/rules-vnext/` 切札・アクション YAML（`trump.{s4,s5,dA,d4,d5}` 完了、および `trump.{s2,h3,d3,c4,d9}` 基盤枠）、統合テスト
5. **関連公式ルール Issue**: [#673](https://github.com/BlackPoker/BlackPoker/issues/673)（`相殺` 共通無効化）、`Q-014`（`喪失`）
6. **先行依存**: `SIM-02`（※`威圧`/`蘇生`/`防壁追加`/`喪失`/`休息`/召喚は現行確定。`相殺` の共通無効化反映のため公式 `#673` PR の `develop` マージを `相殺` 確定/完了条件とする。第10版待ち不要）
7. **受入条件**:
   - 12 アクション（`intimidate`, `quickIntimidate`, `resurrection`, `putBulwark`, `quickSetBulwark`, `reckoning`, `lethargy`, `rest`, `quickSoldierSummon{S,H,D,C}`）の起動・支払・効果・`putBulwark` 1T1回・`喪失`（`チャージ` 効果禁止＋ドロー維持）・`相殺`（共通無効化・複数キー合計自傷）が全 PASS すること。
8. **必要な検証**: 12 アクション正常/異常/境界/保存則テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要。

#### **`SIM-11`（旧 `7C-C3`）：Group C3（キーユニット・動的ラベル連動 5 アクション）**
1. **タイトル案**: `[KAIZEN] Simulator: エクストラ Group C3（キーユニット・動的ラベル連動5アクション）を実装する`
2. **目的**: `♠2 スラッシュ`, `♡3 誘惑`, `♢3 交渉`, `♣4 スイッチ`（完了 4 切札）および `♡7 ファントムリバース`（計 5 アクション）を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7C-C3` / 4 切札・5 アクション
4. **対象コンポーネント**: `src/data/rules-vnext/` 切札・アクション YAML（`grantLabel`＋`keyUnit`＋`$C`）、統合テスト
5. **関連公式ルール Issue**: なし（現行 `act-frame.yaml` 準拠）
6. **先行依存**: `SIM-04`, `SIM-10`（※公式ルール修正待ちなし・第10版待ち不要）
7. **受入条件**:
   - `slash`, `allure`, `negotiate`, `phantomReverse`, `switch` が動作し、表裏切替によるラベル動的出現/消滅、2 スートキャラ複数ラベル重複付与、`switch` 手札 0 時（5.4.4）、`ファントムリバース` 後の攻撃可否が検証済みであること。
8. **必要な検証**: 5 アクション正常/異常/ラベル動的切替/保存則テスト、既存回帰、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要。

#### **`SIM-12`（旧 `7C-C4`）：Group C4（エンド即時誘発・破棄誘発・複合盤面 9 アクション）**
1. **タイトル案**: `[KAIZEN] Simulator: エクストラ Group C4（エンド即時誘発・破棄誘発・複合盤面9アクション）を実装する`
2. **目的**: `♠7, ♡4, ♡7, ♢9, ♣5, ♣7, ♣8, ♣10`（8 切札完了・9 アクション）を実装し、`SIM-05` の即時誘発途中中断・`暴動` 破棄誘発・複合盤面操作を統合検証する。
3. **旧作業番号 / G・M・C番号**: 旧 `7C-C4` / 8 切札・9 アクション
4. **対象コンポーネント**: `src/data/rules-vnext/` 切札・アクション YAML、統合テスト
5. **関連公式ルール Issue**: [#670](https://github.com/BlackPoker/BlackPoker/issues/670)（`BDR-6`）, [#673](https://github.com/BlackPoker/BlackPoker/issues/673), `Q-010`
6. **先行依存**: `SIM-05`, `SIM-07`, `SIM-09`, `SIM-10`, `SIM-11`（※`#670`/PR `#684` `develop` マージ済み、`Q-010` Issue不要確定。`休戦`/`悪あがき` の共通無効化確定のため公式 `#673` PR の `develop` マージを実装開始条件とする。第10版待ち不要）
7. **受入条件**:
   - エンド即時誘発 3 種（`幻影` の即時途中 2 段階選択・2 枚組防壁分裂含む、`充足`、`手札補充` の 2 枚ドロー→エンド 7 枚超過判定）が正式誘発チェックで完動すること。
   - `内乱`/`暴動`（同時破棄バッチ 1 回×破棄数×2 点、コスト `$D`/エンド調整含、`リセット` 時不発）、`瞬殺`、`休戦`、`リセット`、`悪あがき` が全 PASS すること。
8. **必要な検証**: 9 アクション正常/異常/同時誘発 9.4.1/Snapshot・Replay・Undo/保存則テスト、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要。

#### **`SIM-13`（旧 `7C-C5`）：Group C5（援軍・追撃・救済・修繕・ドレイン 5 アクション）**
1. **タイトル案**: `[KAIZEN] Simulator: エクストラ Group C5（援軍・追撃・救済・修繕・ドレイン5アクション）を実装する`
2. **目的**: `♠3 ドレイン`, `♡2 援軍`, `♡5 追撃`, `♡8 救済`, `♢8 修繕`（5 切札・5 アクション）を実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7C-C5` / 5 切札・5 アクション
4. **対象コンポーネント**: `src/data/rules-vnext/` 切札・アクション YAML、統合テスト
5. **関連公式ルール Issue**: [#671](https://github.com/BlackPoker/BlackPoker/issues/671)（`Q-004`）, [#674](https://github.com/BlackPoker/BlackPoker/issues/674)（`Q-012`）, [#676](https://github.com/BlackPoker/BlackPoker/issues/676), [#677](https://github.com/BlackPoker/BlackPoker/issues/677)（PR `#683`）, [#634](https://github.com/BlackPoker/BlackPoker/issues/634), `Q-006`
6. **先行依存**: `SIM-06`, `SIM-07`, `SIM-09`（※第1.3節の理由により `SIM-10` 依存を除外。また公式先行方針および所有・順序反映のため、公式 `#671`・`#674`・`#634`・`#677`[PR `#683`] の修正 PR が `develop` へマージされていることを実装開始条件とする。第10版待ち不要）
7. **受入条件**:
   - `援軍`（本人非公開確認、公開イベント不発、残 1 枚時処理）、`追撃`（直接⇔間接双方向および `Q-004` 0 体アタック必須検証 6 項目）、`救済`（解決時サイズ比較＋カード単位自由並替・ターン順・非公開）、`修繕`（対象/効果条件分離、墓地強制選択、コスト無間接 `装備`、被無効化時キー回収）、`ドレイン`（複数枚底順オーナー決定＋2 点）がすべて PASS すること。
8. **必要な検証**: 5 アクション正常/異常/非公開漏洩監査/保存則テスト、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: 不要（PR `#683` マージ時は最終文言参照のみ）。

#### **`SIM-14`（旧 `7C-C6`）：Group C6（特殊兵士 6 体・Jack 17＋King 3＝20 アクション）**
1. **タイトル案**: `[KAIZEN] Simulator: エクストラ Group C6（特殊兵士6体・Jack/King 20アクション）を実装する`
2. **目的**: `♠J リアニメーター`, `♡J 破砕士`, `♢J 策士`, `♣J 騎士`, `♠K 魔王`, `♡K 巨人` の 6 切札・6 特殊兵士・20 アクションを実装する。
3. **旧作業番号 / G・M・C番号**: 旧 `7C-C6` / 6 切札・6 特殊兵士・20 アクション
4. **対象コンポーネント**: `src/data/rules-vnext/` 切札・特殊兵士・アクション YAML、`LegalPatternGenerator.ts`（`巨人` 強制アタック制約）、統合テスト
5. **関連公式ルール Issue**: [#644](https://github.com/BlackPoker/BlackPoker/issues/644), [#673](https://github.com/BlackPoker/BlackPoker/issues/673), [#674](https://github.com/BlackPoker/BlackPoker/issues/674), [#675](https://github.com/BlackPoker/BlackPoker/issues/675)（`Q-008`）, `Q-013`, `Q-014`
6. **先行依存**: `SIM-08`, `SIM-09`（※第1.3節の理由により `C2〜C4` 直列を解消。また公式 `#644`・`#673`・`#674` の修正 PR の `develop` マージ、および `U-02`[`Q-013` 巨人細部]・未解消時 `U-01` の作者裁定確認を実装開始条件とする。第10版 `#675`/`#678` 統合完了待ち不要）
7. **受入条件**:
   - `リアニメーター召喚`（自墓地）、`破砕士召喚`（コントローラー選択・敵味方防壁破壊・0 体召喚）、`カウンター策士召喚`（A 案：空ステージ可・耐性貫通・解決時選択・独立後処理）、Jack 再生 4 種（場→墓地限定 vs バウンス/防壁化不発）がすべて PASS。
   - `魔王召喚`/`巨人召喚`（自 8 領域探索・単体抽出後再評価・決定論シャッフル・未開封パック維持、`魔王` 墓地時 `世代交代` 2 回誘発）および `巨人`（対象不可・追撃含む強制アタック・エンド永久禁止なし）が PASS。
8. **必要な検証**: 20 アクション正常/異常/シード決定論探索/巨人制約/保存則テスト、`verify_simulator`。
9. **公開確認の要否**: 不要（自動 CI のみ確認）。
10. **作者判断の要否**: **要確認（`U-02`：`Q-013` 巨人細部を本 Issue 計画段階で確認；`U-01` 未解決が残っていれば併せて確認。なお 6 特殊兵士・20 アクションと規模が大きいため、今後の個別実装計画段階で規模・リスクに応じた追加分割［例：Jack 4種 vs King 2種］を検討可）**。

---

### 2.3 公式統合・UI・全層検証・公開 Issue（旧 作業7D：`SIM-15`）

#### **`SIM-15`（旧 `7D`）：`mast-extra` 公式レギュレーション統合・UI・全層 E2E 検証・公開**
1. **タイトル案**: `[KAIZEN] Simulator: マスター＋エクストラ公式レギュレーション統合・Playtest UI・全層E2E検証を行う`
2. **目的**: `extra.yaml` / `mast-extra.yaml` を公式レギュレーションとして有効化し、Playtest UI（Desktop/Tablet/Smartphone）・非公開保護・Replay/Undo・大量自動対戦・既存 7 レギュレーション回帰を全層検証して `develop` `playtest/` で公開可能な状態にする。
3. **旧作業番号 / G・M・C番号**: 旧 `7D` / `M7`, `G-10`（`$S` コスト表示・ソース領域参照）
4. **対象コンポーネント**: `src/data/regulations/frames/extra.yaml`, `src/data/regulations/regulations/mast-extra.yaml`, `RegulationValidator.ts`, `SimulatorDeckProfileResolver.ts`, `TrumpSetupPanel.tsx`, `MatchSetupScreen.tsx`, `PlayerBoard.tsx`, `PlayerZoneStrip.tsx`, `PlayerObservationPresenter.ts`, `DecisionPanel.tsx`, `PlaytestShareUrl.ts`, Playwright/Vitest E2E テスト
5. **関連公式ルール Issue**: 親 [#690](https://github.com/BlackPoker/BlackPoker/issues/690), [#662](https://github.com/BlackPoker/BlackPoker/issues/662), [#672](https://github.com/BlackPoker/BlackPoker/issues/672), [#678](https://github.com/BlackPoker/BlackPoker/issues/678)（10.0 非前提）
6. **先行依存**: `SIM-03`, `SIM-09`, `SIM-10`, `SIM-11`, `SIM-12`, `SIM-13`, `SIM-14`（※関連 9.2 公式 Issue `#671`〜`#674`・`#644`・`#634`・`#677`[PR `#683`] および `#669` の反映・整合確認完了を前提とし、第10版 `#678` の全面統合完了までは待たない）
7. **受入条件**:
   - `mast-extra`（全 98 アクション・全 47［`#672` 反映時 48］コンポーネント）が選択可能で全グループ間の横断相互作用（例：`暴動` × `魔王の囁き` × `幻影` 等）が PASS すること。
   - Desktop / Tablet / Smartphone 各サイズで `TrumpSetupPanel`（Pass & Play 遮断）・盤面切札表示・順次初期公開・`keyUnit` / `$S` / `$C` / `zone: "trump"` 選択が破綻なく動作すること。
   - 人間対人 / 人間対 AI 双方で UI DOM・`Observation`・`GameLog`・`SemanticFingerprint` への非公開情報漏洩（裏切札、`援軍` 2 枚、`救済` 順、非 TOP 墓地、パック、ライフ）が 0 件であること（P1/P2 対称検証）。
   - `DeterministicReplayRunner` + Undo 分岐 + Snapshot V2 + 大量自動対戦バッチ（100 戦超：`TECHNICAL_ERROR`・`Card conservation violated`・無限ループ 0 件）が PASS すること。
   - 既存公式 7 レギュレーション（`light-entry16` 〜 `mast-strategy`）および `core-battle` に回帰障害がなく、DNA・Evidence が改変されていないこと。
   - 確認用 push 後に `verify_simulator` 成功、`issue-<N>/playtest/` 公開、`build-sha.txt` 一致、3 解像度ブラウザ目視確認が完了すること。
8. **必要な検証**: 第 3 節 14 検証区分すべて＋Storybook/Vitest/Playwright＋`verify_simulator`＋ブラウザ実操作目視。
9. **公開確認の要否**: **必須**（Issue 専用 `playtest/` サイトおよび `develop` マージ後 `develop/playtest/` 双方で HTTP・`build-sha.txt`・目視確認）。
10. **作者判断の要否**: 不要（公開ゲート承認のみ）。

### 検算サマリ（`inventory.md` との完全一致確認）
- **切札 31 件**: `SIM-09` (3) + `SIM-10` (5) + `SIM-11` (4) + `SIM-12` (8) + `SIM-13` (5) + `SIM-14` (6) = **31 件**（重複・漏れゼロ；`#672` 追加予定 `未割当の切札` 1 件は `SIM-02`/`SIM-09` 枠で別管理）。
- **エクストラ専用アクション 57 件**: `SIM-09` (6) + `SIM-10` (12) + `SIM-11` (5) + `SIM-12` (9) + `SIM-13` (5) + `SIM-14` (20) = **57 件**（重複・漏れゼロ；共有 4 件は `SIM-15` で `mast-extra` 接続）。

---

## 3. 作業7B-1 相当（`SIM-01`）の開始可否および開始条件

- **判定**: **開始可能（技術的・公式仕様上のブロッカーなし）**
- **開始条件**:
  1. 本 Issue（`#691`）の作業7A設計資料 4 ファイルが `develop` へマージされていること。
  2. 親 Issue `#690` の Sub-issue として `SIM-01` が起票されていること（一括起票はせず、着手対象のみ起票）。
  3. 最新 `develop` を基点に `tools/dev/start-issue.ps1` で `SIM-01` 専用 worktree が作成されていること。
- **備考**: 未確定 2 件（`U-01` `Q-008` 細部・`U-02` `Q-013` 細部）は `SIM-01`〜`SIM-07` の着手を一切阻害しない。

---

## 4. 作業7全体のテスト計画・異常系要件・公開ゲート

### 4.1 14 の検証区分別テストマトリクス

**「① 共通機構単体テスト → ② グループ別 Core Flow 結合テスト → ③ 代表的相互作用・異常系テスト → ④ 全層 UI/Replay/大量自動対戦」** の 4 階層ピラミッドで検証する。

| # | 検証区分 | 具体的検証内容と適用階層 |
|---|---|---|
| 1 | **Setup** | 切札2枚＋シナリオ3枚＋レア1枚の3領域物理カード重複拒否、Joker含む54枚・同スート/同数字切札許可、40〜54枚検証、裏防壁＋裏プリセット兵士（非兵士引き直し3.9.1準用）、先後決定、先攻公開（チャージ・召喚酔いなし・1T攻撃可）→後攻観測後公開、初期保存則。 |
| 2 | **コンポーネント** | `unitCondition` による `secretTrump` ⇔ 30 `表切札` ⇔ `unassignedTrump` の動的切替、`close`/`休戦`/`追撃`/`リセット` での裏切札復帰、2枚組兵士の防壁2体分裂と手札/墓地/ライフ2枚同時移動、`○○再生` での墓地→表切札復元と物理 ID 不変、単体抽出後 4.1.3 再評価。 |
| 3 | **能力** | `<スラッシュ>` 等5種ラベル動的付与と裏切札化時の即座の剥奪、`♠A` 革命計算、`♣9` 要塞（相手♠効果ダメ0化）、`♢5` 喪失（`チャージ` 効果無効＋ドロー維持）、`魔王`/`巨人` 対象不可・装備不可・`巨人` 耐性、`closeFog` オープン封印。 |
| 4 | **合法性** | `activeComponent`（表限定）、`usageLimit`（`防壁追加` 1T1回・`requestOrigin` による直接アタック限定）、`keyUnit`＋`$C` 組み合わせ生成、`zone: "trump"` ターゲット列挙（未割当切札含む）と `魔王`/`巨人` 除外、`巨人` 強制アタック制約。 |
| 5 | **効果** | 全57エクストラ専用アクション各々の正常実行（資源支払・領域移動・ダメージ・ドロー・召喚・合体・探索順序/打切り/シャッフル・サブリクエスト・空ステージ許容・勝利境界）。 |
| 6 | **誘発** | 全11誘発の条件・優先順位（`9.4.1`）・`暴動`（破棄全般・同時バッチ1回×枚数×2点・リセット不発）・エンド時即時誘発4種（正式誘発チェック `[5]` 維持）・`魔王` 墓地時 `世代交代` 2回・Jack 兵士の場→墓地限定再生。 |
| 7 | **中断** | 効果内複数段階選択（`瞬殺`, `先読み`, `援軍`, `カウンター策士召喚`）、**即時誘発効果途中中断・再開（`SIM-05` `幻影` 9項目チェック）**、相手選択、両オーナーカード単位非隣接自由並替・ターン順非公開（`救済`）、全箇所の `GraveTopCoordinator` + `EffectContinuation` 再開。 |
| 8 | **公開情報** | **必須プライバシーテスト**：相手裏切札、**`援軍` ライフ上2枚（非公開確認・公開イベント0件）**、**`救済` 並べ順**、手札・非TOP墓地・ライフ・未開封パックの漏洩ゼロの対称（P1/P2）検証。 |
| 9 | **ログ** | `CanonicalMatchLog` の `"trump"` 領域記録、`unit.transformed`/`card.revealed`/`zone.shuffled` 順序整合、解決確定後の `request.resolved` 発行原則維持。 |
| 10 | **Replay** | 事前選択（切札・シナリオ・レア）＋先後順次公開＋対戦中任意選択を含む完全マッチの `DeterministicReplayRunner` 再現と最終 `StateHasher` 一致、探索シャッフルのシード決定論性。 |
| 11 | **Undo** | 初期公開直後・通常/即時誘発中断中・相手選択直後・墓地TOP待ちからの Undo 巻戻し→別手選択分岐の整合。 |
| 12 | **UI** | `TrumpSetupPanel` Pass & Play DOM 隔離、Desktop / Tablet / Smartphone 各解像度での `PlayerBoard` 切札領域・`DecisionPanel` `keyUnit` / `$S` / `$C` 操作の Vitest/Playwright 実操作検証。 |
| 13 | **統合** | `mast-extra` 公式 RulePackage の下での人間同士／AI対人／ランダム大量バトル（100戦超）での保存則・`TECHNICAL_ERROR` 0件完走。 |
| 14 | **回帰** | 既存7公式レギュレーション（`light-entry16` 〜 `mast-strategy`）および `core-battle` の全テスト完全維持、既存 Holdout / DNA / Evidence 非改変確認。 |

### 4.2 異常系・境界ケース検証チェックリスト（全グループ共通必須要件）

1. **条件不成立**: 解決直前に自分の表切札が `クローズ` / `切札破壊` で裏／墓地になり効果不発（Jack/King 召喚、`カウンター策士召喚` 等）。
2. **対象消失・効果条件不適合**: 対象消失時スキップとキー回収（`5.4.4`）、`修繕` の装備不可兵士指定時無処理。
3. **無効化**: `カウンター`, `罠カウンター`, `相殺`, `悪あがき`, `休戦`, `カウンター策士召喚` で無効化時のコスト非返還＋キーカード（`修繕` 墓地選択カード含む）の墓地戻り・独立後処理。
4. **即時処理・中断**: 即時アクション（直接・誘発とも）の Stage 非積載と効果途中/墓地 TOP 選択の一時停止・再開。
5. **切札の状態変化**: 表→裏→再オープン、未割当切札表化・裏化、`closeFog` 封印、2枚組墓地→再生サイクル。
6. **複数誘発**: 1事象複数誘発（`革命ドロー` 2回、`反撃` 2回、`魔王` `世代交代` 2回、エンド時4種重複）の `9.4.1` 解決順。
7. **複数カード移動**: `威圧`, `救済`, `リセット`, `悪あがき`, `内乱` 等でのバッチ墓地移動（`GraveTopCoordinator`）。
8. **非公開情報**: 裏切札、`援軍` 2枚、`救済` 順、手札、非TOP墓地、ライフ、未開封パックの非漏洩。
9. **勝敗判定境界**: 効果ダメージやコスト `$L`、ライフ1枚時 `援軍` でのライフ0到達時の勝敗・墓地TOP境界。
10. **カード保存則**: 全遷移後 `verifyCardConservation` による物理カード ID 不変自動検証。

### 4.3 主要リスクと緩和策・公式環境公開ゲート条件（CI/CD 責務分離準拠）

| リスク | 影響 | 緩和策 |
|---|---|---|
| **共通ファイルでの並行作業コンフリクト（`SIM-03`〜`SIM-07`, `#692`）** | 差分衝突や意図しない回帰 | 第1.4節の変更競合マトリクスで並行ペアを管理し、先行 PR マージ後の最新 `develop` 追従と再テストを徹底。 |
| **`SIM-05` 即時誘発途中中断の不備** | `幻影` や同時誘発の解決順序・Stage/Focus 破綻 | `SIM-05` を独立基盤 Issue として切り出し、必須 9 項目の受入条件と設計レビューを先行実施（特定切札分岐禁止）。 |
| **`trumps` 統一・`G-11` バッチ化時の既存テスト波及** | 既存 7 レギュレーション・作業 6 テストへの回帰 | `SIM-01` で最小差分・互換維持を検証し、回帰リスク大なら `G-11` を独立 Issue 分割。作業 6 境界を維持。 |
| **Core への特定切札ロジック混入** | 将来 `ドラフト` や新切札追加時の保守破綻 | `src/engine/` での個別切札/アクション ID 分岐（`trump.s2`, `pursuit` 等）を禁止し、宣言的 DSL 評価を強制。 |
| **裏切札・`援軍`・`救済` 順の漏洩** | 対戦公正性崩壊 | `PlayerObservation`・DOM・`GameLog`・`SemanticFingerprint` の対称プライバシーテストを必須ゲート化。 |

#### 公式 `mast-extra` 環境の公開ゲート条件（`dev-notes/ai-dlc.md` パターン B/D 準拠）
`SIM-15` 完了時および各実装 Issue 完了時、以下を満たした場合のみ公式 Playable 環境として `develop` へ公開・統合する：
1. 残存未確定 2 件（`U-01` `Q-008` 細部・`U-02` `Q-013` 細部）が該当 Issue（`SIM-08` / `SIM-14`）で確定・反映済みであること（※第10版 `#678` の公式全面統合は完了条件に含めない）。
2. 全 31 切札（＋`未割当の切札`）・全 57 専用アクション・特殊兵士 6 種・フォグ 1 種の YAML 定義および Core Flow 統合テスト PASS。
3. 全 14 検証区分テスト＋非公開情報保護テスト（P1/P2 対称）＋保存則テスト＋Replay/Undo E2E PASS。
4. `mast-extra` 大量自動対戦バッチで `TECHNICAL_ERROR`・保存則違反・無限ループ 0 件。
5. Desktop / Tablet / Smartphone 実機サイズ UI 動作確認完了。
6. 既存公式 7 レギュレーション全テスト・Build・`playable:check`・`compare:rules-vnext`・`scenario:rules-vnext` 完全 PASS。
7. 確認用 push による **`verify_simulator.yaml` 自動起動成功・検証済み Artifact 生成・`workflow_call` 経由の `refresh_docs`（`simulator-only`）自動公開成功・`playtest/build-sha.txt` と対象 SHA 一致・対象画面確認完了**（Simulator 公開のみを目的とした不要な手動 `refresh_docs` を実行しない）。
