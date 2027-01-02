# エクストラフレーム：設計

- Issue：[#691](https://github.com/BlackPoker/BlackPoker/issues/691)（親 [#690](https://github.com/BlackPoker/BlackPoker/issues/690)）
- 見た版：公式の YAML もシミュレーターも `c32bd508f`（第9.2版のシミュレーター [#708](https://github.com/BlackPoker/BlackPoker/pull/708) に、BP言語の検査 [#733](https://github.com/BlackPoker/BlackPoker/pull/733) を足したもの）
- ほかの資料：[一覧](./work7a_extra_frame_inventory.md)、[ルールの確認](./work7a_extra_frame_rule_questions.md)、[実装計画](./work7a_extra_frame_implementation_plan.md)

コードの場所は、行番号ではなく「ファイルと関数」で書きます。`src/` から始まるものは `tools/simulator/src/` です。
「段」は[実装計画](./work7a_extra_frame_implementation_plan.md)の番号です。段1は別の作業で進んでいるので、**始める前に、下の表の「段1」がもう直っているかを、その版で確かめてください。**

## 1. 守ること

- **切札やアクションの名前・ID を書いた分岐を、エンジンに作らない。** 動きは、全部 YAML（BP言語）から決まる。
- エクストラは**フレーム**で、フォーマットではない。対戦の形は「マスター＋エクストラ」（`mast-extra`）。
- 合法手は `LegalPatternGenerator` が出したものだけ。画面や AI の側で、使えるかどうかを決めない。
- 途中で止まって続ける仕組みは、今の `EffectContinuation` と `GraveTopCoordinator` を使う。切札用に別のものを作らない。
- 「即時」はステージに乗せない。「通常」は、効果からリクエストしたもの（追撃のアタック、修繕の装備）も、ステージに乗せる。
- カードの実物の ID は変えない。動かした後は、いつも `verifyCardConservation` で枚数が合う。
- 相手に見えないものは、画面、選択肢、記録、エラーの文のどれにも出さない。
- 作者の答えがない部品は作らない。公式の文が後から変わるものは、[公式の文と合わせるもの](./work7a_extra_frame_rule_questions.md#2-公式の文と合わせるもの)に書いておき、文が決まったら合わせる。
- 今ある7つのレギュレーションの動きと、過去の記録（`evidence/`、AI の DNA）は変えない。

## 2. 始め方と、見えるもの

### 2.1 始め方（公式 `frame.yaml` のエクストラ）

| 順 | すること | 今 |
|---|---|---|
| 1 | デッキ（40枚以上、Joker は2枚まで。最大54枚）から切札2枚を選び、裏向きで置く。同じスートどうし、同じ数字どうしでもよい | ある（`PreGameCardKinds.ts` の `trumpSelections`） |
| 2 | 残りから、最初の手札3枚を選ぶ | ある |
| 3 | 残りから、レアカード1枚を選び、裏向きで置く | ある |
| 4〜6 | 残りをシャッフルし、パック14枚、ライフ、手札4枚 | ある |
| 7 | ライフの上から、防壁（裏向き）と兵士（**裏向き**）を置く | ある（`preset.soldierFace`） |
| 8 | 先攻・後攻を決める | ある |
| 9 | 先攻が、兵士と切札1枚を表にする | ある（`OpeningCoordinator.ts`） |
| 10 | 後攻が、それを見てから、兵士と切札1枚を表にする | ある（同じ） |
| 11 | 始める（先攻が1枚引く） | ある（`applyGameStart`） |

決まったことは Q-001・Q-002 にあります。

### 2.2 9と10の作り方

**`GameSession` の中で、始まる前の選択を2回出します。** 先攻の選択 → 後攻の選択 → `applyGameStart` の順です。ほかの選択と同じ `DecisionRequest` にし、種類は `SETUP_SELECTION` です。何を選ぶかは `stepId`（今は `openTrump`）で分けるので、始まる前の選択が増えても、種類は増えません。兵士は選ぶ余地がないので、自動で表にします。

- 始めの案では、今ある `EFFECT_RESOLUTION` を使うことにしていました。これは解決中のリクエストを指す種類で、始まる前には指すものがないため、分けました。AI の入力の形は変わらず（知らない種類は0で入る）、再生は判断の種類を見ないので、広がりはありません。
- ここで表にしても、何も誘発しません。

- 良い所：再生、1つ戻す、AI どうしの対戦、画面のない対戦が、今の仕組みのまま動く。後攻が先攻の切札を見て選ぶことも、自然に書ける。
- 使わなかった案：対戦の前の画面で全部決める。先攻・後攻が対戦の前に決まってしまい、再生と AI と画面のそれぞれに、専用の作りが要る。

### 2.3 だれに見えるか

| 札 | 持ち主 | 相手 |
|---|---|---|
| 裏向きの切札 | 中身も見える | 枚数、場所、付いているクローズだけ |
| 表向きの切札 | 見える | 見える |
| 伏せてある兵士（7〜10の間） | 見える（個人公開） | 見えない |
| 2枚の兵士が防壁になったもの | 見える | 2体あることだけ |
| 援軍で見た2枚のうち、残した1枚 | 見える | 見えない（Q-012） |
| 救済とドレインで並べた順 | 決めた本人だけ | 見えない（Q-009。ドレインも同じに作った。#743） |
| 先読みで引いたカードと、ライフに戻したカード | 見える | 見えない。一番上と一番下のどちらに戻したかは見える（公式の文にはない。#746） |

もとは `public-level.csv` と、上の番号の答えです。

## 3. 今のコードで直す所（G-01〜G-11）

11月の番号のまま、`c32bd508f` で確かめ直しました。「直した（#718 の2）」「直した（#734）」は、その後に直したものです。

| 番号 | 何が起きるか | 場所 | 今 | 直す段 |
|---|---|---|---|---|
| G-01 | 切札の置き場の名前が2つある。始めるときは `trump: []`、使う側の多くは `trumps`。空の `trump` があると、`trumps` の切札の**能力が効かない**（要塞で確かめた。0点のはずが5点） | 書く側：`OfficialRegulationMatchSetup.setupDraftZones`、`ScenarioCompiler`、`createCoreBattlePlaytest`。両方見る側：`AbilityEvaluator.findActiveAbilities`、`TriggerResolver.evaluateActiveComponent` | 残っている | 1（[#719](https://github.com/BlackPoker/BlackPoker/issues/719) の1。`trumps` にそろえる） |
| G-02 | 枚数の確かめに切札が入っていない。切札を2枚置くと、すぐ「枚数が合わない」で止まる | `OfficialRegulationMatchSetup.ts` の `verifyCardConservation` | 残っている | 1（#719 の1） |
| G-03 | 相手の裏向きのカードの `kind`・`componentId`・`labels` が、そのまま見える。今は裏向きが防壁だけなので困らないが、切札では正体が分かる | `ObservationFactory` の `mapUnit` | **直した**（#734。裏向きの切札は、だれが見ても `trump.secretTrump`。相手の裏向きのユニットは、防壁のほかは種類を渡さない） | — |
| G-04 | 裏向きの切札の仮の ID が、盤面の指紋に残る | `SemanticFingerprintCalculator` の `registerObservationIds` | **直した**（#734） | —（段1の [#718](https://github.com/BlackPoker/BlackPoker/issues/718) の1と同じ種類） |
| G-05 | ステージの表示に、隠す前のリクエストを渡している | `CoreBattlePlaytest.tsx`、`ReplayViewerModal.tsx` から `StagePanel` | ユニットの ID は隠してから渡している（#718）。DD で捨てた札の名前は、リクエストに書かない（#734） | — |
| G-06 | 記録に `trump` という置き場がない。読む人に合わせて隠す処理もない | `CanonicalMatchLog.ts` の `CardZoneName`、`MatchLogRecorder.ts` の `validZones`、`ViewerAwareGameEventFormatter.formatCanonicalEvents`（`_viewerPlayerId` を使っていない） | 残っている | 1（置き場の名前。#719 の2）、2（読む人に合わせる） |
| G-07 | 部品の一覧を渡さないので、新しい兵士を兵士と見ない | `createObservation` を呼ぶ `GraveTopCoordinator`、`LegalPatternGenerator`、`PlayerObservationPresenter`、`CoreBattlePlaytest.tsx`、`ReplayViewerModal.tsx` | **直した**（#734。全部の呼び出しで渡す） | — |
| G-08 | 盤面のハッシュに、パックとレアカードが入っていない | `StateHasher.ts` | **直した**（#718 の2。フォグの2枚目からも入れた。循環の検出と AI の指紋も同じ） | — |
| G-09 | 対象に切札を選べない。知らない種類の対象を書くと、**確かめずに通る** | `ActionTargetService.enumerateCandidatesForDefinition`、`ActionRequestValidator.validateActionRequest` | **直した**（#734。探す所は `unitLookup.ts`、種類を決める所は `targetConditionUtils.ts` の `resolveTargetType` の1つずつ。知らない種類はエラーで止める） | — |
| G-10 | コスト S と C が、画面の支払いの説明に出ない | `DecisionPanel.tsx` の `formatCostPaymentDisplay` | **直した**（S は #734、C は #739） | — |
| G-11 | ① 2枚以上を同時に墓地に移すとき、1枚ずつ動き、最後の1枚が一番上に決まる。公式は「同時なら、移すカードから1枚を選んで一番上に置く」（`common-etc.rst`）。当たるのは2つ。<br>・手札を捨てる効果。**今遊べるエンドの7枚調整も同じ**<br>・コスト DD（クイックオープン）と SS（魔王召喚、巨人召喚）の支払い | `commandHandlers.ts` の `discardCardsHandler`、`CostResolver.ts` の `paySelection` と `pay` | **直した**（#718 の2） | — |
| | ② 世代交代で墓地に移したカードが、記録に出ない | `takeUntilLegacyCardHandler` | **直した**（#718 の2。1枚ごとに `card.moved` を出す） | —。「まとめて移す」には変えない（[理由](./work7a_extra_frame_rule_questions.md#6-決まらないが今の動きに合わせるもの)） |
| | ③ 全体に効く除去を1枚ずつ移していた | `moveMatchingUnitsToGraveyardHandler` | **直っている**（まとめて移し、一番上を選ぶ） | — |

G-11① の、コストの決め方（#718 の2で、このとおりに直した）

- 1回で払う DD の2枚、SS の2体、DL の2枚は、同時に墓地に移すとみる（作者の回答、2026-12-24。Q-015）。DL だけは、手札、ライフの順に1枚ずつ移していたので、#755 で直した。
- 選ぶのは、払ったとき（効果より先）。公式の文が「カードを墓地へ移すとき」に選ぶと言っているため。
- 公開しているレギュレーションのアクションに、DD、SS、DL はない（エクストラのクイックオープンは DD。#734。クイック防壁設置は DL。#736）。試験用のアクションで確かめてある（`graveTopOnSimultaneousMove.test.ts`）。
- 捨てた手札の名前は、墓地の一番上になったときだけ、ステージの Cost 欄（`paidCostSummary`）と2人共通の記録に出す。DD は「手札2枚 破棄」（#734）、DL は「手札1枚 破棄」（#736）とだけ書く。書くのは、払った人が一番上を選ぶ前なので、どの札が一番上かは、まだ決まっていない。

### 今回、新しく見つけたもの

| 何が起きるか | 場所 | 直す段 |
|---|---|---|
| 要塞が、死の槍を防げないことがある（Q-011）。公式は「効果を発揮する直前に」場を見るが、ダメージのときに見ている | `AbilityEvaluator.shouldPreventDamage` | **直した**（#734。`CommandRegistry.resolveRequest` で、効果の直前に1回だけ決める） |
| J の兵士のサイズが11にならず、カードの合計になる | `AbilityEvaluator.calculateUnitSize` | **直した**（#746。`properties.size` に数があれば、それを使う） |
| 装備兵の条件が「2枚以上」だけで、「同じスート」がない。J の兵士や魔王・巨人も当てはまり、「2つに当てはまる」エラーになる | `official-base.yaml` の `character.armedSoldier`、`characterUtils.ts` の `resolveComponentForUnit` | **直した**（#746。公式の文「同じスートを2枚以上」のとおり、`cards.sameSuit` を足した） |
| フレームに部品を足す場所がない。`inherits` と書いても、黙って無視される | `RegulationDefinition.ts` の `FrameDefinition`、`RegulationRulePackageSelector.selectRulePackage` | **直した**（#734。`components` に書く） |
| 1つでもエクストラの定義を入れると、公式との突き合わせの試験が、残り全部（約280件）で落ちる | `officialYamlParity.ts` の `PARITY_UNSUPPORTED` | **直した**（#734。まだ足していないものを、一覧に1つずつ書く。10章） |

## 4. 共通の機構（M1〜M8）

| 番号 | 中身 | 段 |
|---|---|---|
| M1 | 切札の置き場、表裏で名前と能力が変わる仕組み、「自分の表切札に○○がある」、切札を対象に選ぶ | 2、3 |
| M2 | 始め方。選ぶ画面、裏向きの兵士、順に表にする | 2 |
| M3 | ラベル、キーユニット、コスト C | 4 |
| M4 | 2枚の兵士、2つのスート、決まったサイズ、装備できない、対象にならない、8つの領域から探す、できる限りアタック | 7、8 |
| M5 | 新しい誘発のきっかけ、即時の誘発が途中で止まる仕組み | 1、5、7 |
| M6 | 効果の中のリクエスト、直接だけを数える回数、ステージから選ぶ、数を選ぶ、相手が選ぶ、自分だけ見る、順番を決める | 5、6、7 |
| M7 | 隠すもの、画面、記録、再生 | 1〜9 |
| M8 | 表の間だけ続く能力（革命、要塞、喪失、クローズ） | 2、3 |

## 5. 切札の置き場と動き

- 置き場は `player.trumps`。1枚ごとに、今の `Unit` と同じ形（`unitId`、`componentId`、`face`、`cards` など）で持つ。
- **何の切札かは、表裏とカードから毎回決める**（4.1.3）。裏なら `trump.secretTrump`、表なら当てはまる表切札。`matchesUnitCondition` は、`zone: trump` と `componentType: trump` を渡せば、そのまま使える（確かめた）。
- 能力とラベルも、そのたびに計算する。`unit.labels` に書き足すと、裏になったときに消し忘れるため。

| 動き | 起きる所 | 段 |
|---|---|---|
| 裏 → 表 | 始め方の9・10、クイックオープン、メインオープン | 2 |
| 表 → 裏 | クローズ | 2 |
| | 休戦、リセット（両者の全部） | 5 |
| | 追撃 | 6 |
| 切札 → 墓地 | 切札破壊 | 2 |
| | リセット、悪あがき（表裏を問わない） | 5 |
| | 魔王召喚、巨人召喚（見つからなかったとき）（済み #748） | 8 |
| 切札＋手札のカード → 場 | J の召喚8つ（済み #746）、カウンター策士召喚 | 7 |
| 墓地 → 表切札 | 再生4つ（済み #746） | 7 |
| 切札＋探したカード → 場 | 魔王召喚、巨人召喚。探した K が、もう1枚の切札のこともある（済み #748） | 8 |

切札をキーカードやコストにすること、表裏が変わったことで誘発することは、公式にありません。

## 6. 誘発と、途中で止まる仕組み

1. **きっかけ**：`actionResolved`（アクションが解決した）と `cardMoved`（カードが動いた）のほかに、次の3つが要る。
   - エンドをリクエストした（幻影、充足、手札補充、魔王の囁き）：段5。済み（#741、`actionRequested`）。エンドがステージに乗る前に、即時として解決する（Q-003）
   - 手札が捨てられた（暴動）：段5。済み（#741、`handDiscarded`）。**同時に捨てた分で1回**、枚数は `sourceEvent.payload.count`（Q-010）。起こすのは、公式の文が「捨てる」と書く所だけで、コスト D（`CostResolver`）と命令 `discardCards` の2か所。コスト DD を2回と数えるなら、`CostResolver` の1か所を変える
   - 特殊兵士が場から墓地に移った（再生4種）：段7。済み（#746、`unitMoved`）。**1体で1回**。カード1枚ごとに起きる `cardMoved` の後に起きる。墓地へ移ったカードのアクションなので、プレイヤーごとのアクションの一覧（`getPlayerActions`）に、自分の場の表のカードと墓地のカードの分も入れた
2. **だれの誘発か**：段1の [#722](https://github.com/BlackPoker/BlackPoker/issues/722) の1で、「ターンプレイヤーから順に、1人ずつ条件を見る」形に変わる。`controller` は YAML に書かず、「自分の」「対戦相手が」を条件に書く。書き方は、段1の後の `bp-language.md` を見る。
3. **即時の誘発の途中で選ぶ**：`TriggerProcessingCoordinator.processPendingTriggers` は、即時の誘発を自分で解決していて、途中の選択で `NonInterruptibleEffectExecutionError` を出す。段1の [#719](https://github.com/BlackPoker/BlackPoker/issues/719) の4で、直接の即時と同じ `CommandRegistry.resolveRequest` に渡す。当たるのは幻影と再生4種。
4. **順番**：即時 → ターンプレイヤー → メイン → 本人が選んだ順（[5-D-2]。#745 で直した。それまでは、先に誘発した順）。途中で新しく誘発しても、今の人の分を全部終えてから次の人に移る（公式の [5-4]〜[5-7]。#734 で直した）。コストで誘発したものは、もとのアクションの解決より先（[4] → [5] → [7]。同じ）。
5. **いつ見るか**：だれが・何を・どこからどこへ、は、出来事が起きたときに見る。「自分の表切札に「内乱」があり」のような今の置き場の条件（`activeComponent`）は、誘発チェックの始めに見る（済み #757、`TriggerResolver.confirmHeld`）。それまでは、リクエストバッファに保留（`held`）で置く。効果の途中で切札が裏になるアクションがあるため（リセットなど。Q-010）。出来事が起きたときに裏の切札は、保留にもしない。保留にするとリクエストの番号が1つ飛び、伏せた切札が何かが相手に分かる（`hiddenIds.test.ts`）。出来事の後、同じ効果の中で切札が表になるアクションを作るときは、ここを見直す。

即時の誘発が途中で止まったときに確かめること：①続きから再開する ②後ろで待つ誘発の順が変わらない ③途中で起きた誘発が、後から足される ④その間、ステージとフォーカスが動かない ⑤保存して戻しても同じ ⑥1つ戻して、別の手を選べる ⑦再生しても同じ ⑧相手の画面に、選んでいる中身が出ない ⑨キーカードの片づけが1回だけ。

## 7. 効果の命令

### 7.1 今の命令で足りるもの

今の36個のうち、`dealDamage`、`drawFromLife`、`moveToGraveyard`、`moveUnitToHand`、`setUnitState`、`setAllUnitState`、`summonUnit`、`deploySelectedCardsAsUnits`、`deployTopCardsAsUnits`、`moveMatchingUnitsToGraveyard`、`transformCharacter`、`takeUntilLegacyCard`、`cancelRequest` は、そのまま使えます。ただし `moveMatchingUnitsToGraveyard` で足りるのは、兵士だけ（威圧、魔王召喚）か防壁だけ（巨人召喚）のときです。両方を移すリセットは、7.2 で広げました（#741）。
**相手に選ばせる指定（`chooser`・`decisionPlayer`）は、もうあります。** 11月の資料では「足す」としていました。

### 7.2 広げるもの

| 命令・場所 | 足すこと | 使う切札 | 段 |
|---|---|---|---|
| 対象（`targets`） | 切札の置き場、表裏 | クローズ、切札破壊 | 2 |
| 対象 | 対象にならない兵士を外す（済み #748、`preventTargeting: {}`）。止まるのは、アクションの対象だけ。キーユニット、コスト、選ぶこと、全部に効く効果は止まらない | 魔王、巨人 | 8 |
| `createFog` | 切札に付けるフォグ（「表にできない」） | クローズ | 2 |
| 条件の式（`if`） | キーカードと対象の切札が同じか | 切札破壊 | 2 |
| 条件の式 | `keyUnit.size`（済み #739） | スラッシュ | 4 |
| 条件の式 | 両者の手札の枚数（済み #741、`self.hand.count` など） | 内乱 | 5 |
| 条件の式 | 自分の表切札に○○があるか。式でなく、命令 `checkActiveComponent`（7.3）で見る（済み #746） | J・K の召喚 | 7 |
| `amount` | 対象のリクエストのキーカードの合計 | 相殺 | 3 |
| 条件の式、`dealDamage` | 選んで墓地に移した兵士の数とサイズの合計（済み #741、`movedUnits.count`・`movedUnits.totalSize`）、捨てた枚数×2（済み #741、`times: 2`） | 瞬殺、暴動 | 5 |
| `moveMatchingUnitsToGraveyard` | 兵士と防壁を、まとめて同時に移せるようにする（済み #741、`componentType: character`）。2回に分けると、同時にならず、一番上を2回選ぶことになる | リセット | 5 |
| `selectUnits` | 対象を取るアクションの中でも、聞くようにする（済み #741） | 瞬殺 | 5 |
| `selectUnits` | 1体以上（済み #741、`min`）。選び方は1体ふえるごとに倍になるので、多いときは分けて聞く（済み #741、`askAtOnce`）。多くてもいくつか（済み #743、`max`）。両方の場から選ぶ（済み #746、`relation: any`）。装備の対象にできるかは、選ぶ条件でなく、命令 `checkActionTarget`（7.3）で見る | 瞬殺、幻影、ドレイン、破砕士召喚 | 5、6、7 |
| `selectCards` | 選ばなくてもよい（済み #741、`optional`）。足りなければ聞かない。対象の兵士と同じスート（済み #743、`sameSuitAsTarget`） | リセット、修繕 | 5、6 |
| `target`（命令の対象） | キーユニット（`moveUnitToHand` は済み #739、`transformCharacter` は済み #741）。選んだユニットは、`selectUnits` と `moveSelectedUnitsToGraveyard` で足りた（#746。相手のユニットも、持ち主の墓地に移せるようにした） | スイッチ、ファントムリバース、薙払、騎士召喚 | 4、7 |
| `discardCards` | まとめて捨てて、一番上を選ぶ（G-11①。済み #718 の2）。捨てたかを残す（済み #741、`resultId`） | リセット、悪あがき、エンド | 済み |
| コスト DD・SS の支払い（`CostResolver`） | 同上 | クイックオープン、魔王召喚、巨人召喚 | 済み（#718 の2） |
| `moveCard` | ライフの一番上と一番下を選べる（済み #746、`position`）。ドレインは、7.3 の命令にした（済み #743） | 先読み | 7 |
| `shuffleZone` | ライフのほかの領域。`shuffleZone` は広げず、同じシャッフルを `searchCard`（7.3）から使う（済み #748） | 魔王召喚、巨人召喚 | 8 |
| `summonUnitWithTrump` | キーカードのほかに、`searchCard` で見つけたカードも合わせられる（済み #748、`card`） | 魔王召喚、巨人召喚 | 8 |

### 7.3 新しく作るもの

名前は案です。**切札の名前を付けず、することの名前にします。**

| 命令 | すること | 使う切札 | 段 |
|---|---|---|---|
| `selectTrump`（済み #734） | 自分の切札から、表にできる（裏にできる）ものを1枚選ぶ。1枚だけなら聞かない | オープン2種 | 2 |
| `setTrumpFace`（1枚。済み #734）、`setAllTrumpFace`（両者の全部。済み #741） | 切札を表か裏にする。フォグの能力 `preventFaceUp`（クローズ）が付いたものは表にできない | オープン2種、クローズ、休戦、リセット、追撃 | 2 |
| `moveTrumpToGrave`（1枚。済み #734）、`moveMatchingTrumpsToGrave`（自分の、表裏とカードが当てはまるもの。済み #741） | 切札を、持ち主の墓地に移す | 切札破壊、リセット、悪あがき、K の召喚 | 2 |
| `moveSelectedUnitsToGraveyard`（済み #741） | 選んだ何体かを、まとめて墓地に移し、サイズの合計を残す | 瞬殺 | 5 |
| `transformSelectedUnits`、`selectUnitOrder`、`reorderUnits`（済み #741） | 選んだ兵士を防壁にする。自分の防壁の順番を1体ずつ選び、並べ替える | 幻影 | 5 |
| `requestAction`（済み #743） | 効果の中で、別のアクションをリクエストする。コストなし、キーカードは、選んだ自分の墓地のカード。ステージに乗り、無効にもされる。リクエストできるのは、直接・通常で、キーユニットのないアクションのうち、ユニットを対象に取りキーカードが1枚のものか、対象もキーカードもないもの（アタック。#757） | 修繕（装備）、追撃（アタック） | 6 |
| `checkActionTarget`（済み #743） | 対象のユニットを、ほかのアクションの対象にできるかを調べて残す。どれかのキーカードで対象にできればよい | 修繕 | 6 |
| `selectCards` の `top`（済み #757） | ライフの一番上から決まった枚数だけを見て、その中から選ぶ。中身を見るのは、選ぶ人だけ。1つの命令にまとめる案（`inspectAndSplitTopLifeCards`）はやめ、選ぶ → 出す（`deploySelectedCardsAsUnits` の `fromZone: life`）→ 残りを下に置く（`moveCard` の `fromPosition`）の3つに分けた | 援軍 | 6 |
| `setMatchingTrumpFace`（済み #757） | 自分の切札のうち、決まったカードのものを、表か裏にする | 休戦、追撃 | 5、6 |
| `moveMatchingUnitsToLife`、`moveSelectedUnitsToLife`（済み #743） | 当てはまるユニットを両者とも全部、または選んだ自分のユニットを、持ち主が決めた順でライフの一番上か一番下に置く。順は1枚ずつ、上から選ぶ | 救済、ドレイン | 6 |
| `checkActiveComponent`（済み #746） | 決まった切札が、今、表で置いてあるかを調べて残す。「切札の♠Jが表の場合」は、解決するときに見る | J の召喚9つ | 7 |
| `summonUnitWithTrump`（済み #746） | 自分の表切札とキーカードの2枚で、1体の兵士を出す | J の召喚9つ | 7 |
| `moveCardToTrump`（済み #746） | 墓地のカードを、表向きの切札にする | 再生4つ | 7 |
| `selectRequest`（済み #757） | 解決するときに、ステージのリクエストを1つ選ぶ。1つだけなら聞かない。なければ何も選ばずに進み、`cancelRequest` も何もしない | カウンター策士召喚 | 7 |
| `searchCard`（済み #748） | 8つの領域から、決まったカードを1枚探す。次に見る領域を、1つずつ選ぶ。見つけたら止める。見た非公開の領域をシャッフルする。1体を出すのは `summonUnitWithTrump`、なければ切札を墓地へ移すのは `moveMatchingTrumpsToGrave` | 魔王召喚、巨人召喚 | 8 |

`searchCard` で選べる領域は、まだ見ていない非公開の領域（ライフ、開けていないパック）と、そのカードが今ある領域です。中が見えている領域は、カードがなければ、見ても何も変わらないので出しません。選べる領域が1つなら、聞かずに見ます。

### 7.4 回数制限と、生まれ方

`usageLimit` に `counts: direct` と書くと、直接のリクエストだけを数えます（Q-004。済み #757）。アタックに書いてあります。「スピード」「タイミング」とは別のものです。
回数の制限があるアクションを `requestAction` でリクエストできるのは、`counts: direct` があるときだけです。ないものを書くと、`npm run rules:check` と、動かしたときのエラーで止まります。効果の中のリクエストには、`requestedBy`（どのリクエストの効果か）が付いています。

## 8. BP言語に足すもの（D1〜D7）

**手順**：①`src/data/rules-vnext-spec/bp-language.schema.json` に足す ②`npm run rules:docs` で仕様書の表を作り直す ③`npm run rules:check` で確かめる。コードだけに足すと `bpLanguage.test.ts` か `bpLanguageDrift.test.ts` が落ちます。今の書き方は [`bp-language.md`](./bp-language.md) にあります。

| 番号 | 足すもの | 段 |
|---|---|---|
| D1 | 切札の `unitCondition`。今の書き方で足りる。`revolution.yaml` と `fortress.yaml` の `card`・トップの `face` は**読まれない**ので、書き直す | 2 |
| D2 | 起動条件（`activationCondition`）の `activeComponent`。誘発条件と同じ書き方で、同じ関数（`hasActiveComponent`）で見る | 済み（#736） |
| D3 | `keyUnit` と、コスト `C` | 済み（#739） |
| D4 | 能力：ラベルを付ける（4。済み #739、`grantLabel`）、チャージの効果を止める（3。済み #736、`preventStateChange`）、表にできない（2）、決まったサイズ・装備できない（7。済み #746、`properties.size`・`preventTargeting`。2つのスートは、スートを見る所が全部のカードを見るので、書くことはない）、対象にならない（8。済み #748、`preventTargeting: {}`）・できる限りアタック（8。済み #748、`requireAction`。決まりは `requiredActions.ts` の1か所） | 2〜8 |
| D5 | 誘発の新しいきっかけ3つ（6章）。済み（#741・#746） | 5、7 |
| D6 | 選ぶ数（済み #741・#743）、ライフの上か下か（済み #743・#746、`position`）、カードごとに違う条件（`♠J と ♡2〜10`。済み #746、`cards.each`） | 5〜7 |
| D7 | アクションの種類（`type`）を2つ。**切札操作**（クイックオープン、メインオープン、クローズ、切札破壊、再生4種）と、**兵士起因**（スラッシュ、誘惑、交渉、スイッチ、転生召喚、粉砕、先読み、薙払） | 切札操作2、兵士起因4（どちらも済み #734・#739） |

D7 の直す場所は、スキーマの `type` と、能力 `costModifier` の `filter.actionType`（同じ一覧が2か所にある）、`officialYamlParity.ts` の `TYPE_LABEL` です。名前は `trumpOperation` と `soldierOrigin` です。
**`sorcery`（魔術）で代用しません。** 魔術士の能力は、種類が「魔術」の自分のアクションのコスト D をなくすので（[#711](https://github.com/BlackPoker/BlackPoker/issues/711) までは、種類が「魔法」でタイミングが「クイック」のもの）、クローズの D と、クイックオープンの DD まで消えてしまいます。`magic`（魔法）でも、公式との突き合わせが落ちます。

書き方の案です。D1 は今の形、ほかの名前は作るときに決めます。

```yaml
# D1（今の書き方。段2で revolution.yaml などをこの形に直す）
- id: trump.s2
  name: スラッシュ
  type: trump
  zone: trump
  unitCondition:
    face: up
    cards: { count: 1, suit: spade, rank: "2" }

# D2（中身は、今の誘発条件の activeComponent と同じ形）
activationCondition:
  activeComponent: { relation: self, zone: trump, component: trump.s4, face: up }

# D3
cost: C
keyUnit: { characterType: soldier, label: スラッシュ }

# D4
abilities:
  - grantLabel:
      target: { relation: self, characterType: soldier, suit: spade }
      label: スラッシュ
```

## 9. フレームの定義

- `src/data/regulations/frames/extra.yaml` と `regulations/mast-extra.yaml` を足す。レギュレーションの ID は `mast-extra`。
- `FrameDefinition` に `components`（切札・兵士・フォグ）を足し、`selectRulePackage` で、フォーマットの部品と合わせる。
- `FrameSetupDefinition` に、切札の枚数（2）、表にする枚数（1）、置いた兵士の表裏を足す。
- `inherits: strategy` は使わない。今の読み込みでは黙って無視されるため、**全部を書く**。書き漏らしは、公式との突き合わせの試験で見つかる。
- フレームに書くのは、できたものだけ。**切札は、そのアクションが全部そろってから足す。**
- 切札に選べる札は、フレームの `components` にある表切札から決める。別の一覧は作らない。「未割当の切札」（#757）があるので、今はどの札でも選べる。画面では、個別の切札30枚を先に出し、ほかの札は畳んだ欄に入れる。
- 遊べる一覧には、30枚がそろった #757 で出した（`RegulationValidator.ts` の `IMPLEMENTED_COMBINATIONS`）。それまでは `PlaytestEnvironmentController.ts` の `PREVIEW_ALLOWED_REGULATION_IDS` に入れて、`?preview=mast` で遊べるようにしていた。

## 10. 公式との突き合わせ

`src/cli/support/officialYamlParity.ts` は、公式の YAML と、フレームに入っているものを比べます。エクストラを1つでも足すと、足していないものが全部「違い」になります。段2で、次のように直します。

1. `PARITY_UNSUPPORTED.frames` から `extra` を外す。
2. `PARITY_UNSUPPORTED` のアクション・切札・兵士・フォグには、**まだ足していないものだけ**を残す。
3. フレームの顔ぶれは、その一覧を引いてから比べる。一覧にあるのに、もう足してあれば落とす。
4. 文面待ちのものは、一覧に、待つ Issue の番号を書く。

段が進むごとに一覧が短くなり、#757 で、エクストラの分は空になりました。残る `frames: ["draft"]` は、エクストラとは別のフレームです。

## 11. 画面、記録、再生、AI

| 所 | すること | 段 |
|---|---|---|
| 対戦の前の画面（`MatchSetupScreen.tsx`） | 切札を選ぶ欄を足す（欄は `PreGameCardSetupPanel.tsx` が共通。文と色の表 `preGameCardPanels.ts` に1行足す）。先に選んだ札は、後の欄で選べない。人どうしのときは、1人が全部の種類を選んでから、画面を1回だけ渡す（順は `usePreGameCardSetup.ts` が決める。種類ごとに渡すと、先に選んだ札が相手に見える）。初期盤面設定の中でも画面を渡すので、開いたら、後ろの選びかけは消す | 2 |
| 選んだ札の受け渡し | 切札・手札3枚・レアカードを、1つの値にまとめて運ぶ（[#719](https://github.com/BlackPoker/BlackPoker/issues/719) の3）。まとめ終わり、種類の表 `engine/regulation/PreGameCardKinds.ts` に、切札の行も足した。共有の URL は、切札の `tr1`・`tr2` が増えただけ | 2 |
| 盤面（`PlayerBoard.tsx`、`PlayerZoneStrip.tsx`） | 切札の置き場。名前、表裏、能力、付いたクローズ | 2 |
| 選ぶ画面（`DecisionPanel.tsx`） | 表にする切札を選ぶ（2。始まる前の選択は `SetupSelectionPanel.tsx`）、キーユニットと C（4）、何体か選ぶ（5）、並べる（5、6）、S（8） | 2〜8 |
| 記録 | 切札の表裏は、今ある `unit.transformed` と `card.revealed` で書く。切札だけの種類は作らない | 2 |
| シナリオビルダー（`ScenarioBuilderModal.tsx`） | 切札を置けるようにする。前に作った共有 URL は、そのまま読めるようにする | 2 |
| 再生、1つ戻す | 対戦の前に選んだ札を、再生の材料に足す。始め方の9・10は、ふつうの選択として残るので、足すものはない | 2 |
| シナリオ | 途中の盤面から始まるので、始め方の9・10（兵士と切札を表にする選択）は出さない | 2 |
| 大量の対戦（`OfficialRegulationMatchFactory.ts`） | 選んだ札は、`preGameSelections` で渡せる。**選ばずに始めたら、勝手に選ばず止める**（レアカードだけは、前からの既定の札）。自動で選ぶときは、`selectPreGameCardsAutomatically` を渡す（[#721](https://github.com/BlackPoker/BlackPoker/issues/721) の4）。作っている途中の形式は、`allowPreview`（コマンドは `npm run simulate:official -- mast-extra --preview`）を付けたときだけ動く | 2 |
| AI | 学習した AI（gen8、gen9）は `standard-pack` だけ。エクストラでは、今ある簡単な方針（`playtestConservative`、`firstLegal`、`seededRandom`）を使う。学習はしない。**AI の入力の形（特徴量）は変えない** | 2 |

アクションの一覧をプレイヤーごとに持つこと（[#722](https://github.com/BlackPoker/BlackPoker/issues/722) の2）も段2です。切札で、2人の使えるアクションが違うようになるためです。
