# BlackPoker シミュレーター：人間・AI共通Decision方式 仕様書

## 1. 概要

本ドキュメントは、BlackPoker シミュレーターにおける「人間・AI共通Decision方式」の設計仕様、アーキテクチャ、データモデル、および利用方法を定義するものです。

従来のシミュレーターでは、人間の画面操作（UIイベント）とAIの意思決定ロジックが異なる経路でルールエンジンに命令を発行する構成になっていましたが、本仕様により**「エンジンから合法な完成パターン全件を提示し、人間もAIも同じ合法手番号（`selectedPatternRef`）を選択してエンジンに返却する」**共通Decisionインターフェースへ移行しました。

---

## 2. アーキテクチャ

```text
       ┌───────────────────────────────┐
       │           GameState           │ (完全なゲーム内部状態)
       └──────────────┬────────────────┘
                      │
                      ▼
       ┌───────────────────────────────┐
       │      ObservationFactory       │
       └──────────────┬────────────────┘
                      │ (非公開情報: 相手手札等は HIDDEN 化)
                      ▼
       ┌───────────────────────────────┐
       │     LegalPatternGenerator     │ (アクション × キー × コスト × 対象)
       └──────────────┬────────────────┘
                      │
                      ▼
       ┌───────────────────────────────┐
       │        DecisionRequest        │
       │  - stateVersion / decisionId  │
       │  - observation (閲覧視点盤面) │
       │  - catalog (共有カタログ)     │
       │  - patterns (合法パターン配列)│
       └───────┬───────────────┬───────┘
               │               │
     (人間席)  │               │  (AI席)
               ▼               ▼
    ┌────────────────────┐   ┌───────────────────────────┐
    │   DecisionPanel    │   │     BlackPokerPolicy      │
    │ (React UI コンポ)  │   │ - FirstLegalPatternPolicy │
    │ 段階的絞り込み     │   │ - RandomPolicy            │
    │ Action→Key→Cost→Tgt│   │ - 将来の強化学習 / MCTS    │
    └──────────┬─────────┘   └─────────────┬─────────────┘
               │                           │
               └───────────────┬───────────┘
                               │
                               ▼
       ┌───────────────────────────────┐
       │       DecisionResponse        │
       │  - decisionId / stateVersion  │
       │  - selectedPatternRef (Index) │
       └──────────────┬────────────────┘
                      │
                      ▼
       ┌───────────────────────────────┐
       │        PatternExecutor        │ (バリデーション & リクエスト構築)
       └──────────────┬────────────────┘
                      │
                      ▼
       ┌───────────────────────────────┐
       │        CommandRegistry        │
       │ - createRequest               │
       │ - resolveTopRequest           │
       │ - paySelection (選択コスト消費│
       └───────────────────────────────┘
```

---

## 3. データ構造・型定義

### 3.1 共有カタログ (`DecisionCatalog`)

全パターンに完全な文字列やオブジェクトを複製して保持するとメモリおよびシリアライズ負荷が増大するため、全パターンで共有可能な要素をカタログ化し、パターン側からは 0 始まりのインデックス参照（`number`）で保持します。

```typescript
export interface DecisionCatalog {
  readonly actions: readonly ActionSelection[];
  readonly cardSelections: readonly CardSelection[];
  readonly unitSelections: readonly UnitSelection[];
  readonly costPayments: readonly CostPayment[];
  readonly targetSelections: readonly TargetSelection[];
  readonly effectSelections: readonly EffectSelection[];
  readonly orderSelections: readonly OrderSelection[];
}
```

### 3.2 コスト支払いモデル (`CostPayment`)

「どのカードを捨てるか」「どの防壁をドライブするか」「ライフを何点支払うか」を明示的に確定させた支払い要素です。

```typescript
export interface CostPayment {
  readonly discardedCardIds: readonly string[];
  readonly drivenBulwarkUnitIds: readonly string[];
  readonly sacrificedUnitIds: readonly string[];
  readonly lifeCount: number;
  readonly summary?: string;
}
```

### 3.3 合法完成パターン (`LegalPattern`)

1つの合法な手（キーカード、コスト支払い、対象選択がすべて確定したもの、またはパスなどの特殊選択）を表します。

```typescript
export type LegalPatternKind = "ACTION" | "PASS" | "EFFECT_SELECTION";

export interface LegalPattern {
  readonly patternId: string;
  readonly kind: LegalPatternKind; // "ACTION" | "PASS" | "EFFECT_SELECTION"
  readonly actionSelectionRef?: ActionSelectionRef;
  readonly keyCardSelectionRef?: CardSelectionRef;
  readonly keyUnitSelectionRef?: UnitSelectionRef;
  readonly costPaymentRef?: CostPaymentRef;
  readonly targetSelectionRef?: TargetSelectionRef;
}
```

- **`PASS` の扱い**: PASS はアクション（`ActionDefinition`）ではなく、Decision 上の選択肢種別（`kind: "PASS"`）として表現されます。架空の `action.pass` を YAML や `RulePackage` に追加することなく、人間と AI が統一してパスを選択できます。

### 3.4 プレイヤー視点盤面 (`PlayerObservation`)

観戦・判断を行うプレイヤー視点の読み取り専用盤面です。
対戦相手の非公開情報（手札カードの suit / rank / value など）は `visibility: "HIDDEN"` となり、外部から不正に参照できないよう保護されます。

見えない札とユニットは、ID からも中身が分からないように、名前を付け替えて渡します（`src/engine/decision/hiddenNames.ts`、#718）。

- 名前は、持ち主・置き場・並びの番号だけで作ります（例：`hidden-p2-hand-0`、`hidden-p2-field-2`）。札の本当の ID には、マークと数字が入っているためです。ユニットとフォグの本当の ID は、対戦の中の通し番号で（例：`unit-p1-12`、`src/engine/rules/unitIds.ts`）、札の ID は入っていません。それでも、伏せたユニットは番号で追えないように、付け替えます。
- 並びの番号なので、札が動くと名前も変わります。前の判断の名前を、後の判断で使うことはできません。
- 観測（`observation`）、候補の一覧（`catalog`）、手の名前（`patternId`）で、同じユニットは同じ名前になります。
- 対象にした後で場を離れたユニットは、観測では `hidden-gone-0` のような名前になります。
- 選んだものは、`PatternExecutor` と `CommandRegistry.resumeRequest` が、盤面が変わる前に本当の ID へ戻します。エンジンの中のリクエストや公式ログは、本当の ID のままです。

名前の付け替えは、伏せたユニットの置き場が増えても、書き足すものはありません。ただし、**ここで隠しているのは ID だけです**。ユニットの種類（`kind`・`componentId`）、ラベル、表示の文、並び順は、別に隠します。

- 表示の文：`ActionTargetService` は、選ぶ人から見えないユニットを「防壁②」のように番号で書きます。
- 並び順：選択肢は、見えるものだけで並べます（アクションの ID、手札、コスト、対象の順。対象は場とステージに並んでいる順）。
- 種類とラベル：伏せた切札は、だれが見ても「裏切札」（`trump.secretTrump`）で、持ち主にだけ札が見えます（`src/engine/rules/trumpUtils.ts`、#734）。相手の伏せたユニットは、防壁なら防壁、ほかは「裏向きのユニット」とだけ渡します。

漏れは `src/tests/decision/hiddenIds.test.ts` で調べています。見えない札の ID と名前が出ていないことと、相手の見えない札（手札、伏せたユニットの札、伏せた切札、ライフ、パック、レアカード）を入れ替えても、選ぶ人に渡す依頼の全部が1文字も変わらないことの2つです。相手のキーカードの見せ方は決まっていないので、調べていません。

---

## 4. コアフロー統合と判断サイクル

### 4.1 チャンスとリクエストのフロー
コストやキーカードで何かが誘発したときは、4.3 の処理を先に行い、その後で、即時なら解決し、通常ならステージに積みます（公式のコアフローの [4] → [5] → [7]／[9]。待っている間のリクエストは `GameSession` の `heldRequest`）。

1. **通常アクション（`speed: normal`）**:
   - `ActionRequest` を生成して `stage` に積載（**未解決**のまま保持）。
   - **チャンスは現在のプレイヤーが維持**（相手へ移さない）。
   - 連続PASSカウントをリセット。
   - 同じプレイヤーに次の `DecisionRequest`（さらに積めるアクション ＋ PASS）を提示。
2. **即時アクション（`speed: immediate`）**:
   - リクエスト生成後ただちに解決（`resolveTopRequest`）。
   - **チャンスは現在のプレイヤーが維持**。
3. **パス（`kind: "PASS"`）**:
   - プレイヤーがパスを選択した場合のみ、チャンスを次のプレイヤー（相手）へ移動。
   - 連続PASSカウントを +1。

### 4.3 誘発リクエストバッファの処理（公式ルール9.4.1）
1. `actionResolved` や `cardMoved` 等のイベントによって `requestBuffer` に誘発リクエストが格納されます。
2. `GameSession.advance()` 内で以下の公式順序に従って処理されます：
   - **スピード**: `speed: immediate` (即時) → `speed: normal` (通常)
   - **プレイヤー順**: `turnPlayer` からターン順
   - **タイミング**: `timing: main` → `timing: quick`
   - 途中で新しく誘発しても、今のプレイヤーの分を全部終えてから、次のプレイヤーへ移ります（[5-4]〜[5-7]）。今処理している組は `requestBuffer.current` に残すので、選択で止まっても、保存して戻しても、続きから処理します。
3. **即時誘発**: stage を経由せず、即時アクションと同じ `CommandRegistry.resolveRequest` で解決。効果の途中で選択が必要なら `DecisionRequest` を返して止まり、応答の後に続きから進む（残りの誘発はバッファで待つ）。
4. **通常誘発**: stage へ積載（未解決）。その後、コントローラーにチャンスが移り、クイック割り込みまたはパスの機会が与えられます。

---

## 5. テスト・検証実績

`src/tests/decision/` 配下に包括的な自動テストを追加し、全要件の動作を保証しています。

| テストファイル | 検証項目 | 結果 |
|:---|:---|:---:|
| `triggerBufferFlow.test.ts` | 公式ルール9.4.1順序処理（即時先行、ターン順、main→quick）、block/damageJudgeの直接Decision除外、bufferからstageへの移送・未解決保持、アタック時アタッカー存在チェック、二重解決防止 | PASS |
| `coreFlow.test.ts` | 通常アクション積載（未解決）、チャンス維持、PASSによるチャンス移動、全員連続PASSでのstageトップ1件解決、即時アクション即解決、PASSの非アクション性 | PASS |
| `legalPatternGenerator.test.ts` | アップアクションの8パターン/12パターン完全生成、カタログ参照、ソート再現性、PASSパターン付与 | PASS |
| `costPaymentEnumerator.test.ts` | Dコスト（キーカード除外）、Bコスト（防壁ドライブ）、複合コスト（D+B）の列挙 | PASS |
| `patternExecutor.test.ts` | 選択したコストカード（♣2）のみが消費され他の手札（♢3）が残ること、効果解決 | PASS |
| `gameSession.test.ts` | 進行ループ、古いバージョンや不正インデックスの拒否 | PASS |
| `humanAiParity.test.ts` | 人間とAIが同一パターンを選択した場合の盤面完全一致 | PASS |
| `observation.test.ts` | 対戦相手の手札非公開情報保護（HIDDEN化） | PASS |

- **全テスト結果**: 27テストファイル、142テスト 全件成功
- **TypeScript ビルド**: エラー 0 件 (`tsc && vite build`)
- **シナリオ実行**: 全シナリオ（アップ、ダウン、ツイスト、アタック、ブロック、ダメージ判定等）正常完了
- **新旧YAML比較**: 差分なし
