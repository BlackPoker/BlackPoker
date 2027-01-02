# BP言語の仕様書

Simulator のルールの YAML（`src/data/rules-vnext/`）の書き方です。カードの効果を、日本語の文ではなく、命令を並べて書きます。この書き方を、仮に「BP言語」と呼びます。

- **ルールの正本は、公式ルールの文です。** ここは「BP言語でどう書くか」の決まりで、遊び方を決めるものではありません。食い違ったら、公式ルールが正しいものとします。
- **項目の表は、自動で作っています。** 元は [`src/data/rules-vnext-spec/bp-language.schema.json`](../src/data/rules-vnext-spec/bp-language.schema.json) です。同じ元を使って、YAML の書き間違いも調べます。
- 公式の YAML（一覧の PDF とサイトの元）の書き方は、[公式の YAML の書き方](../../actionlist/YAML.md)にあります。

## 目次

1. [書き方を変えるとき](#1-書き方を変えるとき)
2. [1つ読んでみる](#2-1つ読んでみる)
3. [効果が解決する順番](#3-効果が解決する順番)
4. [アクションの項目](#4-アクションの項目)
5. [命令](#5-命令)
6. [言葉と式](#6-言葉と式)
7. [コンポーネントの項目](#7-コンポーネントの項目)
8. [YAML の外で決まっていること](#8-yaml-の外で決まっていること)
9. [書いても読まれない項目](#9-書いても読まれない項目)
10. [検査が調べること、調べないこと](#10-検査が調べること調べないこと)

## 1. 書き方を変えるとき

| すること | 手順 |
|---|---|
| アクションを直す | `src/data/rules-vnext/examples/` の YAML を書き、`npm run rules:check` で調べる。使っているアクションの一覧が変わるので、`npm run rules:docs` も動かす |
| アクションを足す | 上と同じことをして、使えるフォーマットかフレームの一覧（`src/data/regulations/formats/`、`frames/`）の `actions` に `id` を足す。足さないと対戦に出ない |
| コンポーネントを足す | 上と同じことをして、使えるフォーマットの `components` に `id` を足す。足さないと、エラーは出ずに、別のものとして場に出る |
| 命令や引数を足す・変える | コードを変え、元のファイル（`bp-language.schema.json`）に説明を書き、`npm run rules:docs` を動かす |
| 説明だけを直す | 元のファイルを直し、`npm run rules:docs` を動かす。この仕様書の表を直接直しても、次に作り直すと消える |

やり忘れると、`npm test` が失敗します（`bpLanguage.test.ts`、`bpLanguageDrift.test.ts`）。

VS Code では、YAML 拡張機能（Red Hat）を入れると、書いている所に説明と候補が出ます（設定は `.vscode/settings.json` にあります）。

## 2. 1つ読んでみる

カウンターの YAML です。

<!-- generated:start example -->

```yaml
actions:
  - id: action.counter
    name: カウンター
    type: sorcery

    request:
      trigger: direct
      speed: normal
      timing: quick

    cost: D

    key:
      id: key
      count: 1
      condition:
        card:
          suit: club
          rank: "A..10"
          zone: hand

    targets:
      - id: targetRequest
        type: request
        condition:
          keyCards:
            count: [1, 2]
          counterableOnly: true

    text:
      effect: |-
        次のいずれかの場合、対象のリクエストを無効にする。
        ・対象のリクエストのキーカードが1枚かつこのリクエストのキーカードの数字が対象のリクエストのキーカードの数字以上
        ・対象のリクエストのキーカードが2枚

    effect:
      - if:
          condition: "targetRequest.keyCards.count == 2 || key.rankValue >= targetRequest.keyCards.first.rankValue"
          then:
            - cancelRequest:
                target: targetRequest
```

<!-- generated:end example -->

- `request`：プレイヤーが選んで使う（`direct`）。ステージに乗る（`normal`）。クイックのタイミングで使える（`quick`）。
- `cost`：コストは `D`。
- `key`：キーカードは、手札の♣の A〜10 を1枚。
- `targets`：キーカードが1枚か2枚のリクエストを対象に取る。カウンターの対象にならないアクションは選べない（`counterableOnly`）。
- `text`：人が読むための文。**対戦の動きには使わない。** 動きを決めるのは、下の `effect` だけ。
- `effect`：対象のキーカードが2枚か、自分のキーカードの数字が対象のもの以上なら（`if` の `condition`）、対象のリクエストを無効にする（`then`）。

`effect` の中の `targetRequest` は、「対象のリクエスト」を指す決まった言葉です。ほかの言葉は「[言葉と式](#6-言葉と式)」にあります。

## 3. 効果が解決する順番

1. **リクエストする。** タイミング、起動条件、キーカード、コスト、対象を確かめ、コストを払う。コストで何かが誘発したら、先にそれを処理する。
   - `speed: normal` なら、ステージに乗る。全員がパスするたびに、ステージの一番上の1つが 2 に進む。
   - `speed: immediate` なら、すぐに 2 に進む。
2. **対象を確かめ直す。** リクエストの後に対象がいなくなったり、条件に合わなくなったりしていたら、効果は起きない（4 に進む）。
3. **`effect` を、上から順に行う。** プレイヤーが選ぶ命令（`select` で始まるもの）に来ると、そこで止まって待つ。選んだ結果は、後の命令が `selection.名前` で使う。
4. **キーカードを墓地に移す。** 効果がキーカードをほかの場所に動かしていたら（場に出した、フォグに置いたなど）、動かさない。

### 誘発したアクション

出来事が起きるたびに、ターンプレイヤーから順に、その人が持つアクションの `triggerCondition` を見ます。合えば誘発して、**そのアクションを持っているプレイヤーがコントローラーになります**（だれのターンでも、チャンスがなくてもよい）。アクションの一覧は、プレイヤーごとに持ちます。共通のアクションは2人とも持ち、切札の `actions` に書いたアクションは、その切札を持つ人だけが持ちます。共通のアクションも、2人が同じ切札を持つときの切札のアクションも、2人で持っているので、「自分の」「対戦相手が」「ターンプレイヤーであり」は、必ず `triggerCondition` に書きます。

| 公式の文 | 書き方 |
|---|---|
| ターンプレイヤーであり / 非ターンプレイヤーであり | `turnRelation: { relation: turnPlayer }` / `{ relation: nonTurnPlayer }` |
| 自分の表切札に「○○」があり | `activeComponent: { relation: self, … }` |
| 自分の場から墓地に移った | `fromZone: field`、`toZone: grave`、`card: { owner: self }` |
| 対戦相手が手札を捨てた | `fromZone: hand`、`toZone: grave`、`card: { owner: opponent }` |

誘発したものは、たまります。たまったものは、アクションをリクエストしてコストを払った後、通常のアクションがステージに乗った後、アクションが解決した後に、全部処理します（公式のコアフローの [5] 誘発チェック）。

1. 即時（`immediate`）を、ターンプレイヤーから順に、1人ずつ処理する。1人の中では、メイン（`main`）を全部、次にクイック（`quick`）を全部。途中で新しく誘発したものがその人のものなら、それも終えてから、次の人に移る。
2. 即時がなくなったら、通常（`normal`）を、同じ順で処理する。
3. 同じ人の、同じスピードとタイミングのものが2つ以上あれば、次に処理するものを、その人が選ぶ（[5-D-2]）。1つ処理するごとに、残りから選ぶ。選択肢は、先に誘発した順に並ぶ。
   - 同じアクションが2つあっても、どちらを先にしても区別がつかなければ、1つの選択肢にまとめる。残りが1つの選択肢だけなら、聞かない。
   - `effect` が `sourceEvent.…` を読んでいて、その値が違えば（捨てた枚数の違う「暴動」など）、同じアクションでも別の選択肢になる。

- 即時のものは、取り出したらすぐに解決します。
- コストやキーカードで誘発したものは、元のアクションの解決や、ステージに乗せることより先に処理します。
- 通常のメインは、ステージが空でなければ捨てます。1つの出来事で2人のメインが誘発したら、ターンプレイヤーのものだけが乗ります。
- そのほかの通常のものは、取り出した順に**ステージに乗せる**だけです。解決するのは、**最後に乗せたものから**です。

## 4. アクションの項目

表の「省略すると」が空のときは、その項目がないものとして扱います。

<!-- generated:start action -->

<a id="action"></a>

### アクション

アクション1つの定義。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | アクションの名前（コードと記録が使う）。ほかと重なると、読み込むときにエラーになる。 |
| `name` | 文字 | **必ず書く** | 画面に出る名前。 |
| `ruby` | 文字 |  | **書いても読まれない。** 読みがな。 |
| `type` | `basic`：基本<br>`summon`：召喚<br>`magic`：魔法<br>`sorcery`：魔術<br>`triggered`：誘発魔法<br>`packOperation`：パック操作<br>`rareCardOperation`：レアカード操作<br>`trumpOperation`：切札操作<br>`soldierOrigin`：兵士起因 | **必ず書く** | アクションの種類。<br>`triggered` にすると、`request.trigger` が何でも誘発として扱い、プレイヤーは選べない。<br>魔術士の能力（自分のコスト D をなくす）は、ここが `sorcery` のアクションにだけ効く。 |
| `uncounterable` | `true`・`false` | カウンターの対象になる | `true` なら、カウンターの対象にならない。 |
| `request` | [リクエスト（`request`）](#request) | **必ず書く** | リクエストのしかた。 |
| `cost` | 文字 | コストなし | コスト。次の記号を並べて書く（例：`BBL`）。`B`：防壁を1体ドライブする。`L`：1点ダメージを受ける。`D`：手札を1枚捨てる。`S`：キャラクター1体を墓地に移す。`C`：キーユニットをドライブする。<br>`C` は `keyUnit` と一緒に書く。どちらか片方だけでは書けない。チャージ状態のキーユニットだけが払える。<br>誘発したアクションでは、即時なら払い、通常なら払わない。 |
| `key` | [キーカード（`key`）](#key) | キーカードなし | キーカード。<br>誘発するアクションには書けない。 |
| `keyUnit` | [キーユニット（`keyUnit`）](#keyUnit) | キーユニットなし | キーユニット。<br>誘発するアクションには書けない。 |
| `targets` | [対象（`targets` の中の1つ）](#target) の並び | 対象なし | リクエストのときに選ぶ対象。<br>**書けるのは1つだけ。** 2つ書いても、1回のリクエストで選べる対象は1つ。誘発するアクションには書けない（選べず、効果が起きない）。 |
| `activationCondition` | [起動条件（`activationCondition`）](#activationCondition) | 条件なし（いつでも選べる） | 起動条件。リクエストするときに見る。<br>誘発するアクションには書けない。合わないと、対戦がエラーで止まる。 |
| `triggerCondition` | [誘発条件（`triggerCondition`）](#triggerCondition) | 誘発しない | 誘発条件。`request.trigger: triggered` のアクションに書く。 |
| `text` | [アクションの文（`text`）](#actionText) |  | **書いても読まれない。** 人が読むための文。 |
| `effect` | [命令の並び](#effect) | **必ず書く** | 効果。上から順に行う。 |

<a id="request"></a>

### リクエスト（`request`）

いつ、だれが、どの速さでリクエストするか。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `trigger` | `direct`：直接。プレイヤーが選ぶ<br>`triggered`：誘発。`triggerCondition` を満たすと自動で起きる | **必ず書く** | きっかけ。 |
| `speed` | `normal`：通常。ステージに乗る<br>`immediate`：即時。ステージに乗らず、すぐに解決する | **必ず書く** | スピード。 |
| `timing` | `main`：メイン。自分のターンで、チャンスを持ち、ステージが空のとき<br>`quick`：クイック。チャンスを持っているとき<br>`block`：チャンスを持ち、ステージが空のとき。今は使っていない<br>`damageJudge`：`main` と同じ条件。今は使っていない | **必ず書く** | タイミング。<br>誘発では、`main`・`block`・`damageJudge` をメインとして扱う。誘発した通常のメインは、ステージが空でなければ捨てる（メインが2つ誘発すると、後のものは捨てる）。 |
| `usageLimit` | [使える回数（`usageLimit`）](#usageLimit) | 何回でも | 使える回数。 |

<a id="usageLimit"></a>

### 使える回数（`usageLimit`）

同じプレイヤーが、同じアクションを使える回数。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `scope` | `turn`：1ターンの間 | `turn` | 数える期間。<br>コードが数えるのは `turn` だけ。`match`（1試合の間）と書くと、制限がなくなる。 |
| `max` | 整数 | `1` | 回数。 |
| `counts` | `direct`：直接のリクエストだけを数える。ほかのアクションの効果でリクエストされた分（追撃のアタック）は数えず、回数を使い切った後でもリクエストできる | ほかのアクションの効果（`requestAction`）では、リクエストできない | 何を数えるか。 |

<a id="key"></a>

### キーカード（`key`）

リクエストに使うキーカードの条件。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 |  | **書いても読まれない。** 人が読むための名前。効果の中で使う言葉は `key` と `keyCards` に決まっていて、ここで名前を付けても変わらない。 |
| `count` | 整数 | `1` | 枚数。 |
| `condition` | [キーカード1枚の条件](#keyCondition) |  | 全部のキーカードに同じ条件を付けるとき。どのカードでもよいなら、`card: {}` と書く。<br>`condition` か `conditions` の、どちらか1つを必ず書く。どちらもないと、そのアクションは選べない。 |
| `conditions` | [キーカード1枚の条件](#keyCondition) の並び |  | 1枚ごとに違う条件を付けるとき。カードを出す順番は問わない。<br>並べる数は `count` と同じにする。違うと、何を出しても使えない。 |
| `sameSuit` | `true`・`false` | 問わない | `true` なら、全部同じスートに限る。 |
| `sameRank` | `true`・`false` | 問わない | `true` なら、全部同じ数字に限る。 |
| `visibilityOnRequest` | `hidden`：見せない<br>`public`：両方のプレイヤーに見せる | `hidden` | リクエストしたとき、キーカードを相手に見せるか。 |

<a id="keyCondition"></a>

### キーカード1枚の条件

キーカード1枚の条件。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `card` | 項目の集まり | **必ず書く** | カードの条件。`suit`、`rank`、`zone` を書く。 |
| `card.suit` | [スートの条件（`suit`）](#suitCondition) | どのスートでもよい | スート。並べて書くと、どれかに当てはまればよい。 |
| `card.rank` | [数字の条件（`rank`）](#rankCondition) | どの数字でもよい | 数字。1つ（`"A"`、`"5"`、`"Joker"`）、範囲（`"2..10"`、両端を含む）、並び（`["J", "Q"]`、どれか）で書く。 |
| `card.zone` | `hand`：手札<br>`rare`：レアカード置き場 | `hand` | キーカードを出す場所。1つのアクションの中では、全部同じにする。 |

<a id="keyUnit"></a>

### キーユニット（`keyUnit`）

リクエストに使うキーユニットの条件。**自分の場**から、書いた条件を全部満たすユニットを1体選ぶ。公式の「〈…〉 を持つ兵士1体」は `characterType` と `label` で、「「…」1体」は `component` で書く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `characterType` | `soldier`：兵士（一般兵、英雄、エース、魔術士、装備兵）<br>`bulwark`：防壁 |  | 兵士か防壁か。 |
| `component` | 文字 |  | コンポーネントの `id`。 |
| `label` | 文字 | ラベルを問わない | 表切札の能力 `grantLabel` で与えられたラベルを持つものに限る。 |

- キーユニットはキーカードではないので、解決しても墓地に移さない。
- 向きの条件は書かない。ドライブ状態のものが選べないのは、コスト `C` を払えないため。

<a id="suitCondition"></a>

### スートの条件（`suit`）

スート。並べて書くと、どれかに当てはまればよい。

| 書き方 | 意味 |
|---|---|
| `spade` | ♠ |
| `heart` | ♡ |
| `diamond` | ♢ |
| `club` | ♣ |

<a id="rankCondition"></a>

### 数字の条件（`rank`）

数字。1つ（`"A"`、`"5"`、`"Joker"`）、範囲（`"2..10"`、両端を含む）、並び（`["J", "Q"]`、どれか）で書く。

- 引用符を付ける。`rank: 5` のように数で書くと、エラーになる。
- 並びの中に範囲は書けない。
- 範囲は、小さいほうを先に書く（A は1、J は11、Q は12、K は13）。
- 範囲に Joker は入らない（Joker は 0 として数える）。

<a id="target"></a>

### 対象（`targets` の中の1つ）

リクエストのときに選ぶ対象。解決するときにも同じ条件を確かめ、合わなくなっていたら、効果は起きない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | 対象の名前。<br>効果の中の言葉は種類で決まる（ユニットは `target`、リクエストは `targetRequest`、プレイヤーは `targetPlayer`）。`id` を変えても、効果の中の言葉は変わらない。 |
| `type` | `unit`：場のユニットか、切札<br>`request`：ステージのリクエスト<br>`player`：プレイヤー | `condition` から決まる（`type`、または `component`・`componentType` があるとき） | 対象の種類。新しく書くときは、必ずここに書く。 |
| `condition` | [対象の条件（`targets` の `condition`）](#targetCondition) | その種類なら何でもよい | 対象の条件。 |

<a id="targetCondition"></a>

### 対象の条件（`targets` の `condition`）

書いた条件を全部満たすものだけを選べる。対象の種類ごとに、使える項目が違う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `type` | `unit`・`request`・`player` |  | 対象の種類の、別の書き方。`targets` の `type` に書くほうを勧める。 |
| `component` | 文字 |  | （`unit`）コンポーネントの `id`。 |
| `componentType` | `character`：キャラクター<br>`trump`：切札（切札の置き場から選ぶ） |  | （`unit`）コンポーネントの種類。<br>切札を対象にするときは、必ず `trump` と書く。書かなければ、場のユニットだけが対象になる。 |
| `face` | `up`：表向き<br>`down`：裏向き | 表裏を問わない | （`unit`）表裏。表切札は `componentType: trump` と `face: up`。 |
| `characterType` | `soldier`：兵士（一般兵、英雄、エース、魔術士、装備兵）<br>`bulwark`：防壁 |  | （`unit`）兵士か防壁か。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態<br>または、その並び |  | （`unit`）向き（チャージ状態かドライブ状態か）。並べて書くと、どれかでよい。 |
| `relation` | `self`：自分<br>`opponent`：対戦相手 |  | （`unit`・`player`）だれの場のユニット（切札）か。プレイヤーのときは、だれか。 |
| `owner` | `self`・`opponent` |  | （`unit`）`relation` の別の書き方。両方あれば `relation` を使う。 |
| `matchSuitWithKey` | `true`・`false` |  | （`unit`）`true` なら、ユニットの1枚目のスートが、キーカードの1枚目と同じものに限る。 |
| `status` | `pending`：まだ解決していない |  | （`request`）リクエストの状態。 |
| `keyCards` | 項目の集まり |  | （`request`）リクエストのキーカードの枚数。`count` に枚数か、その並びを書く（例：`count: [1, 2]`）。「キーカードがある」は `min: 1`。 |
| `keyCards.min` | 整数 |  | この枚数以上。 |
| `keyCards.count` | 整数<br>または、その並び |  | 枚数。並べて書くと、どれかでよい。 |
| `hasTarget` | `true`・`false` |  | （`request`）`true` なら、対象を取っているリクエストに限る。 |
| `actionId` | 文字 |  | （`request`）そのアクションのリクエストに限る。 |
| `counterableOnly` | `true`・`false` |  | （`request`）`true` なら、`uncounterable: true` のアクションを対象にできない。 |

<a id="activationCondition"></a>

### 起動条件（`activationCondition`）

リクエストできる条件。2つ以上書くと、全部を満たす必要がある。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `all` | [起動条件（`activationCondition`）](#activationCondition) の並び |  | 並べた条件を全部満たす。 |
| `any` | [起動条件（`activationCondition`）](#activationCondition) の並び |  | 並べた条件のどれかを満たす。 |
| `turnRelation` | 項目の集まり |  | だれのターンか。 |
| `turnRelation.player` | `controller`：リクエストするプレイヤー<br>`self`：`controller` と同じ | `controller` | だれを見るか。 |
| `turnRelation.relation` | `turnPlayer`：ターンプレイヤーである<br>`nonTurnPlayer`：ターンプレイヤーではない | **必ず書く** | 条件。 |
| `zoneState` | 項目の集まり |  | 置き場の状態。`equals` か `notEquals` を書く。 |
| `zoneState.player` | `controller`：リクエストするプレイヤー<br>`self`：`controller` と同じ<br>`opponent`：その対戦相手<br>`turnPlayer`：ターンプレイヤー | `controller` | だれの置き場か。 |
| `zoneState.zone` | `pack`：パック | **必ず書く** | 置き場。状態を持つのはパックだけ。 |
| `zoneState.property` | `opened`：開封済みか | **必ず書く** | 見る状態。 |
| `zoneState.equals` | `true`・`false` |  | この値と同じ。 |
| `zoneState.notEquals` | `true`・`false` |  | この値と違う。 |
| `zoneCount` | 項目の集まり |  | 置き場の枚数。比べ方（`atMost`・`atLeast`・`equals`・`notEquals`）を1つ以上書く。 |
| `zoneCount.player` | `controller`：リクエストするプレイヤー<br>`self`：`controller` と同じ<br>`opponent`：その対戦相手<br>`turnPlayer`：ターンプレイヤー | `controller` | だれの置き場か。 |
| `zoneCount.zone` | `life`：ライフ（枚数）<br>`hand`：手札（枚数）<br>`grave`：墓地（まとまりの数）<br>`rare`：レアカード置き場（枚数）<br>`pack`：パック（枚数）<br>`field`：場（ユニットの数）<br>`fog`：フォグ（フォグの数） | **必ず書く** | 置き場。<br>`grave` は、2枚以上のユニットがまとまって墓地に行くと、1と数えることがある。 |
| `zoneCount.atMost` | 整数 |  | この数以下。 |
| `zoneCount.atLeast` | 整数 |  | この数以上。 |
| `zoneCount.equals` | 整数 |  | この数と同じ。 |
| `zoneCount.notEquals` | 整数 |  | この数と違う。 |
| `activeComponent` | [表向きの切札などの条件（`activeComponent`）](#activeComponent) |  | 指定したコンポーネントが、表向きで置かれているときに限る。起動条件ではリクエストするとき、誘発条件では、出来事が起きたときと、誘発チェックのとき（途中のアクションの効果を全部行った後）の両方で見る。その後で裏向きになっても、効果はふつうに行う。 |

- `activationCondition` の中で書き間違えると、そのアクションは使えなくなる。

<a id="triggerCondition"></a>

### 誘発条件（`triggerCondition`）

きっかけの出来事（`event`）と、その条件（`condition`）。書いた条件を全部満たすと誘発する。使える条件は、出来事ごとに違う。

**ターンプレイヤーから順に、1人ずつ条件を見る。** 満たしたプレイヤーが、誘発したアクションのコントローラーになる。だれのものかを条件に書かないと、1つの出来事で2人とも誘発する。

**`event: actionResolved`（アクションが解決した）**

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `event` | `actionResolved` | **必ず書く** | アクションが解決した。 |
| `condition` | 項目の集まり | どのアクションでも | 条件。 |
| `condition.turnRelation` | 項目の集まり |  | だれのターンか。`relation: turnPlayer` か `relation: nonTurnPlayer` と書く。 |
| `condition.turnRelation.relation` | `turnPlayer`：誘発するアクションのコントローラーが、ターンプレイヤーである<br>`nonTurnPlayer`：ターンプレイヤーではない | **必ず書く** | 条件。 |
| `condition.actionId` | 文字 |  | 解決したアクション。 |
| `condition.sourceController` | `self`：誘発するアクションのコントローラー<br>`opponent`：その対戦相手<br>`turnPlayer`：ターンプレイヤー<br>`nonTurnPlayer`：非ターンプレイヤー |  | 解決したアクションのコントローラー。 |
| `condition.hasAttacker` | `true`・`false` |  | `true` なら、場にアタッカーがいるときに限る。 |
| `condition.hasAttackerAndBlocker` | `true`・`false` |  | `true` なら、場のアタッカー（最初に見つかった1体）がブロックされているときに限る。 |
| `condition.activeComponent` | [表向きの切札などの条件（`activeComponent`）](#activeComponent) |  | 指定したコンポーネントが、表向きで置かれているときに限る。起動条件ではリクエストするとき、誘発条件では、出来事が起きたときと、誘発チェックのとき（途中のアクションの効果を全部行った後）の両方で見る。その後で裏向きになっても、効果はふつうに行う。 |
| `condition.forEach` | [当てはまる数だけ誘発する（`forEach`）](#triggerForEach) |  | 出来事の中の一覧を1つずつ見て、`where` に合うものの数だけ誘発する。 |

**`event: actionRequested`（アクションをリクエストした）**

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `event` | `actionRequested` | **必ず書く** | 直接のアクションをリクエストした。コストを払い、対象を決めた後に起きる。即時の誘発は、そのアクションが解決する前（通常なら、ステージに乗る前）に解決する。誘発したアクションでは起きない。 |
| `condition` | 項目の集まり | どのアクションでも | 条件。 |
| `condition.turnRelation` | 項目の集まり |  | だれのターンか。`relation: turnPlayer` か `relation: nonTurnPlayer` と書く。 |
| `condition.turnRelation.relation` | `turnPlayer`：誘発するアクションのコントローラーが、ターンプレイヤーである<br>`nonTurnPlayer`：ターンプレイヤーではない | **必ず書く** | 条件。 |
| `condition.actionId` | 文字 |  | リクエストしたアクション。 |
| `condition.sourceController` | `self`：誘発するアクションのコントローラー<br>`opponent`：その対戦相手 |  | リクエストしたプレイヤー。 |
| `condition.activeComponent` | [表向きの切札などの条件（`activeComponent`）](#activeComponent) |  | 指定したコンポーネントが、表向きで置かれているときに限る。起動条件ではリクエストするとき、誘発条件では、出来事が起きたときと、誘発チェックのとき（途中のアクションの効果を全部行った後）の両方で見る。その後で裏向きになっても、効果はふつうに行う。 |

**`event: handDiscarded`（手札を捨てた）**

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `event` | `handDiscarded` | **必ず書く** | 手札を捨てた。コスト D・DD と、命令 `discardCards` で起きる。1回に捨てた分で、1つにまとまる（DD は2枚で1つ）。枚数は `sourceEvent.payload.count`、捨てたプレイヤーは `sourceEvent.payload.playerKey`。 |
| `condition` | 項目の集まり | だれが捨てても | 条件。 |
| `condition.turnRelation` | 項目の集まり |  | だれのターンか。`relation: turnPlayer` か `relation: nonTurnPlayer` と書く。 |
| `condition.turnRelation.relation` | `turnPlayer`：誘発するアクションのコントローラーが、ターンプレイヤーである<br>`nonTurnPlayer`：ターンプレイヤーではない | **必ず書く** | 条件。 |
| `condition.sourceController` | `self`：誘発するアクションのコントローラー<br>`opponent`：その対戦相手 |  | 捨てたプレイヤー。 |
| `condition.activeComponent` | [表向きの切札などの条件（`activeComponent`）](#activeComponent) |  | 指定したコンポーネントが、表向きで置かれているときに限る。起動条件ではリクエストするとき、誘発条件では、出来事が起きたときと、誘発チェックのとき（途中のアクションの効果を全部行った後）の両方で見る。その後で裏向きになっても、効果はふつうに行う。 |

**`event: unitMoved`（ユニットが場から墓地へ移った）**

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `event` | `unitMoved` | **必ず書く** | ユニットが場から墓地へ移った。カードが何枚でも、1体で1回だけ起きる（カードの `cardMoved` の後）。手札やライフへ移ったとき、防壁になったときは起きない。 |
| `condition` | 項目の集まり | **必ず書く** | 条件。 |
| `condition.turnRelation` | 項目の集まり |  | だれのターンか。`relation: turnPlayer` か `relation: nonTurnPlayer` と書く。 |
| `condition.turnRelation.relation` | `turnPlayer`：誘発するアクションのコントローラーが、ターンプレイヤーである<br>`nonTurnPlayer`：ターンプレイヤーではない | **必ず書く** | 条件。 |
| `condition.component` | 文字 | **必ず書く** | 移ったユニットの種類。場にいたときのもの。 |
| `condition.fromZone` | `field`：場 | `field` と同じ | 移る前の場所。 |
| `condition.toZone` | `grave`：墓地 | `grave` と同じ | 移った後の場所。 |
| `condition.owner` | `self`：誘発するアクションのコントローラー<br>`opponent`：その対戦相手 | **必ず書く** | だれの場のユニットか。 |

**`event: cardMoved`（カードが動いた）**

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `event` | `cardMoved` | **必ず書く** | カードが動いた。カード1枚ごとに起きる。`takeUntilLegacyCard`（世代交代）で動いたカードでは起きない。 |
| `condition` | 項目の集まり | カードが動くたびに | 条件。 |
| `condition.turnRelation` | 項目の集まり |  | だれのターンか。`relation: turnPlayer` か `relation: nonTurnPlayer` と書く。 |
| `condition.turnRelation.relation` | `turnPlayer`：誘発するアクションのコントローラーが、ターンプレイヤーである<br>`nonTurnPlayer`：ターンプレイヤーではない | **必ず書く** | 条件。 |
| `condition.fromZone` | `life`：ライフ<br>`hand`：手札<br>`field`：場<br>`grave`：墓地<br>`fog`：フォグ<br>`request`：リクエスト（キーカード）<br>`pack`：パック<br>`rare`：レアカード置き場<br>`trump`：切札の置き場（切札破壊で `trump` から `grave` に動く） |  | 動く前の場所。 |
| `condition.toZone` | `life`：ライフ<br>`hand`：手札<br>`field`：場<br>`grave`：墓地<br>`fog`：フォグ<br>`request`：リクエスト（キーカード）<br>`pack`：パック<br>`rare`：レアカード置き場<br>`trump`：切札の置き場（切札破壊で `trump` から `grave` に動く） |  | 動いた後の場所。 |
| `condition.characterType` | `soldier`：兵士<br>`bulwark`：防壁 |  | 動いたカードが、何のユニットだったか。<br>`moveMatchingUnitsToGraveyard`（剣の雨、威圧）で動いたユニットには、合わない。 |
| `condition.cause` | 項目の集まり |  | 動いた原因。`actionId`（アクション）と `command`（命令の名前）で書く。<br>原因が記録されない動きもある。そのときは、書いた条件に合わず、誘発しない。 |
| `condition.cause.actionId` | 文字 |  | 原因のアクション。<br>コストで動いたカード、キーカードとして出したカード、ダメージ判定でブロックされずに与えたダメージのカードと、`dealDamage`・`discardCards`・`createFog`・`mountUnit`・`moveUnitCardsToZoneTop` で動いたカードには、記録がない。 |
| `condition.cause.command` | `judgeDamage`・`summonUnit`・`summonUnitWithTrump`・`deployTopCardsAsUnits`・`deploySelectedCardsAsUnits`・`mountUnit`・`recruitUnitsFromLife`・`moveCardToTrump`・`playBlackjack`・`takeUntilLegacyCard` |  | 原因の命令。記録があるのは、この10だけ。 |
| `condition.combat` | 項目の集まり |  | 戦闘での役割。`role: attacker` か `role: blocker` と書く。 |
| `condition.combat.role` | `attacker`：アタッカー<br>`blocker`：ブロッカー |  | 役割。 |
| `condition.card` | 項目の集まり |  | 動いたカード。`rank` に数字か、その並びを書く。`owner` に、だれのカードかを書く。<br>`rank` に範囲（`J..K`）は書けない。1つずつ並べる。 |
| `condition.card.rank` | `A`・`2`・`3`・`4`・`5`・`6`・`7`・`8`・`9`・`10`・`J`・`Q`・`K`・`Joker`<br>または、その並び |  | 数字。並べて書くと、どれかでよい。 |
| `condition.card.owner` | `self`：誘発するアクションのコントローラー<br>`opponent`：その対戦相手 |  | だれのカードか。「自分の場から」「自分の防壁が」は `self` と書く。「手札を捨てた」は、カードの動きではなく `event: handDiscarded` を使う。 |
| `condition.activeComponent` | [表向きの切札などの条件（`activeComponent`）](#activeComponent) |  | 指定したコンポーネントが、表向きで置かれているときに限る。起動条件ではリクエストするとき、誘発条件では、出来事が起きたときと、誘発チェックのとき（途中のアクションの効果を全部行った後）の両方で見る。その後で裏向きになっても、効果はふつうに行う。 |
| `condition.forEach` | [当てはまる数だけ誘発する（`forEach`）](#triggerForEach) |  | 出来事の中の一覧を1つずつ見て、`where` に合うものの数だけ誘発する。 |

<a id="activeComponent"></a>

### 表向きの切札などの条件（`activeComponent`）

指定したコンポーネントが、表向きで置かれているときに限る。起動条件ではリクエストするとき、誘発条件では、出来事が起きたときと、誘発チェックのとき（途中のアクションの効果を全部行った後）の両方で見る。その後で裏向きになっても、効果はふつうに行う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `relation` | `self`：このアクションのコントローラー<br>`opponent`：その対戦相手 | **必ず書く** | だれの場か。 |
| `zone` | `trump`：切札の置き場<br>`field`：場 | `trump` | 置き場。 |
| `component` | 文字 | **必ず書く** | コンポーネントの `id`。 |
| `face` | `up`：表向き<br>`down`：裏向き | `up` | 表裏。 |

<a id="triggerForEach"></a>

### 当てはまる数だけ誘発する（`forEach`）

出来事の中の一覧を1つずつ見て、`where` に合うものの数だけ誘発する。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `path` | `payload.result.damageJudge.combats`：`action.damageJudge` が解決したときの、戦闘の一覧（アタックした兵士1体に1つ） | **必ず書く** | 一覧の場所。ほかの一覧を使うときは、`where` の項目と一緒に足す。 |
| `as` | 文字 | `item` | 見つけたものに付ける名前。記録に残す。 |
| `where` | 項目の集まり | 全部 | 条件。書いた項目が、全部同じものに限る。 |
| `where.combatType` | `unblocked`：ブロックされなかった<br>`soldierVsSoldiers`：兵士がブロックした<br>`soldierVsBulwark`：防壁がブロックした |  | どんな戦闘だったか。 |
| `where.attackerPlayerKey` | `self`：誘発するアクションのコントローラー |  | だれの兵士がアタックしたか。 |
| `where.blockerPlayerKey` | `self`：誘発するアクションのコントローラー |  | だれのユニットがブロックしたか。 |
| `where.attackerCharacterType` | `soldier`：兵士 |  | アタックしたのが、何のユニットだったか。 |

<a id="actionText"></a>

### アクションの文（`text`）

公式の文を写したもの。**対戦の動きには使わない**ので、直しても動きは変わらない。文と動きが食い違っても、検査では分からない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `trigger` | 文字 |  | **書いても読まれない。** 誘発条件の文（公式の `actTriggerCond`）。誘発するアクションに書く。画面の、切札と兵士の詳細に出る。 |
| `effect` | 文字 |  | **書いても読まれない。** 効果の文。 |
| `summary` | 文字 |  | **書いても読まれない。** 短い説明。 |
| `ability` | 文字 |  | **書いても読まれない。** 能力の文。 |

<!-- generated:end action -->

<a id="effect"></a>

## 5. 命令

`effect` には、命令を上から順に並べます。1つの項目に書ける命令は、1つだけです。

```yaml
effect:
  - drawFromLife:
      amount: 2
  - cleanupFogs: {}
```

<!-- generated:start steps-index -->

| 命令 | すること |
|---|---|
| [`guardCondition`](#guardCondition) | 条件に合わなければ、効果を終える |
| [`if`](#if) | 条件で分ける |
| [`ifSelection`](#ifSelection) | 選んだ答えで分ける |
| [`ifResult`](#ifResult) | 前の命令の結果で分ける |
| [`selectOption`](#selectOption) | 選択肢から1つ選ぶ |
| [`selectUnits`](#selectUnits) | 場のユニットを選ぶ |
| [`selectUnitOrder`](#selectUnitOrder) | 自分の場のユニットの順番を決める |
| [`selectBlockAssignments`](#selectBlockAssignments) | アタッカーごとに、ブロッカーを選ぶ |
| [`selectCards`](#selectCards) | カードを選ぶ |
| [`selectDiscardCards`](#selectDiscardCards) | 手札の上限を超えた分を選ぶ |
| [`selectUnitCardOrder`](#selectUnitCardOrder) | ユニットのカードの順番を決める |
| [`selectTrump`](#selectTrump) | 自分の切札を1枚選ぶ |
| [`selectRequest`](#selectRequest) | ステージのリクエストを1つ選ぶ |
| [`selectActionTarget`](#selectActionTarget) | リクエストの新しい対象を選ぶ |
| [`drawFromLife`](#drawFromLife) | ライフから引く |
| [`dealDamage`](#dealDamage) | ダメージを与える |
| [`discardCards`](#discardCards) | 手札から捨てる |
| [`moveCard`](#moveCard) | カード1枚を動かす |
| [`revealCard`](#revealCard) | カードを見せる |
| [`shuffleZone`](#shuffleZone) | シャッフルする |
| [`searchCard`](#searchCard) | 自分の全ての領域から、カードを1枚探す |
| [`takeUntilLegacyCard`](#takeUntilLegacyCard) | 世代交代 |
| [`playBlackjack`](#playBlackjack) | B・J |
| [`summonUnit`](#summonUnit) | カード1枚を、キャラクターとして場に出す |
| [`mountUnit`](#mountUnit) | 兵士に装備する |
| [`deployTopCardsAsUnits`](#deployTopCardsAsUnits) | ライフの一番上から、キャラクターとして出す |
| [`deploySelectedCardsAsUnits`](#deploySelectedCardsAsUnits) | 選んだカードを、キャラクターとして出す |
| [`recruitUnitsFromLife`](#recruitUnitsFromLife) | 徴募 |
| [`moveToGraveyard`](#moveToGraveyard) | 対象のユニットを墓地に移す |
| [`moveTrumpToGrave`](#moveTrumpToGrave) | 切札を墓地に移す |
| [`moveMatchingTrumpsToGrave`](#moveMatchingTrumpsToGrave) | 当てはまる自分の切札を、墓地に移す |
| [`summonUnitWithTrump`](#summonUnitWithTrump) | 自分の表切札と、もう1枚のカードをあわせて、1体のユニットとして出す |
| [`moveCardToTrump`](#moveCardToTrump) | 墓地のカードを、自分の切札として置く |
| [`moveSelectedUnitsToGraveyard`](#moveSelectedUnitsToGraveyard) | 選んだユニットを、墓地に移す |
| [`moveSelectedUnitsToLife`](#moveSelectedUnitsToLife) | 選んだ自分のユニットを、ライフに移す |
| [`moveMatchingUnitsToLife`](#moveMatchingUnitsToLife) | 当てはまるユニットを全部、オーナーのライフに移す |
| [`moveMatchingUnitsToGraveyard`](#moveMatchingUnitsToGraveyard) | 当てはまるユニットを全部、墓地に移す |
| [`moveUnitToHand`](#moveUnitToHand) | ユニットを手札に戻す |
| [`moveUnitCardsToZoneTop`](#moveUnitCardsToZoneTop) | ユニットのカードを、ライフの一番上に置く |
| [`transformCharacter`](#transformCharacter) | 兵士を防壁に、防壁を兵士にする |
| [`transformSelectedUnits`](#transformSelectedUnits) | 選んだ自分のユニットを、防壁か兵士にする |
| [`reorderUnits`](#reorderUnits) | 自分の場のユニットを並べ替える |
| [`transformMatchingUnits`](#transformMatchingUnits) | 防壁を全部、兵士にする |
| [`toggleUnitState`](#toggleUnitState) | 対象のユニットの向きを逆にする |
| [`setUnitState`](#setUnitState) | 対象のキャラクターの向きを決める |
| [`setAllUnitState`](#setAllUnitState) | 当てはまるユニットの向きを全部決める |
| [`setTrumpFace`](#setTrumpFace) | 切札を表か裏にする |
| [`setMatchingTrumpFace`](#setMatchingTrumpFace) | 当てはまる自分の切札を、表か裏にする |
| [`setAllTrumpFace`](#setAllTrumpFace) | 全部の切札を表か裏にする |
| [`setZoneState`](#setZoneState) | 置き場の状態を変える |
| [`createFog`](#createFog) | フォグを置く |
| [`removeFog`](#removeFog) | フォグを取り除く |
| [`cleanupFogs`](#cleanupFogs) | 全員のフォグを墓地に移す |
| [`checkActiveComponent`](#checkActiveComponent) | 切札が置いてあるかを調べる |
| [`checkActionTarget`](#checkActionTarget) | ほかのアクションの対象にできるかを調べる |
| [`requestAction`](#requestAction) | 効果の中で、ほかのアクションをリクエストする |
| [`cancelRequest`](#cancelRequest) | リクエストを無効にする |
| [`matchRequestKeyCards`](#matchRequestKeyCards) | リクエストのキーカードと比べる |
| [`replaceRequestTarget`](#replaceRequestTarget) | リクエストの対象を変える |
| [`moveRequestKeyCardsToHand`](#moveRequestKeyCardsToHand) | キーカードを手札に戻す |
| [`startAttack`](#startAttack) | 攻撃する |
| [`declareBlock`](#declareBlock) | ブロックする |
| [`judgeDamage`](#judgeDamage) | ダメージ判定をする |
| [`cleanupBattleState`](#cleanupBattleState) | 戦闘を終わらせる |
| [`endTurn`](#endTurn) | ターンを終える |

<!-- generated:end steps-index -->

### 分ける

<!-- generated:start steps-flow -->

<a id="guardCondition"></a>

#### `guardCondition`：条件に合わなければ、効果を終える

`condition` に合わなければ、その並びの残りの命令を行わない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `condition` | [条件の式（`condition`）](#condition) | **必ず書く** | 2つの数を比べる式。`==`、`!=`、`>=`、`<=`、`>`、`<` で比べ、`&&`（かつ）と `\|\|`（または）でつなぐ。左右には `+`、`-`、`%`（割った余り）が使える。 |

- `then` や `else` の中に書いたときに終わるのは、その中だけ。外の続きは行う。

使っているアクション：死の槍

<a id="if"></a>

#### `if`：条件で分ける

`condition` に合えば `then` を、合わなければ `else` を行う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `condition` | [条件の式（`condition`）](#condition) | **必ず書く** | 2つの数を比べる式。`==`、`!=`、`>=`、`<=`、`>`、`<` で比べ、`&&`（かつ）と `\|\|`（または）でつなぐ。左右には `+`、`-`、`%`（割った余り）が使える。 |
| `then` | [命令の並び](#effect) | **必ず書く** | 合ったときの命令。 |
| `else` | [命令の並び](#effect) | 何もしない | 合わなかったときの命令。 |

使っているアクション：内乱、カウンター、ダウン、瞬殺、悪あがき、スラッシュ、切札破壊

<a id="ifSelection"></a>

#### `ifSelection`：選んだ答えで分ける

`selectOption` で選んだ答えが `equals` と同じなら `then` を、違えば `else` を行う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `selection` | 文字 | **必ず書く** | `selectOption` の `id`。`selection.` は付けない。 |
| `equals` | 文字 | **必ず書く** | 比べる答え（`options` の `value`）。 |
| `then` | [命令の並び](#effect) | **必ず書く** | 同じときの命令。 |
| `else` | [命令の並び](#effect) | 何もしない | 違うときの命令。 |
| `validValues` | 文字 の並び | `selectOption` の `options` を使う | ありうる答えの一覧。 |

- `selectOption` は、`effect` のいちばん外側に書く。`then` などの中に書いたときは、`validValues` が要る。

使っているアクション：防壁補充、クイック召喚、先読み

<a id="ifResult"></a>

#### `ifResult`：前の命令の結果で分ける

`resultId` を付けた命令の結果が `equals` と同じなら `then` を、違えば `else` を行う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | 前の命令の `resultId`。 |
| `equals` | `true`・`false` | **必ず書く** | 比べる結果。 |
| `then` | [命令の並び](#effect) | **必ず書く** | 同じときの命令。 |
| `else` | [命令の並び](#effect) | 何もしない | 違うときの命令。 |

使っているアクション：魔王召喚、ドレイン、巨人召喚、騎士召喚、クイック騎士召喚、リアニメイト、リアニメーター召喚、クイックリアニメーター召喚、転生召喚、修繕、リセット、策士召喚、クイック策士召喚、カウンター策士召喚、罠カウンター、破砕士召喚、クイック破砕士召喚

<!-- generated:end steps-flow -->

### 選ぶ

選ぶ命令は、結果に名前（`id`）を付けます。後の命令は、`selection.名前` で使います。使えるのは、そのアクションの中だけです。

同じアクションの中で2回選ぶときは、別の `id` を付けます。同じ `id` だと、2回目は聞かずに、前の答えを使います。

<!-- generated:start steps-select -->

<a id="selectOption"></a>

#### `selectOption`：選択肢から1つ選ぶ

`options` から1つ選ばせる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | 選んだ結果の名前。 |
| `decisionPlayer` | [プレイヤーを指す言葉](#playerRef) |  | 選ぶプレイヤー。`chooser` より先に見る。 |
| `chooser` | [プレイヤーを指す言葉](#playerRef) | `self` | 選ぶプレイヤー。 |
| `options` | 項目の集まり の並び | **必ず書く** | 選択肢。`value`（答え）と `label`（画面に出る文）を書く。 |
| `options[].value` | 文字 | **必ず書く** | 答え。 |
| `options[].label` | 文字 |  | 画面に出る文。 |

使っているアクション：防壁補充、クイック召喚、リバース、先読み、ツイスト

<a id="selectUnits"></a>

#### `selectUnits`：場のユニットを選ぶ

条件に合うユニットから、好きな数（`min` と `max` を書かなければ、0体から全部まで）を選ばせる。1体も当てはまらなければ、聞かずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | `attackers` | 選んだ結果の名前。 |
| `relation` | `self`：コントローラーの場<br>`opponent`：対戦相手の場<br>`decisionPlayer`：選ぶプレイヤーの場<br>`any`：両方のプレイヤーの場 | `self` | だれの場から選ぶか。 |
| `condition` | [ユニットの条件（`selectUnits` などの `condition`）](#unitFilter) | 全部 | 条件。 |
| `min` | 整数 | `0` | 少なくともいくつ選ぶか。足りなければ、いるだけ全部を選ぶ。 |
| `max` | 整数 | 何体でもよい | 多くてもいくつ選ぶか。 |
| `askAtOnce` | 整数 | 全部を1回で聞く | 1回に聞く数。多いときは、場の並びの順に、この数ずつ分けて聞く。 |
| `decisionPlayer` | [プレイヤーを指す言葉](#playerRef) |  | 選ぶプレイヤー。`chooser` より先に見る。 |
| `chooser` | [プレイヤーを指す言葉](#playerRef) | `self` | 選ぶプレイヤー。 |

- リクエストするときに選ばせたいときは、`targets` を使う。これは、解決するときに選ばせる。
- 選び方は、1体ふえるごとに倍になる。何体でも選べるときは、`askAtOnce: 8` を書く。
- `id` を `attackers` にすると、このターンに場に出たキャラクターを（速攻を除いて）選べなくする。`id` を省略したときは、この制限は付かない。

使っているアクション：アタック、ドレイン、瞬殺、騎士召喚、クイック騎士召喚、薙払、幻影、破砕士召喚、クイック破砕士召喚

<a id="selectUnitOrder"></a>

#### `selectUnitOrder`：自分の場のユニットの順番を決める

条件に合う自分のユニットの順番を、1番目から1体ずつ選ばせる。並べ替えないことも選べる。1体以下なら、聞かずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | 選んだ結果の名前。並べ替えないときは、空になる。 |
| `condition` | [ユニットの条件（`selectUnits` などの `condition`）](#unitFilter) | 全部 | 条件。 |

使っているアクション：幻影

<a id="selectBlockAssignments"></a>

#### `selectBlockAssignments`：アタッカーごとに、ブロッカーを選ぶ

自分を攻撃しているアタッカーごとに、ブロッカーを選ばせる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | `blocks` | 選んだ結果の名前。 |
| `relation` | `self`：コントローラーの場<br>`opponent`：対戦相手の場<br>`decisionPlayer`：選ぶプレイヤーの場 | `self` | だれの場から選ぶか。 |
| `condition` | [ユニットの条件（`selectUnits` などの `condition`）](#unitFilter) | 全部 | ブロッカーの条件。 |
| `attackers` | 文字 |  | **書いても読まれない。** アタッカー。コードは、場のアタッカーを自分で探す。 |
| `decisionPlayer` | [プレイヤーを指す言葉](#playerRef) |  | 選ぶプレイヤー。`chooser` より先に見る。 |
| `chooser` | [プレイヤーを指す言葉](#playerRef) | 非ターンプレイヤー | 選ぶプレイヤー。 |

別名：`selectUnitAssignments`（同じ動き）

使っているアクション：ブロック

<a id="selectCards"></a>

#### `selectCards`：カードを選ぶ

条件に合うカードから、ちょうど `count` 枚を選ばせる。足りなければ、あるだけ選ばせる。1枚もなければ、聞かずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | `selectedCards` | 選んだ結果の名前。 |
| `zone` | `hand`：手札<br>`life`：ライフ<br>`grave`：墓地<br>`pack`：パック<br>`rare`：レアカード置き場<br>または、その並び | `hand` | カードを探す場所。並べて書くと、全部から探す。 |
| `top` | 整数 | 全部のカードを見る | 一番上から見る枚数。見たカードの中からだけ選ぶ（例：援軍）。`zone: life` のときだけ書ける。 |
| `count` | 整数 | `1` | 枚数。 |
| `optional` | `true`・`false` | `false` | `true` なら、選ばないこともできる（「2枚捨ててもよい」）。このときは、`count` 枚に足りなければ、聞かずに進む。 |
| `condition` | [カードの条件（`selectCards` の `condition`）](#cardFilter) | どのカードでもよい | 条件。 |
| `player` | [プレイヤーを指す言葉](#playerRef) | `chooser`、それもなければ `self` | カードの持ち主。 |
| `candidatePlayer` | [プレイヤーを指す言葉](#playerRef) |  | カードの持ち主。`player` より先に見る。 |
| `sourcePlayer` | [プレイヤーを指す言葉](#playerRef) |  | `candidatePlayer` と同じ。 |
| `decisionPlayer` | [プレイヤーを指す言葉](#playerRef) | `chooser`、`player` の順に見る | 選ぶプレイヤー。 |
| `chooser` | [プレイヤーを指す言葉](#playerRef) | `player` と同じ | 選ぶプレイヤー。 |

- `player` だけを書くと、カードの持ち主も、選ぶプレイヤーも、そのプレイヤーになる。相手の手札を自分が選ぶときは、`decisionPlayer` も書く（例：ハンデス）。
- `condition.component` に、カードの条件がないキャラクターを書くと、全部のカードが当てはまる。

別名：`selectCard`（同じ動き）

使っているアクション：内乱、ハンデス、パック開封、クイック防壁設置、リアニメイト、リアニメーター召喚、クイックリアニメーター召喚、転生召喚、援軍、修繕、リセット、蘇生、再会、サーチ、防壁設置、先読み、スイッチ

<a id="selectDiscardCards"></a>

#### `selectDiscardCards`：手札の上限を超えた分を選ぶ

手札が `max` 枚になるように、捨てるカードを選ばせる。`max` 枚以下なら、聞かずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | `discardCards` | 選んだ結果の名前。 |
| `player` | [プレイヤーを指す言葉](#playerRef) | `self` | だれの手札か。選ぶのも、そのプレイヤー。 |
| `max` | 整数 | `7` | 手札の上限。 |
| `zone` | `hand` |  | **書いても読まれない。** 手札。いつも手札を見る。 |

- 聞かずに進んだときは、選んだ結果が残らない。その結果を `moveCard` で使うとエラーになり、`revealCard` で使うと、ないカードを見せたと記録される。`discardCards` なら、何もしない。

別名：`discardDownTo`（同じ動き）

使っているアクション：エンド

<a id="selectUnitCardOrder"></a>

#### `selectUnitCardOrder`：ユニットのカードの順番を決める

ユニットを作っているカードの順番を決めさせる。1枚なら、聞かずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | `order` | 選んだ結果の名前。 |
| `target` | `target`：対象のユニット | **必ず書く** | ユニット。 |
| `chooser` | [プレイヤーを指す言葉](#playerRef) | `targetOwner` | 決めるプレイヤー。 |
| `decisionPlayer` | [プレイヤーを指す言葉](#playerRef) |  | 決めるプレイヤー。`chooser` の後に見る（ほかの命令と順番が逆）。 |

使っているアクション：死の槍

<a id="selectTrump"></a>

#### `selectTrump`：自分の切札を1枚選ぶ

自分の切札のうち、`turnTo` の向きに変えられるものから、1枚を選ばせる。1枚だけなら、聞かずにそれを選ぶ。1枚もなければ、何も選ばずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | 選んだ結果の名前。 |
| `turnTo` | `up`：裏切札のうち、表向きにできるもの（クローズの付いたものを除く）<br>`down`：表切札 | **必ず書く** | 変える向き。 |

使っているアクション：クイックオープン、メインオープン

<a id="selectRequest"></a>

#### `selectRequest`：ステージのリクエストを1つ選ぶ

ステージのリクエストのうち、`condition` に合うものから、1つをコントローラーに選ばせる。1つだけなら、聞かずにそれを選ぶ。1つもなければ、何も選ばずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | 選んだ結果の名前。`cancelRequest` で使う。 |
| `condition` | [条件の式（`condition`）](#condition) | **必ず書く** | 選べるリクエストの条件の式。`targetRequest.` で始まる言葉は、調べているリクエストを指す。 |

- `targets` の対象と違い、選ぶのは、効果を発揮するとき。リクエストするときに、選べるものがなくてもよい。
- 今解決しているリクエスト自身は、選べない。自分のほかのリクエストは選べる。
- `uncounterable: true` のアクションも選べる。

使っているアクション：カウンター策士召喚

<a id="selectActionTarget"></a>

#### `selectActionTarget`：リクエストの新しい対象を選ぶ

対象のリクエストが指定できる範囲から、新しい対象を選ばせる。変えられるものがなければ、聞かずに進む。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | `replacementTarget` | 選んだ結果の名前。 |
| `request` | `targetRequest`：対象のリクエスト | **必ず書く** | 対象のリクエスト。 |
| `targetDefinitionId` | 文字 | そのリクエストの対象 | 変える対象の `id`。対象は1つだけなので、書かなくてよい。 |
| `decisionPlayer` | [プレイヤーを指す言葉](#playerRef) |  | 選ぶプレイヤー。`chooser` より先に見る。 |
| `chooser` | [プレイヤーを指す言葉](#playerRef) | `self` | 選ぶプレイヤー。 |

- 今の対象も、選べるものに入る。

使っているアクション：対象変更

<!-- generated:end steps-select -->

### カードを動かす

<!-- generated:start steps-card -->

<a id="drawFromLife"></a>

#### `drawFromLife`：ライフから引く

ライフの一番上から `amount` 枚引き、手札に加える。足りなければ、あるだけ引く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `amount` | [数（`amount`・`maxSize`）](#amount) | `1` | 枚数。 |
| `whenLifeAtMost` | 項目の集まり |  | ライフが `count` 枚以下のときは、代わりに `amount` 枚引く。 |
| `whenLifeAtMost.count` | 整数 | **必ず書く** | ライフの枚数。 |
| `whenLifeAtMost.amount` | 整数 | **必ず書く** | 引く枚数。 |
| `target` | `targetOwner`：対象のユニットのオーナー、または対象のプレイヤー<br>または [きっかけの出来事の中の値（`sourceEvent.`）](#eventPath) | コントローラー | 引くプレイヤー。<br>書けるのは `targetOwner` と `sourceEvent.` だけ。`opponent` などと書いても、エラーが出ずに**コントローラーが引く**ので、検査で止める。 |

別名：`drawCards`（同じ動き）

使っているアクション：ドロー、手札補充、革命ドロー、策士召喚、クイック策士召喚、先読み

<a id="dealDamage"></a>

#### `dealDamage`：ダメージを与える

`target` のライフの一番上から `amount` 枚を、墓地に移す。足りなければ、あるだけ移す。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | [プレイヤーを指す言葉](#playerRef)<br>または [きっかけの出来事の中の値（`sourceEvent.`）](#eventPath) | **必ず書く** | ダメージを受けるプレイヤー。 |
| `amount` | [数（`amount`・`maxSize`）](#amount)<br>または `sourceEvent.payload.count`：きっかけの出来事（`handDiscarded`）で捨てた枚数 | **必ず書く** | 点数。 |
| `times` | 整数 | `1` | `amount` を何倍にするか（「枚数×2点」なら 2）。 |

- `preventDamage` の能力（要塞など）で、0点になることがある。

使っているアクション：暴動、死の槍、ドレイン、反撃、相殺、R・S・F、投擲

<a id="discardCards"></a>

#### `discardCards`：手札から捨てる

選んだカードを、手札から墓地に移す。選んだものがなければ、何もしない。1枚でも捨てたら、`handDiscarded` が1つ起きる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `player` | [プレイヤーを指す言葉](#playerRef) | `self` | だれの手札か。 |
| `cards` | [選んだ結果（`selection.名前`）](#selectionRef)<br>または `all`：手札を全部、同時に | **必ず書く** | 捨てるカード。 |
| `cause` | 文字 | `action` | 記録に残す理由。 |
| `resultId` | 文字 | 結果を残さない | 1枚でも捨てたか（`true`・`false`）を残す名前。`ifResult` で使う。 |

使っているアクション：内乱、エンド、ハンデス、悪あがき、リセット

<a id="moveCard"></a>

#### `moveCard`：カード1枚を動かす

カード1枚を `from` から `to` へ移す。選んだものがなければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `card` | [選んだ結果（`selection.名前`）](#selectionRef) | `fromPosition` があれば、そこのカード。なければ、`from` にあるカードが1枚なら、それ。0枚なら何もしない。2枚以上あればエラーになる | 動かすカード。 |
| `target` | [選んだ結果（`selection.名前`）](#selectionRef) |  | `card` の別の書き方。 |
| `from` | `hand`：手札<br>`life`：ライフ<br>`grave`：墓地<br>`pack`：パック<br>`rare`：レアカード置き場<br>または、その並び | **必ず書く** | 動かす前の場所。並べて書いたときは、カードがある場所を探す（`card` が要る）。 |
| `fromPosition` | `top`：一番上の1枚 | `card` で決める | カードを選ばずに、`from: life` のどのカードを動かすか。なければ、何もしない（例：援軍の残りの1枚）。 |
| `to` | `hand`：手札<br>`life`：ライフ<br>`grave`：墓地<br>`pack`：パック<br>`rare`：レアカード置き場 | **必ず書く** | 動かした後の場所。 |
| `position` | `top`：一番上<br>`bottom`：一番下 | `bottom` | `to: life` のとき、ライフのどこに置くか。ほかの場所では、書いても変わらない。 |
| `player` | `self`：このリクエストのコントローラー<br>`controller`：`self` と同じ<br>`opponent`：対戦相手 | `self` | だれのカードか。<br>`targetPlayer` などと書いても、エラーが出ずに**自分のカードが動く**ので、検査で止める。 |

- 2枚以上選んだときも、動くのは最初の1枚だけ。
- 選ぶ命令を通らなかったとき（合わなかった `then` の中で選ぶなど）は、エラーになる。
- `to: grave` では、墓地の一番上を選ばせない。

使っているアクション：パック開封、レアドロー、援軍、再会、サーチ、先読み

<a id="revealCard"></a>

#### `revealCard`：カードを見せる

選んだカードを見せる。カードは動かない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `card` | [選んだ結果（`selection.名前`）](#selectionRef) |  | 見せるカード。 |
| `selection` | 文字 |  | `card` の別の書き方。`selection.` を付けずに、`id` だけを書く。 |
| `target` | `opponent`：対戦相手<br>`all`：両方のプレイヤー | `all` | 見せる相手。<br>`card` も `selection` もないと、この言葉をカードの名前として読む。 |
| `sourceZone` | `hand`：手札<br>`life`：ライフ<br>`grave`：墓地<br>`pack`：パック<br>`rare`：レアカード置き場 | カードのある場所を探す | カードのある場所。 |
| `from` | `hand`：手札<br>`life`：ライフ<br>`grave`：墓地<br>`pack`：パック<br>`rare`：レアカード置き場 |  | `sourceZone` の別の書き方。 |

- 2枚以上選んだときも、見せるのは最初の1枚だけ。
- 0枚を選んだときは、何もしない。選ぶ命令を通らなかったとき（合わなかった `then` の中で選ぶなど）は、ないカードを見せたと記録される。
- 探すのは、コントローラーのカードだけ。相手のカードを選ぶと、記録に正しく残らない。

使っているアクション：パック開封、再会、サーチ

<a id="shuffleZone"></a>

#### `shuffleZone`：シャッフルする

ライフをシャッフルする。対戦のシードから順番を決めるので、再生しても同じになる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `zone` | `life`：ライフ | **必ず書く** | シャッフルする場所。 |
| `player` | `self`：このリクエストのコントローラー<br>`controller`：`self` と同じ<br>`opponent`：対戦相手 | `self` | だれのライフか。 |

使っているアクション：サーチ

<a id="searchCard"></a>

#### `searchCard`：自分の全ての領域から、カードを1枚探す

コントローラーの全部の領域から、`card` に合うカードを1枚探す。どの領域から見るかは、コントローラーが選ぶ。見つけたら、残りは見ない。持ち主にも中が見えない領域（ライフと、開けていないパック）を見たら、シャッフルする。見つけたカードは、まだ動かさない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | 見つけたカードの名前。 |
| `card` | 項目の集まり | **必ず書く** | 探すカード。 |
| `card.suit` | [スートの条件（`suit`）](#suitCondition) | **必ず書く** | スート。並べて書くと、どれかに当てはまればよい。 |
| `card.rank` | `A`・`2`・`3`・`4`・`5`・`6`・`7`・`8`・`9`・`10`・`J`・`Q`・`K`・`Joker` | **必ず書く** | 数字1つ。 |
| `resultId` | 文字 | **必ず書く** | 見つかったか（`true`・`false`）を残す名前。`ifResult` で使う。 |

- 選べるのは、まだ見ていない、中が見えない領域と、そのカードがある領域。選べるのが1つなら、聞かずに見る。
- 開けていないパックは、見ても、開けていないまま。
- ステージのキーカードは、領域ではないので、探さない。
- 見つけたカードは `summonUnitWithTrump` の `card` で使う。

使っているアクション：魔王召喚、巨人召喚

<a id="takeUntilLegacyCard"></a>

#### `takeUntilLegacyCard`：世代交代

コントローラーのライフの一番上から、Joker・A・J・Q・K が出るまで墓地に移し、出たカードを手札に加える。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `player` | `self` |  | **書いても読まれない。** だれのライフか。いつもコントローラー。 |

使っているアクション：魔王の囁き、世代交代

<a id="playBlackjack"></a>

#### `playBlackjack`：B・J

B・J の効果を、最後まで行う（めくる、ヒットかスタンドを選ぶ、手札に加えるか墓地に置く）。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `self` |  | **書いても読まれない。** だれのライフか。いつもコントローラー。 |

使っているアクション：B・J

<!-- generated:end steps-card -->

### ユニットを出す、動かす、変える

<!-- generated:start steps-unit -->

<a id="summonUnit"></a>

#### `summonUnit`：カード1枚を、キャラクターとして場に出す

キーカードか、手札から選んだカードを、自分の場に出す。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `card` | `key`：キーカード（1枚目）<br>または [選んだ結果（`selection.名前`）](#selectionRef) | キーカード（1枚目） | 出すカード。 |
| `component` | 文字 | カードと表裏から決まる兵士。兵士にならなければエラーになる | 何として出すか（コンポーネントの `id`）。 |
| `face` | `up`：表向き<br>`down`：裏向き | `up` | 表裏。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | `charge` | 向き（チャージ状態かドライブ状態か）。 |

- 選んだカードを探すのは、自分の手札だけ。墓地から出すときは `deploySelectedCardsAsUnits` を使う。
- 選んだものがなければ、何もしない。
- カードが `component` の条件に合うかは、確かめない（♠5を英雄として出せてしまう）。

使っているアクション：クイック兵士召喚♡、クイック兵士召喚♢、クイック防壁設置、クイック召喚、レア召喚、防壁設置、クイック兵士召喚♠、エース召喚、英雄召喚、魔術士召喚、兵士召喚、スイッチ、クイック兵士召喚♣

<a id="mountUnit"></a>

#### `mountUnit`：兵士に装備する

兵士の上にカードを1枚重ね、装備兵にする。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `card` | `key`：キーカード（1枚目）<br>または [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 重ねるカード。 |
| `target` | `target`：対象のユニット<br>または [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 重ねる兵士。`selection.` の後に `targets` の `id` を書いても、対象の兵士になる。 |

- 選んだカードを探すのは、自分の手札だけ。
- 選んだものがないときや、手札にないときは、**代わりにキーカードを重ねる**。キーカードもなければ、何もしない。
- キーカードが2枚以上で、前に選ぶ命令があると、`card: key` は重ならない。

使っているアクション：装備

<a id="deployTopCardsAsUnits"></a>

#### `deployTopCardsAsUnits`：ライフの一番上から、キャラクターとして出す

ライフの一番上から `count` 枚を、1枚ずつキャラクターとして場に出す。足りなければ、あるだけ出す。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `sourceZone` | `life`：ライフ | **必ず書く** | 出す前の場所。 |
| `player` | `self`：このリクエストのコントローラー<br>`controller`：`self` と同じ<br>`opponent`：対戦相手 | **必ず書く** | だれのライフから、だれの場に出すか。 |
| `count` | 整数 | **必ず書く** | 枚数。数だけを書ける。 |
| `component` | 文字 | **必ず書く** | 何として出すか。 |
| `face` | `up`：表向き<br>`down`：裏向き | **必ず書く** | 表裏。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | **必ず書く** | 向き（チャージ状態かドライブ状態か）。 |

- カードが `component` の条件に合うかは、確かめない。

使っているアクション：防壁補充、防壁追加

<a id="deploySelectedCardsAsUnits"></a>

#### `deploySelectedCardsAsUnits`：選んだカードを、キャラクターとして出す

墓地かライフから選んだカードを、1枚ずつキャラクターとして場に出す。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `selection` | 文字 | **必ず書く** | 選んだ結果の `id`。`selection.` は付けない。 |
| `selectionId` | 文字 |  | `selection` の別の書き方。 |
| `player` | `self`：このリクエストのコントローラー<br>`controller`：`self` と同じ<br>`opponent`：対戦相手 | `self` | だれの墓地（ライフ）から、だれの場に出すか。 |
| `component` | 文字 | カードと表裏から決まるキャラクター | 何として出すか。カードが条件に合わなければエラーになる。 |
| `face` | `up`：表向き<br>`down`：裏向き | `up` | 表裏。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | `charge` | 向き（チャージ状態かドライブ状態か）。 |
| `fromZone` | `grave`：墓地<br>`life`：ライフ | `grave` | 出す前の場所。 |
| `expectedCount` | 整数 | `1` | 枚数の上限。超えるとエラーになる。<br>名前と違い、「ちょうど」ではない。少なくてもエラーにならない。 |
| `maxCount` | 整数 |  | `expectedCount` の別の書き方。 |

使っているアクション：リアニメイト、リアニメーター召喚、クイックリアニメーター召喚、転生召喚、援軍、蘇生

<a id="recruitUnitsFromLife"></a>

#### `recruitUnitsFromLife`：徴募

ライフの一番上から `maxCards` 枚めくり、数字が `maxSize` 以下のカードを、兵士としてドライブ状態で出す。残りは、好きな順でライフの一番下に置く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `maxCards` | 整数 | `4` | めくる枚数。 |
| `maxSize` | [数（`amount`・`maxSize`）](#amount) | キーカード全部の数字の合計 | 数字の上限。 |

使っているアクション：徴募

<a id="moveToGraveyard"></a>

#### `moveToGraveyard`：対象のユニットを墓地に移す

対象のユニットを、オーナーの墓地に移す。もう場にいなければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット | **必ず書く** | 移すユニット。 |
| `resultId` | 文字 | 結果を残さない | 移せたか（`true`・`false`）を残す名前。`ifResult` で使う。 |

使っているアクション：防壁破壊、ダウン、瞬殺、キル、虚脱、リアニメイト、転生召喚、修繕、スラッシュ、粉砕

<a id="moveTrumpToGrave"></a>

#### `moveTrumpToGrave`：切札を墓地に移す

切札1枚を、表裏を問わず、オーナーの墓地に移す。もう切札の置き場になければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット<br>または [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 切札。 |

使っているアクション：切札破壊

<a id="moveMatchingTrumpsToGrave"></a>

#### `moveMatchingTrumpsToGrave`：当てはまる自分の切札を、墓地に移す

コントローラーの切札から、`card` と `face` に合うものを、墓地に移す。なければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `face` | `up`：表向き<br>`down`：裏向き | 表裏を問わない | 表裏。 |
| `card` | 項目の集まり | **必ず書く** | 切札のカード。 |
| `card.suit` | [スートの条件（`suit`）](#suitCondition) | **必ず書く** | スート。並べて書くと、どれかに当てはまればよい。 |
| `card.rank` | [数字の条件（`rank`）](#rankCondition) | **必ず書く** | 数字。1つ（`"A"`、`"5"`、`"Joker"`）、範囲（`"2..10"`、両端を含む）、並び（`["J", "Q"]`、どれか）で書く。 |

使っているアクション：魔王召喚、巨人召喚、悪あがき、リセット

<a id="summonUnitWithTrump"></a>

#### `summonUnitWithTrump`：自分の表切札と、もう1枚のカードをあわせて、1体のユニットとして出す

コントローラーの表切札 `trump` のカードと、キーカード（`card` を書いたときは、そのカード）をあわせて、`component` として表向きで場に出す。その切札が表で置かれていなければ、何もしない（キーカードは墓地へ移り、`card` のカードはあった所に残る）。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `trump` | 文字 | **必ず書く** | 切札の `id`。 |
| `card` | [選んだ結果（`selection.名前`）](#selectionRef) | キーカード | あわせるカード。`searchCard` で見つけた、自分の領域のカード1枚。 |
| `component` | 文字 | **必ず書く** | 何として出すか。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | `charge` | 向き（チャージ状態かドライブ状態か）。 |

- カードが `component` の `unitCondition` に合わなければ、エラーになる。
- `card` が2枚以上のユニットの中にあれば、そのカードだけを抜く。残りは場に残し、何のキャラクターかを決め直す。

使っているアクション：魔王召喚、巨人召喚、騎士召喚、クイック騎士召喚、リアニメーター召喚、クイックリアニメーター召喚、策士召喚、クイック策士召喚、カウンター策士召喚、破砕士召喚、クイック破砕士召喚

<a id="moveCardToTrump"></a>

#### `moveCardToTrump`：墓地のカードを、自分の切札として置く

コントローラーの墓地から、`card` に合うカードを1枚、自分の切札の置き場に置く。なければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `from` | `grave`：墓地 | **必ず書く** | 動かす前の場所。 |
| `card` | 項目の集まり | **必ず書く** | 置くカード。 |
| `card.suit` | [スートの条件（`suit`）](#suitCondition) | **必ず書く** | スート。並べて書くと、どれかに当てはまればよい。 |
| `card.rank` | `A`・`2`・`3`・`4`・`5`・`6`・`7`・`8`・`9`・`10`・`J`・`Q`・`K`・`Joker` | **必ず書く** | 数字1つ。 |
| `face` | `up`：表向き<br>`down`：裏向き | `up` | 表裏。 |

- 同じカードは1枚しかないので、どれを置くかは聞かない。
- 墓地に2枚以上残ったら、残りから一番上を選ばせる（一番上でないカードを置いたときは、今の一番上のままでもよい）。

使っているアクション：騎士再生、リアニメーター再生、策士再生、破砕士再生

<a id="moveSelectedUnitsToGraveyard"></a>

#### `moveSelectedUnitsToGraveyard`：選んだユニットを、墓地に移す

`selectUnits` で選んだユニットを、同時に、持ち主の墓地に移す。移した数とサイズの合計は、続きの式で `movedUnits.count`・`movedUnits.totalSize` と書いて使う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `units` | [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 移すユニット。 |

使っているアクション：瞬殺、騎士召喚、クイック騎士召喚、薙払、破砕士召喚、クイック破砕士召喚

<a id="moveSelectedUnitsToLife"></a>

#### `moveSelectedUnitsToLife`：選んだ自分のユニットを、ライフに移す

`selectUnits` で選んだ自分のユニットのカードを、同時にライフの `position` に移す。カードが2枚以上なら、並べる順を聞く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `units` | [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 移すユニット。 |
| `position` | `top`：一番上<br>`bottom`：一番下 | **必ず書く** | ライフのどこに置くか。 |
| `resultId` | 文字 | 結果を残さない | 1体でも移せたか（`true`・`false`）を残す名前。`ifResult` で使う。 |

- 並べる順は、上から1枚ずつ選ばせる。順は、相手への依頼にも、記録にも出ない。

使っているアクション：ドレイン

<a id="moveMatchingUnitsToLife"></a>

#### `moveMatchingUnitsToLife`：当てはまるユニットを全部、オーナーのライフに移す

**両方のプレイヤー**の場から、条件に合うユニットのカードを全部、同時に、オーナーのライフの `position` に移す。カードが2枚以上のオーナーに、並べる順を聞く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `componentType` | `character`：キャラクター全部<br>`soldier`：兵士<br>`bulwark`：防壁 | **必ず書く** | 移すユニットの種類。 |
| `minSize` | [数（`amount`・`maxSize`）](#amount) | サイズを問わない | サイズの下限。この数と同じサイズも入る。 |
| `position` | `top`：一番上<br>`bottom`：一番下 | **必ず書く** | ライフのどこに置くか。 |

- 順を聞くのは、ターンプレイヤーが先。全員の順が決まるまで、1枚も動かない。順は、相手への依頼にも、記録にも出ない。

使っているアクション：救済

<a id="moveMatchingUnitsToGraveyard"></a>

#### `moveMatchingUnitsToGraveyard`：当てはまるユニットを全部、墓地に移す

**両方のプレイヤー**の場から、条件に合うユニットを全部、同時に墓地に移す。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `componentType` | `character`：キャラクター全部<br>`soldier`：兵士<br>`bulwark`：防壁 | **必ず書く** | 移すユニットの種類。 |
| `maxSize` | [数（`amount`・`maxSize`）](#amount) | サイズを問わない | サイズの上限。 |

使っているアクション：魔王召喚、巨人召喚、威圧、クイック威圧、リセット、剣の雨

<a id="moveUnitToHand"></a>

#### `moveUnitToHand`：ユニットを手札に戻す

ユニットのカードを、全部オーナーの手札に戻す。ユニットが場にいなければ、エラーになる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット<br>または `keyUnit`：キーユニット | 対象のユニット | 戻すユニット。 |
| `requiredState` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | 向きを問わない | この向きのときだけ戻す。違えば、何もしない。 |

使っているアクション：誘惑、スイッチ、帰還

<a id="moveUnitCardsToZoneTop"></a>

#### `moveUnitCardsToZoneTop`：ユニットのカードを、ライフの一番上に置く

ユニットのカードを、`order` の順でライフの一番上に置く。最初のカードが一番上になる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット | **必ず書く** | 動かすユニット。 |
| `player` | `targetOwner`：対象のユニットのオーナー | ユニットのオーナー | だれのライフか。 |
| `zone` | `life`：ライフ | `life` | 置く場所。 |
| `order` | [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 順番。`selectUnitCardOrder` で決めたもの。 |

使っているアクション：死の槍

<a id="transformCharacter"></a>

#### `transformCharacter`：兵士を防壁に、防壁を兵士にする

対象のキャラクターを変える。装備兵を防壁にすると、カード1枚ごとに防壁になる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット<br>または `keyUnit`：キーユニット | **必ず書く** | 変えるキャラクター。 |
| `destination` | `opposite`：今と逆<br>`soldier`：兵士<br>`bulwark`：防壁 | `opposite` | 何に変えるか。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態<br>または [選んだ結果（`selection.名前`）](#selectionRef) | 今のまま | 変えた後の向き。 |
| `clearReceivedEffects` | `true`・`false` | `true` | `true` なら、そのキャラクターを対象にしているフォグの効果をなくす。 |
| `clearBattleRole` | `true`・`false` | `true` | アタッカーやブロッカーでなくす。<br>`false` と書いても、いつもなくなる。 |

- この後に、同じ `target` を `toggleUnitState` で使っても効かない（変わる前のユニットを見る）。向きは `state` で決める。
- `target: keyUnit` のときは、キーユニットがもう場にいないか、もう `destination` になっていれば、何もしない。

使っているアクション：ファントムリバース、リバース

<a id="transformSelectedUnits"></a>

#### `transformSelectedUnits`：選んだ自分のユニットを、防壁か兵士にする

`selectUnits` で選んだ自分のユニットを、全部 `destination` にする。装備兵を防壁にすると、カード1枚ごとに防壁になる。受けていた効果と、戦闘の役割はなくなる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `units` | [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 変えるユニット。 |
| `destination` | `soldier`：兵士<br>`bulwark`：防壁 | **必ず書く** | 何に変えるか。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | 今のまま | 変えた後の向き。 |

使っているアクション：幻影

<a id="reorderUnits"></a>

#### `reorderUnits`：自分の場のユニットを並べ替える

`selectUnitOrder` で決めた順に並べ替える。ほかのユニットは動かない。相手に見える記録には、並べ替えたことと数だけを残す。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `order` | [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 新しい順番。空なら、何もしない。 |

使っているアクション：幻影

<a id="transformMatchingUnits"></a>

#### `transformMatchingUnits`：防壁を全部、兵士にする

自分か対戦相手の場の防壁を、全部兵士にする。逆（兵士を防壁にする）はできない。受けていた効果と、戦闘の役割はなくなる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `relation` | `self`：コントローラーの場<br>`opponent`：対戦相手の場 | `self` | だれの場か。 |
| `componentType` | `bulwark`：防壁 | `bulwark` | 変えるもの。 |
| `destination` | `soldier`：兵士 | `soldier` | 何に変えるか。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | 今のまま | 変えた後の向き。 |

使っているアクション：奇襲

<!-- generated:end steps-unit -->

### 向き、フォグ、置き場の状態

<!-- generated:start steps-state -->

<a id="toggleUnitState"></a>

#### `toggleUnitState`：対象のユニットの向きを逆にする

チャージ状態ならドライブ状態に、ドライブ状態ならチャージ状態にする。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット | **必ず書く** | ユニット。 |
| `states` | `charge`：チャージ状態<br>`drive`：ドライブ状態 の並び |  | **書いても読まれない。** 入れ替える向き。いつもチャージ状態とドライブ状態。 |

使っているアクション：なし

<a id="setUnitState"></a>

#### `setUnitState`：対象のキャラクターの向きを決める

対象のキャラクターを、`state` の向きにする。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット | **必ず書く** | キャラクター。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態<br>または [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 向き。 |

使っているアクション：交渉、ツイスト

<a id="setAllUnitState"></a>

#### `setAllUnitState`：当てはまるユニットの向きを全部決める

自分か対戦相手の場の、条件に合うユニットを全部、`state` の向きにする。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `relation` | `self`：コントローラーの場<br>`opponent`：対戦相手の場 | `self` | だれの場か。 |
| `zone` | `field`：場 | `field` | 置き場。 |
| `componentType` | `character`：キャラクター全部<br>`soldier`：兵士<br>`bulwark`：防壁 | `character` | ユニットの種類。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | **必ず書く** | 向き（チャージ状態かドライブ状態か）。 |

使っているアクション：チャージ、追撃、休戦、休息、充足、奇襲

<a id="setTrumpFace"></a>

#### `setTrumpFace`：切札を表か裏にする

切札1枚を、`face` の向きにする。選んだものがないときと、表向きにできないとき（クローズが付いている）は、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `target`：対象のユニット<br>または [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | 切札。 |
| `face` | `up`：表向き<br>`down`：裏向き | **必ず書く** | 表裏。 |

使っているアクション：クイックオープン、メインオープン、クローズ

<a id="setMatchingTrumpFace"></a>

#### `setMatchingTrumpFace`：当てはまる自分の切札を、表か裏にする

コントローラーの切札から、`card` に合うものを、`face` の向きにする（例：追撃の「自分の切札にある♡5を裏向きにする」）。なければ、何もしない。もうその向きのものと、表向きにできないもの（クローズが付いている）は、そのままにする。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `card` | 項目の集まり | **必ず書く** | 切札のカード。 |
| `card.suit` | [スートの条件（`suit`）](#suitCondition) | **必ず書く** | スート。並べて書くと、どれかに当てはまればよい。 |
| `card.rank` | [数字の条件（`rank`）](#rankCondition) | **必ず書く** | 数字。1つ（`"A"`、`"5"`、`"Joker"`）、範囲（`"2..10"`、両端を含む）、並び（`["J", "Q"]`、どれか）で書く。 |
| `face` | `up`：表向き<br>`down`：裏向き | **必ず書く** | 表裏。 |

使っているアクション：追撃、休戦

<a id="setAllTrumpFace"></a>

#### `setAllTrumpFace`：全部の切札を表か裏にする

**両方のプレイヤー**の切札を全部、`face` の向きにする。表向きにできないもの（クローズが付いている）は、そのままにする。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `face` | `up`：表向き<br>`down`：裏向き | **必ず書く** | 表裏。 |

使っているアクション：リセット

<a id="setZoneState"></a>

#### `setZoneState`：置き場の状態を変える

置き場の状態を変える。使うのは、パックを開封済みにするときだけ。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `player` | `self`：このリクエストのコントローラー<br>`controller`：`self` と同じ<br>`opponent`：対戦相手 | `controller` | だれの置き場か。 |
| `zone` | `pack`：パック | **必ず書く** | 置き場。 |
| `property` | `opened`：開封済みか | **必ず書く** | 変える状態。 |
| `value` | `true`・`false` | **必ず書く** | 新しい値。 |

使っているアクション：パック開封

<a id="createFog"></a>

#### `createFog`：フォグを置く

キーカードを全部フォグに置き、対象に付ける。フォグは、ターンの終わり（`cleanupFogs`）に墓地に行く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `component` | 文字 | **必ず書く** | フォグの `id`。 |
| `card` | `key` |  | **書いても読まれない。** 置くカード。いつもキーカード全部。 |
| `bindings` | 項目の集まり | **必ず書く** | `target`（何に付けるか）と `amount`（サイズをいくつ変えるか）を書く。`target` は `target`（対象のユニットか切札）か `self.soldiers`（自分の兵士全部。後から場に出た兵士にも効く）。 |
| `bindings.target` | `target`：対象のユニットか切札<br>`self.soldiers`：自分の兵士全部 | **必ず書く** | 何に付けるか。 |
| `bindings.amount` | [数（`amount`・`maxSize`）](#amount) | サイズを変えない（切札に付けるフォグ） | サイズをいくつ変えるか。 |

使っているアクション：ダウン、フォース、クローズ、アップ

<a id="removeFog"></a>

#### `removeFog`：フォグを取り除く

自分のフォグから、条件に合うものを取り除く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `component` | 文字 | **必ず書く** | フォグの `id`。 |
| `target` | `target`：対象のユニット | どのユニットのフォグでも | そのユニットを対象にしているフォグに限る。 |

- フォグのカードは**墓地に行かず、ゲームからなくなる**。今はどのアクションも使っていない。使う前に、直す必要がある。

使っているアクション：なし

<a id="cleanupFogs"></a>

#### `cleanupFogs`：全員のフォグを墓地に移す

両方のプレイヤーのフォグを、全部同時に墓地に移す。

項目はない（`{}` と書く）。

使っているアクション：エンド

<!-- generated:end steps-state -->

### リクエストに働く

<!-- generated:start steps-request -->

<a id="checkActiveComponent"></a>

#### `checkActiveComponent`：切札が置いてあるかを調べる

決まった切札が、今、置いてあるかを調べ、結果を `resultId` に残す。「切札の♠Jが表の場合」のように、解決するときに確かめると書いてあるときに使う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `relation` | `self`：コントローラー<br>`opponent`：その対戦相手 | **必ず書く** | だれの切札か。 |
| `component` | 文字 | **必ず書く** | 切札の `id`。 |
| `face` | `up`：表向き<br>`down`：裏向き | `up` | 表裏。 |
| `resultId` | 文字 | **必ず書く** | 置いてあるか（`true`・`false`）を残す名前。`ifResult` で使う。 |

- 起動条件の `activeComponent` は、リクエストするときに見る。リクエストした後で切札が裏になったり、墓地へ移ったりすることがある。

使っているアクション：魔王召喚、巨人召喚、騎士召喚、クイック騎士召喚、リアニメーター召喚、クイックリアニメーター召喚、策士召喚、クイック策士召喚、カウンター策士召喚、破砕士召喚、クイック破砕士召喚

<a id="checkActionTarget"></a>

#### `checkActionTarget`：ほかのアクションの対象にできるかを調べる

対象のユニットを、`action` の対象にできるかを調べ、結果を `resultId` に残す。「装備アクションの対象にできる場合」と書いてあるときに使う。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `action` | 文字 | **必ず書く** | 調べるアクション。 |
| `target` | `target`：対象のユニット | **必ず書く** | 調べるユニット。 |
| `resultId` | 文字 | **必ず書く** | 対象にできるか（`true`・`false`）を残す名前。`ifResult` で使う。 |

- `action` に書けるのは、`requestAction` でリクエストできて、ユニットを対象に取るアクションだけ。このアクションの対象と、`action` の対象が、場と切札、自分と相手で食い違うものは、検査で止める。
- 見るのは、対象の条件だけ。コストや、キーカードを持っているかは見ない。
- 対象の条件がキーカードで変わるとき（装備の「スートが等しい」）は、キーカードにできるカードのどれか1枚で対象にできればよい。スートのない魔術士は、装備の対象にできない。

使っているアクション：修繕

<a id="requestAction"></a>

#### `requestAction`：効果の中で、ほかのアクションをリクエストする

`action` をリクエストする。ユニットを対象に取るアクションなら、対象のユニットを対象に、選んだ自分の墓地のカードをキーカードにする（修繕の装備）。対象もキーカードもないアクションなら、`action` だけを書く（追撃のアタック）。コストは払わない。リクエストした後は、ふつうのリクエストと同じで、ステージに積まれ、無効にもされる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `action` | 文字 | **必ず書く** | リクエストするアクション。 |
| `target` | `target`：対象のユニット | 対象のないアクション | 対象にするユニット。 |
| `key` | [選んだ結果（`selection.名前`）](#selectionRef) | キーカードのないアクション | キーカード。`selectCards` で、自分の墓地から選んだもの。 |
| `resultId` | 文字 | 結果を残さない | リクエストしたか（`true`・`false`）を残す名前。`ifResult` で使う。 |

- リクエストできるのは、直接・通常で、キーユニットのないアクションのうち、ユニットを対象に取りキーカードが1枚のものか、対象もキーカードもないもの。使える回数が決まっているアクションは、`usageLimit` に `counts: direct` があるときだけ。ほかは検査で止める。
- `key` は、`selectCards`（`zone: grave`、`count` は 1）で、自分の墓地から選んだものだけ。`condition` は、`action` のキーカードの条件に合わせる（装備なら `sameSuitAsTarget: true`）。合わないカードも選べる書き方は、検査で止める（`condition.component` は調べない）。
- 手番、チャンス、起動条件は見ない。対象とキーカードが `action` の条件に合わなければ、エラーになる。先に `checkActionTarget` で調べる。
- カードを選んでいなければ、リクエストしない。

使っているアクション：追撃、修繕

<a id="cancelRequest"></a>

#### `cancelRequest`：リクエストを無効にする

対象のリクエストか、`selectRequest` で選んだリクエストをステージから取り除き、キーカードを、リクエストしたプレイヤーの墓地に移す。効果は行わない。選んだものがなければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `target` | `targetRequest`：対象のリクエスト<br>または [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | リクエスト。 |

- `uncounterable: true` が止めるのは、対象の条件に `counterableOnly: true` と書いたアクションだけ。この命令は、どのリクエストも無効にする。

使っているアクション：カウンター、悪あがき、相殺、休戦、カウンター策士召喚、罠カウンター、停戦

<a id="matchRequestKeyCards"></a>

#### `matchRequestKeyCards`：リクエストのキーカードと比べる

対象のリクエストのキーカードの中に、自分のキーカードと同じカードがあるかを調べ、結果を `resultId` に残す。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `request` | `targetRequest`：対象のリクエスト | **必ず書く** | リクエスト。 |
| `card` | `key`：キーカード（1枚目） | **必ず書く** | 比べるカード。 |
| `predicate` | `samePrintedCard`：スートと数字が同じ | **必ず書く** | 比べ方。 |
| `resultId` | 文字 | **必ず書く** | 結果（`true`・`false`）を残す名前。 |

- 対象のリクエストにキーカードがないと、エラーになる。

使っているアクション：罠カウンター

<a id="replaceRequestTarget"></a>

#### `replaceRequestTarget`：リクエストの対象を変える

対象のリクエストの対象を、`selectActionTarget` で選んだものに変える。選んだものがなければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `request` | `targetRequest`：対象のリクエスト | **必ず書く** | リクエスト。 |
| `selection` | 文字 | **必ず書く** | 選んだ結果の `id`。`selection.` は付けない。 |
| `targetDefinitionId` | 文字 | 選んだ対象のもの | 変える対象の `id`。書かなくてよい。 |

使っているアクション：対象変更

<a id="moveRequestKeyCardsToHand"></a>

#### `moveRequestKeyCardsToHand`：キーカードを手札に戻す

このリクエストのキーカードを、全部コントローラーの手札に戻す。墓地には行かない。

項目はない（`{}` と書く）。

使っているアクション：帰還

<!-- generated:end steps-request -->

### 戦闘とターン

<!-- generated:start steps-battle -->

<a id="startAttack"></a>

#### `startAttack`：攻撃する

選んだキャラクターをドライブ状態にし、アタッカーにする。選んだものがなければ、何もしない。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `attackers` | [選んだ結果（`selection.名前`）](#selectionRef) | **必ず書く** | アタッカー。 |
| `defender` | `opponent`：対戦相手<br>`targetPlayer`：対象のプレイヤー | `opponent` | 攻撃される側。 |
| `target` | `target`：対象のユニット |  | アタッカー1体の、古い書き方。今は使わない。 |

使っているアクション：アタック

<a id="declareBlock"></a>

#### `declareBlock`：ブロックする

選んだキャラクターを、アタッカーごとのブロッカーにする。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `assignments` | [選んだ結果（`selection.名前`）](#selectionRef) | `selection.blocks` | ブロッカーの割り当て。 |
| `blocker` | `target`：対象のユニット |  | ブロッカー1体の、古い書き方。`assignments` を使う。 |

使っているアクション：ブロック

<a id="judgeDamage"></a>

#### `judgeDamage`：ダメージ判定をする

アタッカーごとに戦闘の結果を決め、負けたユニットを墓地に移し、ダメージを与える。

項目はない（`{}` と書く）。

使っているアクション：ダメージ判定

<a id="cleanupBattleState"></a>

#### `cleanupBattleState`：戦闘を終わらせる

全部のアタッカーとブロッカーを、アタッカーでもブロッカーでもなくす。

項目はない（`{}` と書く）。

使っているアクション：停戦

<a id="endTurn"></a>

#### `endTurn`：ターンを終える

ターンプレイヤーを対戦相手に変え、使った回数を0に戻す。

項目はない（`{}` と書く）。

使っているアクション：エンド

<!-- generated:end steps-battle -->

## 6. 言葉と式

<!-- generated:start words -->

<a id="playerRef"></a>

### プレイヤーを指す言葉

プレイヤーを指す言葉。

| 書き方 | 意味 |
|---|---|
| `self` | このリクエストのコントローラー |
| `controller` | `self` と同じ |
| `opponent` | コントローラーの対戦相手 |
| `targetPlayer` | 対象のプレイヤー（対象がユニットのときは、そのオーナー） |
| `targetOwner` | 対象のユニットのオーナー |
| `turnPlayer` | ターンプレイヤー |
| `nonTurnPlayer` | 非ターンプレイヤー |

<a id="selectionRef"></a>

### 選んだ結果（`selection.名前`）

前の命令で選んだものを、`selection.` と、その命令の `id` で指す。

<a id="amount"></a>

### 数（`amount`・`maxSize`）

数か、次の言葉のどれか1つ。

| 書き方 | 意味 |
|---|---|
| `key.rankValue` | キーカード（1枚目）の数字 |
| `-key.rankValue` | キーカード（1枚目）の数字に、マイナスを付けた数 |
| `keyCards.totalRankValue` | キーカード全部の数字の合計 |
| `keyCards.sumRankValue` | `keyCards.totalRankValue` と同じ |
| `keyCards.spade.rankValue` | ♠のキーカードの数字。2枚以上あれば1枚目、なければ0 |
| `keyCards.diamond.rankValue` | ♢のキーカードの数字。2枚以上あれば1枚目、なければ0 |
| `targetRequest.keyCards.totalRankValue` | 対象のリクエストの、キーカード全部の数字の合計 |

- 足し算などの計算は書けない（`key.rankValue + 1` は検査で止まる）。計算できるのは、条件の式だけ。
- ♡と♣の数字を指す言葉は、まだない。
- キーカードが2枚以上のアクションでは、`key.rankValue` を使わず、`keyCards.` で始まる言葉を使う。プレイヤーが選んで再開した後に、1枚目が分からなくなることがある。

<a id="condition"></a>

### 条件の式（`condition`）

2つの数を比べる式。`==`、`!=`、`>=`、`<=`、`>`、`<` で比べ、`&&`（かつ）と `||`（または）でつなぐ。左右には `+`、`-`、`%`（割った余り）が使える。

| 書き方 | 意味 |
|---|---|
| `target.size` | 対象のユニットのサイズ（フォグの分も入る） |
| `keyUnit.size` | キーユニットのサイズ（フォグの分も入る） |
| `key.rankValue` | キーカード（1枚目）の数字 |
| `keyCards.totalRankValue` | キーカード全部の数字の合計 |
| `keyCards.sumRankValue` | `keyCards.totalRankValue` と同じ |
| `keyCards.spade.rankValue` | ♠のキーカードの数字 |
| `keyCards.diamond.rankValue` | ♢のキーカードの数字 |
| `keyCards.sameAsTarget.count` | キーカードのうち、対象のユニット（切札）のカードと、スートと数字が同じものの枚数 |
| `targetRequest.keyCards.count` | 対象のリクエストの、キーカードの枚数 |
| `targetRequest.keyCards.totalRankValue` | 対象のリクエストの、キーカード全部の数字の合計 |
| `targetRequest.keyCards.first.rankValue` | 対象のリクエストの、キーカード（1枚目）の数字 |
| `targetRequest.keyCard.rankValue` | `targetRequest.keyCards.first.rankValue` と同じ |
| `self.hand.count` | コントローラーの手札の枚数 |
| `opponent.hand.count` | 対戦相手の手札の枚数 |
| `targetPlayer.hand.count` | 対象のプレイヤーの手札の枚数 |
| `movedUnits.count` | `moveSelectedUnitsToGraveyard` で墓地に移したユニットの数 |
| `movedUnits.totalSize` | `moveSelectedUnitsToGraveyard` で墓地に移したユニットの、サイズの合計（移す直前。フォグの分も入る） |

- かっこ、`*`、`/` は使えない。
- `&&` を先に見て、その後に `||` を見る。
- `+`、`-`、`%` は、左から順に計算する。
- `%` の右が0以下だと、エラーになる。
- マイナスの数（`-1`）は書けない。

<a id="eventPath"></a>

### きっかけの出来事の中の値（`sourceEvent.`）

誘発したアクションで、きっかけの出来事の中の値を指す（例：`sourceEvent.payload.combat.attackerPlayerKey`）。

<a id="unitFilter"></a>

### ユニットの条件（`selectUnits` などの `condition`）

書いた条件を全部満たすユニットだけを選べる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `label` | `攻撃`：アタッカーになれる<br>`防御`：ブロッカーになれる<br>`attack`：`攻撃` と同じ<br>`defense`：`防御` と同じ<br>または、その並び |  | ラベル。並べて書くと、どれかでよい。 |
| `state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 |  | 向き（チャージ状態かドライブ状態か）。 |
| `componentType` | `character`：キャラクター |  | コンポーネントの種類。 |
| `characterType` | `soldier`：兵士<br>`bulwark`：防壁 |  | 兵士か防壁か。 |
| `canAttack` | `true`・`false` |  | `true` なら、このターンに場に出たキャラクターを（速攻を除いて）選べなくする。 |

<a id="cardFilter"></a>

### カードの条件（`selectCards` の `condition`）

書いた条件を全部満たすカードだけを選べる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `component` | 文字 |  | そのキャラクターになれるカード（`unitCondition` の `suit` と `rank` を見る）。 |
| `card` | 項目の集まり |  | `suit` と `rank` をまとめて書く書き方。 |
| `card.suit` | [スートの条件（`suit`）](#suitCondition) | どのスートでもよい | スート。並べて書くと、どれかに当てはまればよい。 |
| `card.rank` | [数字の条件（`rank`）](#rankCondition) | どの数字でもよい | 数字。1つ（`"A"`、`"5"`、`"Joker"`）、範囲（`"2..10"`、両端を含む）、並び（`["J", "Q"]`、どれか）で書く。 |
| `suit` | [スートの条件（`suit`）](#suitCondition) | どのスートでもよい | スート。並べて書くと、どれかに当てはまればよい。 |
| `rank` | [数字の条件（`rank`）](#rankCondition) | どの数字でもよい | 数字。1つ（`"A"`、`"5"`、`"Joker"`）、範囲（`"2..10"`、両端を含む）、並び（`["J", "Q"]`、どれか）で書く。 |
| `sameSuitAsTarget` | `true`：対象のユニットと同じスートに限る |  | 対象のユニットと同じスートのカード。 |

<!-- generated:end words -->

## 7. コンポーネントの項目

コンポーネントは、キャラクター、フォグ、切札の定義です。

<!-- generated:start component -->

<a id="component"></a>

### コンポーネント

キャラクター、フォグ、切札の定義。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `id` | 文字 | **必ず書く** | コンポーネントの名前（コードと記録が使う）。 |
| `name` | 文字 | **必ず書く** | 画面に出る名前。 |
| `ruby` | 文字 |  | **書いても読まれない。** 読みがな。 |
| `type` | `character`：キャラクター<br>`fog`：フォグ<br>`trump`：切札 | **必ず書く** | 種類。 |
| `zone` | `field`：場<br>`fog`：フォグ<br>`trump`：切札の置き場 | **必ず書く** | 置き場。 |
| `display` | [画面での見せ方（`display`）](#componentDisplay) |  | 画面での見せ方。 |
| `unitCondition` | [キャラクターや切札になる条件（`unitCondition`）](#unitCondition) | カードから自動では決まらない | どのカードをどう置くと、このキャラクターや切札になるか。 |
| `properties` | [性質（`properties`）](#componentProperties) |  | 性質。 |
| `abilities` | [能力（`abilities` の中の1つ）](#ability) の並び |  | 能力。 |
| `actions` | 文字 の並び | この切札だけのアクションはない | 切札だけに書く。この切札を持つプレイヤーだけが使えるアクションの `id`。<br>裏向きでも、持ち主の一覧に入る。表向きのときだけ使えるようにするには、アクションの条件に `activeComponent` を書く。<br>フレームに切札を足すときは、ここに書いたアクションも全部フレームに書く。足りないと、始めるときにエラーになる。 |
| `text` | 項目の集まり |  | **書いても読まれない。** 人が読むための文。`summary`（短い説明）と `ability`（能力の文）。対戦の動きには使わない。画面の切札の詳細に `ability` が出るので、表切札には、公式の能力の文を必ず書く（能力がない切札は「なし」）。 |

<a id="componentDisplay"></a>

### 画面での見せ方（`display`）

画面での見せ方。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `kind` | 文字 | `name` を使う | 画面に出る種類の名前。 |
| `labels` | `attack`：攻撃。アタッカーになれる<br>`defense`：防御。ブロッカーになれる<br>`haste`：速攻。場に出たターンにアタッカーになれる<br>`攻撃`：`attack` と同じ<br>`防御`：`defense` と同じ<br>`速攻`：`haste` と同じ の並び |  | ラベルの別の書き方。`properties.labels` に書くほうを勧める。 |

<a id="unitCondition"></a>

### キャラクターや切札になる条件（`unitCondition`）

カードと表裏から、どのキャラクターか、どの切札かを決める条件。1つの置き方が、2つに当てはまるとエラーになる。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `otherwise` | `true`：同じ置き場の、ほかの定義のどれにも当てはまらないときだけ、これになる（未割当の切札） | ほかの定義に関係なく決まる | ほかに当てはまるものがないときだけの定義か。札の名前を並べずに「それ以外の札」を書くときに使う。 |
| `cards` | 項目の集まり |  | カードの条件。枚数は `count`（ちょうど）、`minCount`（以上）、`maxCount`（以下）で、全部のカードに同じ条件は `rank`・`suit` で、1枚ごとに違う条件は `each` で書く。<br>`rank` に並び（`["J", "Q"]`）は書けない。1つか、範囲で書く。 |
| `cards.count` | 整数 |  | ちょうどの枚数。 |
| `cards.minCount` | 整数 |  | この枚数以上。 |
| `cards.maxCount` | 整数 |  | この枚数以下。 |
| `cards.rank` | `A`・`2`・`3`・`4`・`5`・`6`・`7`・`8`・`9`・`10`・`J`・`Q`・`K`・`Joker`<br>または 文字 |  | 数字。 |
| `cards.suit` | [スートの条件（`suit`）](#suitCondition) | どのスートでもよい | スート。並べて書くと、どれかに当てはまればよい。 |
| `cards.sameSuit` | `true`：全部同じスートに限る | 問わない | 全部のカードが同じスート（装備兵）。 |
| `cards.each` | 項目の集まり の並び | カードごとの条件はない | カード1枚ごとに違う条件（「♠J と ♡2〜10」）。並べた数がカードの枚数になり、1枚ずつ、別々の条件に当てはまること。カードの順は問わない。 |
| `cards.each[].suit` | [スートの条件（`suit`）](#suitCondition) | どのスートでもよい | スート。並べて書くと、どれかに当てはまればよい。 |
| `cards.each[].rank` | `A`・`2`・`3`・`4`・`5`・`6`・`7`・`8`・`9`・`10`・`J`・`Q`・`K`・`Joker`<br>または 文字 |  | 数字。 |
| `face` | `up`：表向き<br>`down`：裏向き | 問わない | 表裏。 |

- 切札には必ず書く。何の切札かは、表裏とカードから毎回決める。表向きの切札が、どれにも当てはまらないとエラーになる（`otherwise: true` の定義がフレームにあれば、それになる）。

<a id="componentProperties"></a>

### 性質（`properties`）

キャラクターの性質。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `characterType` | `soldier`：兵士<br>`bulwark`：防壁 | 兵士でも防壁でもない | 兵士か防壁か。 |
| `labels` | `attack`：攻撃。アタッカーになれる<br>`defense`：防御。ブロッカーになれる<br>`haste`：速攻。場に出たターンにアタッカーになれる<br>`攻撃`：`attack` と同じ<br>`防御`：`defense` と同じ<br>`速攻`：`haste` と同じ の並び | 攻撃と防御 | ラベル。<br>防壁で省略しても「攻撃」が付き、アタッカーに選べるようになる。防壁には必ず書く。 |
| `eligibleAsPresetSoldier` | `true`・`false` | 選べない | `true` なら、対戦の前に場に置く兵士に選べる。 |
| `size` | 整数<br>または 文字 | カードの数字の合計 | サイズ。数を書くと、カードの数字によらず、その数になる（リアニメーターの 11）。<br>文字で書いたもの（`unit.cards[0].rankValue`）は説明だけで、サイズはカードの数字の合計になる。<br>アップやダウンなどのフォグは、どちらにも足す。 |

<a id="ability"></a>

### 能力（`abilities` の中の1つ）

表向きで置かれている間、ずっと働く能力。1つの項目に、能力を1つだけ書く。

| 項目 | 書く値 | 省略すると | 説明 |
|---|---|---|---|
| `preventTargeting` | 項目の集まり |  | キャラクターに書く。このユニットを、`actionId` のアクションの対象にできない（「装備アクションの対象にできない。」）。`preventTargeting: {}` と書くと、どのアクションの対象にもできない（「アクションの対象にできない。」）。<br>自分のアクションの対象にもできない。対象を後から変えることも、できない。<br>止まるのは、アクションの対象（`targets`）だけ。キーユニット、コスト、`selectUnits` で選ぶこと、全部のユニットに効く効果は、止まらない。 |
| `preventTargeting.actionId` | 文字 | 全部のアクション | 対象にできないアクション。 |
| `requireAction` | 項目の集まり |  | キャラクターに書く。自分のターンに、できる限り `actionId` をリクエストし、その中の `selection` で、このユニットを必ず選ぶ（巨人のアタック）。それまでは、`before` のアクションをリクエストできない。<br>今 `actionId` をリクエストすれば、このユニットを選べるときだけ働く。ドライブ状態や、場に出たばかりでアタックできないとき、`actionId` をもうリクエストできないとき（1ターンに1回など）は、`before` を選べる。<br>`actionId` は、キーカードも対象もないアクションにする。どちらかがあると、リクエストできないと数え、働かない。 |
| `requireAction.actionId` | 文字 | **必ず書く** | リクエストするアクション。 |
| `requireAction.selection` | 文字 | **必ず書く** | `actionId` の `selectUnits` の `id`。この選択で、このユニットを選ばない組み合わせは出ない。 |
| `requireAction.before` | 文字 | **必ず書く** | 先に `actionId` をリクエストするまで、選べないアクション。 |
| `costModifier` | 項目の集まり |  | 自分の場にいる間、自分のアクションのコストを減らす。`filter` の `actionType`（アクションの種類）と `timing`（タイミング）に合うアクションから、`remove.symbol` のコストを全部なくす。 |
| `costModifier.filter` | 項目の集まり | 全部のアクション | 対象のアクション。 |
| `costModifier.filter.actionType` | `basic`・`summon`・`magic`・`sorcery`・`triggered`・`packOperation`・`rareCardOperation`・`trumpOperation`・`soldierOrigin` |  | アクションの種類。 |
| `costModifier.filter.timing` | `main`・`quick`・`block`・`damageJudge` |  | タイミング。 |
| `costModifier.remove` | 項目の集まり | **必ず書く** | なくすコスト。 |
| `costModifier.remove.symbol` | `B`・`L`・`D`・`S` | **必ず書く** | コストの記号。 |
| `preventDamage` | 項目の集まり |  | `dealDamage` のダメージを、0点にする。 |
| `preventDamage.target` | `self`：この能力のプレイヤー | **必ず書く** | 守るプレイヤー。 |
| `preventDamage.source` | 項目の集まり |  | 防ぐダメージ。 |
| `preventDamage.source.requestController` | `opponent`：対戦相手 | だれでも | ダメージを与えるリクエストのコントローラー。 |
| `preventDamage.source.keyCardsIncludeSuit` | `spade`：♠ | 何でも | キーカードに入っているスート。<br>コードが見るのは `spade` だけ。ほかのスートと書くと、条件がないのと同じになる。 |
| `preventDamage.condition` | 項目の集まり | いつでも | 働く条件。 |
| `preventDamage.condition.exists` | 項目の集まり |  | 自分の場に、指定した種類がいる。 |
| `preventDamage.condition.exists.zone` | `field` | **必ず書く** | 場。 |
| `preventDamage.condition.exists.controller` | `self` | **必ず書く** | 自分。 |
| `preventDamage.condition.exists.componentType` | `character`：キャラクター | **必ず書く** | 種類。 |
| `damageJudgeModifier` | 項目の集まり |  | ダメージ判定のルールを変える。使えるのは、次の2つの組み合わせだけ。<br>- `matchup: soldierVsSoldiers` と `rule: revolution`：革命。どちらかの場にあれば、両方のプレイヤーに効く。<br>- `matchup: soldierVsBulwark` と `rule: preserveAttackerOnMatchedBulwark`：防壁と数字が合っても、このアタッカーは墓地に行かない。 |
| `damageJudgeModifier.matchup` | `soldierVsSoldiers`・`soldierVsBulwark` | **必ず書く** | 戦う組み合わせ。 |
| `damageJudgeModifier.rule` | `revolution`・`preserveAttackerOnMatchedBulwark` | **必ず書く** | 変えるルール。 |
| `grantLabel` | 項目の集まり |  | 自分の場の、当てはまるユニットが、`label` のラベルを持つ。切札が裏になるか墓地へ移ると、すぐになくなる。<br>ラベルそのものは、何もしない。キーユニットの条件（`keyUnit` の `label`）で使う。`properties.labels` の攻撃・防御・速攻は、ここからは与えられない。 |
| `grantLabel.target` | 項目の集まり | **必ず書く** | ラベルを持つユニット。 |
| `grantLabel.target.relation` | `self`：この能力のプレイヤー | **必ず書く** | だれの場のユニットか。 |
| `grantLabel.target.characterType` | `soldier`：兵士（一般兵、英雄、エース、魔術士、装備兵）<br>`bulwark`：防壁 | **必ず書く** | 兵士か防壁か。 |
| `grantLabel.target.suit` | [スートの条件（`suit`）](#suitCondition) | どのスートでもよい | スート。並べて書くと、どれかに当てはまればよい。 |
| `grantLabel.label` | 文字 | **必ず書く** | ラベルの名前。公式の `〈…〉` の中の文字。 |
| `preventFaceUp` | 項目の集まり |  | フォグだけに書く。フォグが付いている切札は、表向きにできない。 |
| `preventFaceUp.target` | `binding.target`：`createFog` の `bindings.target` | **必ず書く** | 表向きにできない切札。 |
| `preventStateChange` | 項目の集まり |  | 指定したアクションの効果で、キャラクターをこの向きにできなくする。どちらかの場にあれば、両方のプレイヤーに効く。アクションは解決するので、その後の誘発は止まらない。<br>コードが見る命令は `setAllUnitState` だけ。`setUnitState` と `toggleUnitState` で向きを変えるアクションは、止まらない。 |
| `preventStateChange.actionId` | 文字 | **必ず書く** | 止めるアクション。 |
| `preventStateChange.state` | `charge`：チャージ状態<br>`drive`：ドライブ状態 | **必ず書く** | 向き（チャージ状態かドライブ状態か）。 |
| `sizeModifier` | 項目の集まり |  | **書いても読まれない。** サイズを変えるフォグの説明。<br>ここを変えても、動きは変わらない。サイズを変えるのは、`createFog` の `bindings`。 |
| `grantAbility` | 項目の集まり |  | **書いても読まれない。** 能力を与えることの説明。<br>ここを変えても、動きは変わらない。革命のドローは、誘発アクション `action.revolutionDraw` で書いてある。 |

<!-- generated:end component -->

## 8. YAML の外で決まっていること

次の決まりは、YAML ではなくコードにあります。YAML を直しても変わりません。

| 決まり | コード（`src/engine/`） |
|---|---|
| ユニットのサイズ。カードの数字の合計に、フォグの `amount` を足す | `rules/AbilityEvaluator.ts` の `calculateUnitSize` |
| ダメージ判定。どちらが墓地に行くか、何点のダメージか | `rules/damageJudgeUtils.ts` |
| 防壁と数字が合うか（Joker の防壁は、いつも合う） | `rules/damageJudgeUtils.ts` の `resolveSoldierVsBulwarkCombat` |
| A を装備した兵士に、速攻が付く。装備した兵士は、いつも `character.armedSoldier` になる | `rules/commandHandlers.ts` の `mountUnitHandler` |
| 世代交代で止まるカード（Joker、A、J、Q、K） | `rules/commandHandlers.ts` の `takeUntilLegacyCardHandler` |
| このターンに場に出たキャラクターは、速攻がなければアタッカーに選べない（`selectUnits` の `id` が `attackers` のとき） | `rules/EffectInterpreter.ts` の `findSelectableUnits` |
| B・J の進め方と点数の数え方 | `rules/commandHandlers.ts` の `playBlackjackHandler` |
| ブロッカーの組み合わせ。1体のアタッカーに、どれか1体か、兵士だけで2体以上。防壁は、ほかのブロッカーと組めない | `decision/LegalPatternGenerator.ts` の `iterateBlockAssignments` |
| 出来事が起きたとき、ターンプレイヤーから順に、その人のアクションを見る | `rules/TriggerResolver.ts` の `resolveTriggers` |
| だれが、どのアクションを持っているか。共通のアクションと、自分の切札の `actions` | `rules/playerActions.ts` の `getPlayerActions` |
| 切札が、今は何の切札か。表裏とカードから、`unitCondition` で決める | `rules/trumpUtils.ts` の `resolveTrumpComponent` |
| ダメージを受けない能力（要塞）。効果を発揮する直前に1回だけ決め、効果の途中では変えない | `rules/CommandRegistry.ts` の `resolveRequest` |
| 誘発した通常のメインは、ステージが空でなければ捨てる | `rules/requestBufferUtils.ts` の `discardIfStageIsOccupied` |
| 誘発したアクションを処理する順番。同じ人の、同じスピードとタイミングのものは、その人が選ぶ | `rules/TriggerProcessingCoordinator.ts` の `compareRequests`、`rules/triggerOrder.ts` |
| 解決した後に、キーカードを墓地に移す | `rules/CommandRegistry.ts` の `finalizeRequestKeyCards` |
| 墓地の一番上のカードを選ぶ。2枚以上が同時に墓地へ移ったときと、墓地からカードを取り出して2枚以上残ったとき（すぐ後にキーカードが乗るなら、今の一番上のままにして、聞かない） | `rules/GraveTopCoordinator.ts` |

また、次の `id` は、コードが名前で見分けています。**名前を変えると、動きが変わります。**

| `id` | コードがすること |
|---|---|
| `action.attack`、`action.block` | アタッカーとブロッカーを、自分の場のチャージ状態のユニットに限る。`action.block` は、自分を攻撃しているアタッカーがいるかも確かめる（`rules/ActionRequestValidator.ts`） |
| `action.twist` | スピードが通常でなければ、エラーにする（同じファイル） |
| `action.damageJudge` | ダメージ判定で場から墓地に移ったユニットのカードの原因として、いつもこの名前を記録する。ブロックされずに与えたダメージのカードには、記録しない。要塞の反撃が、この名前を見て誘発する（`rules/damageJudgeUtils.ts`） |
| `action.setBulwark` | 選ぶ画面の文を「防壁カード選択」にする（`decision/LegalPatternGenerator.ts`） |
| `character.armedSoldier` | 装備した兵士にする（`rules/commandHandlers.ts`） |
| `action.attack` など15アクション | 画面の「Core Battle」と、一部の自動対戦（`simulate:single` など）は、この15だけで遊ぶ（`rules/RulePackageSelector.ts` の `PLAYTEST_SUPPORTED_ACTION_IDS`）。公式のフォーマットの対戦は、`src/data/regulations/` の一覧を使うので、関係ない |

このほか、AI と試合の記録も、いくつかの `id` を名前で見ています。

## 9. 書いても読まれない項目

次の項目は、書けますが、コードは読みません。**直しても、対戦の動きは変わりません。**

<!-- generated:start unread -->

- アクションの `ruby`
- アクションの `text`
- キーカード（`key`）の `id`
- コンポーネントの `ruby`
- コンポーネントの `text`
- 能力（`abilities` の中の1つ）の `sizeModifier`
- 能力（`abilities` の中の1つ）の `grantAbility`
- `selectBlockAssignments` の `attackers`
- `selectDiscardCards` の `zone`
- `takeUntilLegacyCard` の `player`
- `playBlackjack` の `target`
- `toggleUnitState` の `states`
- `createFog` の `card`

<!-- generated:end unread -->

## 10. 検査が調べること、調べないこと

`npm run rules:check` と `npm test` が調べること：

- 知らない項目、知らない命令、書けない値、書き忘れ
- 指している名前があるか（コンポーネント、アクション、前に選んだもの、命令の結果、対象、選択肢）
- 条件の式の言葉と形
- 命令の名前、命令の引数、式で使える言葉が、コードと元のファイルで同じか
- この仕様書の表が、元のファイルから作り直してあるか

**調べないこと：**

- **説明の意味が正しいか。** 命令を足したり変えたりしたら、コードを動かして確かめる。
- **`text` の文と `effect` の動きが、同じ意味か。** 公式ルールの文と比べて、人が確かめる。
- 命令の順番が正しいか。
- 誘発条件に、「自分の」「対戦相手が」を書き忘れていないか。書き忘れると、2人とも誘発する。「ターンプレイヤーであり」と、画面に出す文（`text.trigger`）だけは、公式の YAML と比べて調べる（`officialYamlParity.test.ts`）。
- 選んだものの使い方が合っているか。調べるのは、同じ名前を選ぶ命令が前にあるかだけ。`then` の中で選んだものを外で使う、手札から選んだものを墓地から動かす、などは通る。
- 出来事の中の場所（`sourceEvent.` の後）が、本当にあるか。
- コンポーネントの種類が、命令に合っているか（`summonUnit` にフォグを書くなど）。
- キーカードを使う命令（`createFog`、`card` を書かない `summonUnit`）があるのに、`key` を書き忘れていないか。
