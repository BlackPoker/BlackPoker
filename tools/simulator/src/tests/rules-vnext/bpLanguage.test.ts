import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parse } from "yaml";
import { lintSchema, languageSchema } from "../../cli/bpLanguage/schema";
import { readRuleFiles, RuleFile, validateRuleFiles } from "../../cli/bpLanguage/files";
import { readDocs, renderDocs, SECTIONS } from "../../cli/bpLanguage/docs";

/**
 * BP言語（rules-vnext の YAML）の検査（#730）。
 * 書き方の説明と、検査は、どちらも src/data/rules-vnext-spec/bp-language.schema.json から作る。
 */
describe("BP言語の検査", () => {
  const files = readRuleFiles();

  /** 1つのファイルの1か所だけを書き換えて、出た間違いを返す */
  const problemsAfter = (name: string, before: string, after: string): string[] => {
    const target = files.find((f) => f.name === name);
    expect(target, name).toBeDefined();
    expect(target!.text.split(before).length - 1, `「${before}」は ${name} に1か所だけある`).toBe(1);
    const changed: RuleFile[] = files.map((f) => (f === target ? { ...f, text: f.text.replace(before, after) } : f));
    return validateRuleFiles(changed);
  };

  it("表切札の能力の文は、公式の一覧の trumpAbility と同じ", () => {
    const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
    const abilityOf = (name: string) => official.trumpList.flatMap((entry: any) => entry.trumps ?? []).find((t: any) => t.trumpName === name)?.trumpAbility.trim();
    const trumps = files.flatMap((f) => parse(f.text).components ?? []).filter((c: any) => c.type === "trump" && c.unitCondition?.face === "up")
      .filter((c: any) => c.id !== "trump.unassignedTrump"); // 公式の一覧には、まだない（#672 の反映を待つ）
    expect(trumps.length).toBeGreaterThanOrEqual(2);
    expect(trumps.map((t) => [t.name, t.text?.ability])).toEqual(trumps.map((t) => [t.name, abilityOf(t.name)]));
  });

  it("スキーマ自身に書き間違いがない", () => {
    expect(lintSchema()).toEqual([]);
  });

  it("スキーマに、検査が知らない言葉を書くと分かる", () => {
    const broken = { ...languageSchema, definitions: { ...languageSchema.definitions, extra: { description: "例", maxLength: 3 } } };
    expect(lintSchema(broken)).toEqual(["#/definitions/extra: 検査が知らない言葉「maxLength」"]);
  });

  it("今のルールの YAML は、全部書き方に合っている", () => {
    expect(files.length).toBeGreaterThanOrEqual(46);
    expect(validateRuleFiles(files)).toEqual([]);
  });

  it("仕様書の表が、スキーマと YAML から作り直してある（古ければ npm run rules:docs）", () => {
    const current = readDocs();
    expect(renderDocs(current) === current, "npm run rules:docs で作り直す").toBe(true);
  });

  it("見出しのある定義は、全部1回ずつ仕様書に載る", () => {
    const titled = Object.entries<any>(languageSchema.definitions)
      .filter(([, node]) => node.title && !node["x-group"])
      .map(([name]) => name);
    // 命令の並びと命令は、「命令」の章に別の形で載る
    const listed = [...Object.values(SECTIONS).flat(), "effect", "step"];
    expect(listed.sort()).toEqual(titled.sort());
  });

  it("仕様書の中のリンクは、全部行き先がある", () => {
    const text = readDocs();
    const anchors = new Set([...text.matchAll(/<a id="([^"]+)">/g)].map((m) => m[1]));
    for (const [, heading] of text.matchAll(/^#{1,6} (.+)$/gm)) {
      anchors.add(heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-"));
    }
    const broken = [...text.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]).filter((id) => !anchors.has(id));
    expect(broken).toEqual([]);
  });

  it("効果の中のリクエストは、キーカードにできるカードだけを選ぶなら、装備のほかのアクションでも書ける", () => {
    const before = "sameSuitAsTarget: true\n            - requestAction:\n                action: action.mountSoldier";
    const up = (card: string) => problemsAfter("examples/repair.yaml", before, `${card}\n            - requestAction:\n                action: action.up`);
    expect(up('suit: heart\n                  rank: "A..10"')).toEqual([]);
    expect(up('card:\n                    suit: heart\n                    rank: "2..9"')).toEqual([]);
    expect(up("suit: heart").join("\n")).toContain("キーカードにできないカード（♡J など）も選べる");
  });

  it("どちらか片方しか行われない所では、同じ id で選べる", () => {
    const before = "      - ifSelection:\n          selection: summonMode\n";
    const pick = (equals: string) =>
      `${before}          equals: ${equals}\n          then:\n            - selectCards:\n                id: picked\n`;
    const problems = (...answers: string[]) =>
      problemsAfter("examples/quick-summon.yaml", before, answers.map(pick).join("") + before);
    expect(problems("ace", "bulwark")).toEqual([]);
    expect(problems("ace", "bulwark", "ace").join("\n")).toContain("前の命令でもう選んでいる");
  });

  it("使える回数が決まっているアクションは、直接のリクエストだけを数えると書いてあるときだけ、効果の中でリクエストできる（#671。ほかの回数の制限は免除しない）", () => {
    expect(problemsAfter("examples/attack.yaml", "        counts: direct\n", "")).toEqual([expect.stringMatching(/^examples\/pursuit\.yaml:.*「action\.attack」は、効果の中でリクエストできない/)]);
  });

  describe("わざと間違えると、場所と理由が出る", () => {
    const cases: [string, string, string, string, string][] = [
      ["項目の名前", "examples/rare-draw.yaml", "activationCondition:", "activationCondtion:", "「activationCondition」の間違い？"],
      ["命令の名前", "examples/up.yaml", "- createFog:", "- createFgo:", "「createFog」の間違い？"],
      ["then の中の命令の名前", "examples/counter.yaml", "- cancelRequest:", "- cancelReqest:", "「cancelRequest」の間違い？"],
      ["命令の引数の名前", "examples/recruit.yaml", "maxCards: 4", "maxCard: 4", "「maxCards」の間違い？"],
      ["書き忘れた引数", "examples/throwing.yaml", "amount: keyCards.spade.rankValue", "", "「amount」がない"],
      ["プレイヤーを指す言葉", "examples/throwing.yaml", "target: targetPlayer", "target: oponent", "「opponent」の間違い？"],
      ["引用符のない数字", "examples/rsf.yaml", 'rank: "10"', "rank: 10", '引用符を付けて "10" と書く'],
      ["スートの名前", "examples/counter.yaml", "suit: club", "suit: clubs", "「club」の間違い？"],
      ["数の言葉", "examples/sword-rain.yaml", "maxSize: keyCards.totalRankValue", "maxSize: keyCards.heart.rankValue", "書けない"],
      ["数の言葉での足し算", "examples/up.yaml", "amount: key.rankValue", "amount: key.rankValue + 1", "書けない"],
      ["条件の式の言葉", "examples/counter.yaml", "key.rankValue >=", "key.rank >=", "「key.rank」という言葉はない"],
      ["条件の式の形", "examples/counter.yaml", "targetRequest.keyCards.count == 2", "targetRequest.keyCards.count", "比べる式になっていない"],
      ["使える回数の期間", "examples/attack.yaml", "scope: turn", "scope: match", "書けるのは turn"],
      ["ないコンポーネント", "examples/up.yaml", "component: fog.up", "component: fog.upp", "「fog.up」の間違い？"],
      ["ないアクション", "examples/block.yaml", "actionId: action.attack", "actionId: action.atack", "「action.attack」の間違い？"],
      ["前に選んでいないもの", "examples/handeth.yaml", "cards: selection.discardCard", "cards: selection.card", "「card」を選ぶ命令が、前にない"],
      ["ない選択肢", "examples/quick-summon.yaml", "equals: ace", "equals: hero", "「hero」という選択肢はない"],
      ["前にない結果", "examples/trap-counter.yaml", "id: trapMatch", "id: match", "「match」を resultId に書いた命令が、前にない"],
      ["対象がないのに使う", "examples/sword-rain.yaml", "maxSize: keyCards.totalRankValue", "maxSize: 3\n      - moveToGraveyard:\n          target: target", "ユニットの対象（targets）がない"],
      ["コントローラーを request に書く（#722 でなくした）", "examples/block.yaml", "      timing: main\n", "      timing: main\n      controller: nonTurnPlayer\n", "controller"],
      ["だれのターンか", "examples/block.yaml", "relation: nonTurnPlayer", "relation: opponent", "「opponent」は書けない"],
      ["誘発の条件の書き忘れ", "examples/revolution.yaml", "event: actionResolved", "event: actionResolve", "「actionResolve」は書けない"],
      ["forEach の項目", "examples/revolution.yaml", "attackerPlayerKey: self", "attackerPlayer: self", "「attackerPlayer」という項目はない"],
      ["forEach の self", "examples/revolution.yaml", "attackerPlayerKey: self", "attackerPlayerKey: selff", "「self」の間違い？"],
      ["forEach の戦闘の種類", "examples/revolution.yaml", "combatType: unblocked", "combatType: unblock", "「unblocked」の間違い？"],
      ["forEach の一覧の場所", "examples/revolution.yaml", "damageJudge.combats", "damageJudge.combat", "「payload.result.damageJudge.combats」の間違い？"],
      ["タイミング", "examples/next-generation.yaml", "timing: quick", "timing: always", "「always」は書けない"],
      ["切札の対象の表裏", "examples/trump-operations.yaml", "          bindings:\n            target: target\n", "          bindings:\n            target: self\n", "「self」は書けない"],
      ["キーカードの枚数", "examples/rsf.yaml", "count: 5", "count: 4", "count と数が違う"],
      ["キーカードが2枚のときの key", "examples/sword-rain.yaml", "maxSize: keyCards.totalRankValue", "maxSize: key.rankValue", "キーカードが2枚以上のとき"],
      ["キーカードの条件の書き忘れ", "examples/rare-summon.yaml", "      condition:\n        card:\n          zone: rare\n", "", "「condition」「conditions」のどれかを書く"],
      ["起動条件の比べ方の書き忘れ", "examples/rare-draw.yaml", "atMost: 9", "", "「atMost」「atLeast」「equals」「notEquals」のどれかを書く"],
      ["対象を2つ", "examples/up.yaml", "    targets:\n", "    targets:\n      - id: player\n        type: player\n", "対象は1つだけ書ける"],
      ["誘発するアクションの対象", "examples/revolution.yaml", "    triggerCondition:", "    targets:\n      - id: player\n        type: player\n    triggerCondition:", "誘発するアクションに「targets」は書けない"],
      ["同じ id で2回選ぶ", "examples/end.yaml", "      - cleanupFogs: {}", "      - selectCards:\n          id: discardCards\n      - cleanupFogs: {}", "前の命令でもう選んでいる"],
      ["記録のない原因の命令", "examples/fortress.yaml", "actionId: action.damageJudge", "command: moveToGraveyard", "書けるのは judgeDamage"],
      ["動かない種類", "examples/sword-rain.yaml", "componentType: soldier", "componentType: trump", "「trump」は書けない"],
      ["墓地に移す前に、移した数を使う", "examples/instant-kill.yaml", "      - moveSelectedUnitsToGraveyard:\n          units: selection.soldiers\n", "", "moveSelectedUnitsToGraveyard が、前にない"],
      ["捨てた枚数を、ほかの出来事で使う", "examples/civil-war.yaml", "event: handDiscarded", "event: actionRequested", "event: handDiscarded でだけ使える"],
      ["自分の切札を選ばないリセット", "examples/reset.yaml", '                  rank: "8"\n', "", "「rank」がない"],
      ["できない向きの変形", "examples/surprise.yaml", "destination: soldier", "destination: bulwark", "「bulwark」は書けない"],
      ["逆の範囲", "examples/counter.yaml", 'rank: "A..10"', 'rank: "10..A"', "小さいほうを先に書く"],
      ["0で割る", "examples/counter.yaml", "targetRequest.keyCards.count == 2", "targetRequest.keyCards.count % 0 == 0", "0 は書けない"],
      ["小数の枚数", "examples/draw.yaml", "amount: 2", "amount: 1.5", "書けない"],
      ["重なった id", "examples/up.yaml", "id: action.up", "id: action.down", "「action.down」は examples/down.yaml にもある"],
      ["表切札の能力の文の書き忘れ", "examples/fortress.yaml", "      ability: 対戦相手がキーカードに", "      summary: 対戦相手がキーカードに", "text.ability に公式の能力の文を書く"],
      ["キーユニットがあるのに、コスト C がない", "examples/allure.yaml", "cost: C\n", "cost: L\n", "keyUnit があるのに、cost に C がない"],
      ["コスト C があるのに、キーユニットがない", "examples/up.yaml", "cost: D", "cost: C", "cost に C があるのに、keyUnit がない"],
      ["キーユニットの種類の書き忘れ", "examples/allure.yaml", "    keyUnit:\n      characterType: soldier\n", "    keyUnit:\n", "「characterType」「component」のどれかを書く"],
      ["キーユニットのラベル", "examples/slash.yaml", "      label: スラッシュ\n\n    targets", "      label: スラッシュッ\n\n    targets", "「スラッシュ」の間違い？"],
      ["キーユニットのないアクションの keyUnit.size", "examples/down.yaml", "target.size - key.rankValue", "keyUnit.size - key.rankValue", "「keyUnit.size」があるのに、keyUnit がない"],
      ["誘発するアクションのキーユニット", "examples/revolution.yaml", "    triggerCondition:", "    keyUnit:\n      characterType: soldier\n    triggerCondition:", "誘発するアクションに「keyUnit」は書けない"],
      ["効果の中でリクエストできないアクション", "examples/repair.yaml", "- requestAction:\n                action: action.mountSoldier", "- requestAction:\n                action: action.search", "効果の中でリクエストできない"],
      ["対象もキーカードもないアクションに、対象を書く", "examples/pursuit.yaml", "action: action.attack", "action: action.attack\n          target: target", "「action.attack」に対象はないので、「target」は書けない"],
      ["対象もキーカードもないアクションに、キーカードを書く", "examples/repair.yaml", "- requestAction:\n                action: action.mountSoldier", "- requestAction:\n                action: action.attack", "「action.attack」にキーカードはないので、「key」は書けない"],
      ["対象とキーカードがいるアクションに、どちらも書かない", "examples/pursuit.yaml", "action: action.attack", "action: action.mountSoldier", "「key」がない。「action.mountSoldier」にはキーカードが要る"],
      ["対象のないアクションの対象にできるかを調べる", "examples/repair.yaml", "- checkActionTarget:\n          action: action.mountSoldier", "- checkActionTarget:\n          action: action.attack", "「action.attack」に対象はないので"],
      ["ライフのほかから、一番上の何枚かを見る", "examples/reinforcement.yaml", "zone: life\n          top: 2", "zone: grave\n          top: 2", "top は、zone: life のときだけ書ける"],
      ["選んだカードと、ライフの一番上の両方を書く", "examples/reinforcement.yaml", "fromPosition: top", "fromPosition: top\n          card: selection.reinforcement", "fromPosition は、from: life で"],
      ["効果の中でリクエストするのが、対象のないアクション", "examples/repair.yaml", "- requestAction:\n                action: action.mountSoldier", "- requestAction:\n                action: action.summonSoldier", "「action.summonSoldier」は、効果の中でリクエストできない"],
      ["効果の中でリクエストするのが、リクエストを対象に取るアクション", "examples/repair.yaml", "- requestAction:\n                action: action.mountSoldier", "- requestAction:\n                action: action.counter", "「action.counter」は、効果の中でリクエストできない"],
      ["対象にできるかを調べるのが、対象のないアクション", "examples/repair.yaml", "- checkActionTarget:\n          action: action.mountSoldier", "- checkActionTarget:\n          action: action.summonSoldier", "「action.summonSoldier」は、効果の中でリクエストできない"],
      ["場のユニットを、切札を対象に取るアクションの対象にする", "examples/repair.yaml", "- checkActionTarget:\n          action: action.mountSoldier", "- checkActionTarget:\n          action: action.close", "両方に当てはまるユニットがない"],
      ["相手のユニットを、自分のユニットを対象に取るアクションの対象にする", "examples/repair.yaml", "          relation: self\n          characterType", "          relation: opponent\n          characterType", "両方に当てはまるユニットがない"],
      ["キーカードを、手札から選ぶ", "examples/repair.yaml", "                zone: grave\n", "                zone: hand\n", "自分の墓地から選んだカードだけ"],
      ["キーカードを選ぶ場所の書き忘れ（手札になる）", "examples/repair.yaml", "                zone: grave\n", "", "自分の墓地から選んだカードだけ"],
      ["キーカードを、墓地か手札から選ぶ", "examples/repair.yaml", "                zone: grave\n", "                zone: [grave, hand]\n", "自分の墓地から選んだカードだけ"],
      ["キーカードを、相手の墓地から選ぶ", "examples/repair.yaml", "                zone: grave\n", "                zone: grave\n                player: opponent\n                decisionPlayer: self\n", "自分の墓地から選んだカードだけ"],
      ["キーカードを、カードを選ぶ命令で選んでいない", "examples/repair.yaml", "            - selectCards:\n                id: card\n                zone: grave\n                condition:\n                  sameSuitAsTarget: true\n", "            - selectUnits:\n                id: card\n                relation: self\n", "自分の墓地から選んだカードだけ"],
      ["キーカードを、2枚選ぶ", "examples/repair.yaml", "                zone: grave\n", "                zone: grave\n                count: 2\n", "キーカードは1枚だけ"],
      ["スートが等しいことがいるのに、選ぶカードの条件にない", "examples/repair.yaml", "                condition:\n                  sameSuitAsTarget: true\n", "", "「sameSuitAsTarget: true」がいる"],
      ["キーカードにできないカードも選べる", "examples/repair.yaml", "- requestAction:\n                action: action.mountSoldier", "- requestAction:\n                action: action.up", "キーカードにできないカード（♠A など）も選べる"],
      ["対象にできるかを調べるアクションの名前", "examples/repair.yaml", "- checkActionTarget:\n          action: action.mountSoldier", "- checkActionTarget:\n          action: action.mountSoldeir", "「action.mountSoldier」の間違い？"],
      ["対象のユニットがないのに、同じスート", "examples/resurrection.yaml", "            card:\n              suit: spade", "            sameSuitAsTarget: true", "ユニットの対象（targets）がない"],
      ["選ぶ数の、少ないほうが多い", "examples/drain.yaml", "          min: 1\n", "          min: 2\n", "max は、min 以上の数を書く"],
      ["ライフのどこに置くか", "examples/salvation.yaml", "position: top", "position: up", "「up」は書けない"],
      ["対象にできないアクションの名前", "examples/knight.yaml", "actionId: action.mountSoldier", "actionId: action.mountSoldeir", "「action.mountSoldier」の間違い？"],
      ["カードごとの条件のスート", "examples/knight.yaml", "          - suit: club", "          - suit: clubs", "「clubs」は書けない"],
      ["移ったユニットの種類", "examples/knight.yaml", "        component: character.knight\n        fromZone", "        component: character.knigth\n        fromZone", "「character.knight」の間違い？"],
      ["解決するときに調べる切札", "examples/knight.yaml", "を参照。\n\n    effect:\n      - checkActiveComponent:\n          relation: self\n          component: trump.cJ", "を参照。\n\n    effect:\n      - checkActiveComponent:\n          relation: self\n          component: trump.cj", "「trump.cj」がない"],
      ["調べた結果の名前", "examples/knight.yaml", "を参照。\n\n    effect:\n      - checkActiveComponent:\n          relation: self\n          component: trump.cJ\n          resultId: isTrumpFaceUp", "を参照。\n\n    effect:\n      - checkActiveComponent:\n          relation: self\n          component: trump.cJ\n          resultId: isFaceUp", "isTrumpFaceUp"],
      ["リクエストのキーカードの枚数の書き忘れ", "examples/reckoning.yaml", "          keyCards:\n            min: 1\n", "          keyCards: {}\n", "「count」「min」のどれかを書く"],
      ["リクエストの対象がないのに、そのキーカードの合計", "examples/sword-rain.yaml", "maxSize: keyCards.totalRankValue", "maxSize: 3\n      - dealDamage:\n          target: self\n          amount: targetRequest.keyCards.totalRankValue", "リクエストの対象（targets）がない"],
      ["選んでいないリクエストを、無効にする", "examples/strategist.yaml", "target: selection.cancelled", "target: selection.canceled", "を選ぶ命令が、前にない"],
      ["選ぶリクエストの条件の言葉", "examples/strategist.yaml", "targetRequest.keyCards.first.rankValue <= key.rankValue", "targetRequest.key.rankValue <= key.rankValue", "という言葉はない"],
      ["捨てるカードの言葉", "examples/last-ditch.yaml", "cards: all", "cards: every", "書けない"],
      ["裏にする切札の数字の書き忘れ", "examples/retreat.yaml", '            suit: heart\n            rank: "4"\n          face: down', "            suit: heart\n          face: down", "「rank」がない"],
      ["1つの項目に命令を2つ", "examples/up.yaml", "      - createFog:", "      - cleanupFogs: {}\n        createFog:", "1 つだけ書く"],
    ];
    it.each(cases)("%s", (_label, file, before, after, expected) => {
      const problems = problemsAfter(file, before, after);
      expect(problems.join("\n")).toContain(expected);
      expect(problems[0].startsWith(`${file}:`)).toBe(true);
    });
  });
});
