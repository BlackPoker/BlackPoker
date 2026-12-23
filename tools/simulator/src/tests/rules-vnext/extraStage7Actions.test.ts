/**
 * 切札の J とキーカードの2枚でできる兵士 リアニメーター・破砕士・策士・騎士と、そのアクション（#746）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の♠J・♡J・♢J・♣J の acts・chars・trumps と、act.yaml の mountSoldier・armedsoldier・nextGeneration。
 * 2枚以上のユニットの動きは source/common/common-component.rst、墓地の一番上は source/common/common-etc.rst。
 * 作者の答えは docs/work7a_extra_frame_rule_questions.md の Q-007（召喚の1）・Q-014（再生）。♢J は、カウンター策士召喚の文（#673）を待つので、まだ選べる切札ではない（Q-005）。
 */
import { describe, expect, it } from "vitest";
import { loadOfficialDefinitions } from "../../cli/support/officialYamlParity";
import { AbilityEvaluator } from "../../engine/rules/AbilityEvaluator";
import { resolveComponentForUnit } from "../../engine/rules/characterUtils";
import { GameSession } from "../../engine/session/GameSession";
import { act, arm, Board, canPlay, code, codes, extraRules, fieldOf, findPattern, fog, name, pass, passAll, play, putUnit, refresh, resolved, setGrave, setHand, settle, Side, submit, takeCard, toFoesTurn, unitOf, waiting } from "./extraGame";
import { choices, choose, expectSameCards, graveTop, pairBoard, pairSaveAndLoad, PAIRS, passToChoice, stage, strategistRules, trumpsOf } from "./extraPairs";

const definition = (id: string): any => strategistRules.actions.find((a) => a.id === `action.${id}`);
const component = (id: string): any => strategistRules.components.find((c) => c.id === id);
const sizeOf = (session: GameSession, unit: any): number => new AbilityEvaluator().calculateUnitSize(unit, session.state, strategistRules.components);
const pairOf = (player: any): any => player.field.find((u: any) => u.cards.length === 2 && u.componentId !== "character.armedSoldier");
const kindAt = (player: any, card: string) => unitOf(player, card)?.kind;
const isSame = (text: string) => text.replace(/\s+/g, "");
/** 途中の選択（どれでもよいもの）を先頭で進めて、行動の番まで進める */
const finish = (session: GameSession) => { passToChoice(session); settle(session); };
/** 召喚をリクエストする。キーカードは手札にある */
const summon = (b: Board, pair: (typeof PAIRS)[number], action: string = pair.summon) => play(b.session, b.me, `action.${action}`, [pair.key]);
const triggered = (session: GameSession, id: string) => resolved(session, `action.${id}`).length;

describe("公式の文を、そのまま持つ", () => {
  const { actFrame } = loadOfficialDefinitions();
  const itemsOf = (list: string, items: string): any[] => actFrame[list].flatMap((g: any) => g[items]);
  const IDS: string[] = [...PAIRS.flatMap((p) => [p.summon, p.quick, p.revive]), "reincarnationSummon", "pulverize", "strategistPredict", "knightSweep"];

  it.each(IDS)("アクション %s", (id) => {
    const official = itemsOf("actList", "acts").find((a) => a.actId === id);
    const mine = definition(id);
    expect([mine.name, mine.ruby, isSame(mine.text.effect)]).toEqual([official.actName, official.ruby, isSame(official.actEffect)]);
  });

  it.each(PAIRS.map((p) => [p.title, p] as const))("兵士 %s：サイズ11、攻撃と防御、装備できない、2つのスート。切札は、能力がない", (title, { id, trump }) => {
    const official = itemsOf("charList", "chars").find((c) => c.charId === id);
    const mine = component(`character.${id}`);
    expect([mine.name, mine.ruby, mine.properties.size, mine.properties.characterType, isSame(mine.text.ability)]).toEqual([title, official.ruby, official.charSize, "soldier", isSame(official.charAbility)]);
    expect([mine.properties.labels, official.charLabel]).toEqual([["attack", "defense"], "攻撃, 防御"]);
    const mineTrump = component(`trump.${trump[0].toLowerCase()}J`);
    expect([mineTrump.name, mineTrump.abilities ?? [], mineTrump.text.ability]).toEqual([title, [], "なし"]);
  });
});

describe("2枚組の兵士", () => {
  const resolve = (cards: string) => {
    const { me } = pairBoard({});
    return resolveComponentForUnit({ cards: cards.split("+").map((c) => takeCard(me, c)), face: "up", zone: "field", componentType: "character", components: strategistRules.components }).id;
  };

  it.each(PAIRS.map((p) => [p.trump, p] as const))("%s と、決まったスートの2〜10の2枚だけが、その兵士になる。どちらが先でもよい", (trump, { id, key, suits, wrongKeys }) => {
    for (const rank of ["2", "10"]) expect(resolve(`${trump}+${suits[1]}${rank}`)).toBe(`character.${id}`);
    expect(resolve(`${key}+${trump}`)).toBe(`character.${id}`);
    // 同じスートの2枚は、いつもの装備兵（♠J に♠を装備した英雄）。ほかの組は、どれでもない
    expect(resolve(`${trump}+${suits[0]}5`)).toBe("character.armedSoldier");
    for (const wrong of wrongKeys.filter((k) => k[0] !== suits[0])) expect(() => resolve(`${trump}+${wrong}`)).toThrow(/一致するコンポーネント定義が存在しません/);
    expect(() => resolve(`${trump}+${key}+${suits[1]}9`)).toThrow(/一致するコンポーネント定義が存在しません/);
  });

  it("装備兵は「同じスートを2枚以上」。3枚でもよい。スートの違う2枚は、装備兵にならない", () => {
    expect([resolve("S5+S9"), resolve("SK+S9+S2")]).toEqual(["character.armedSoldier", "character.armedSoldier"]);
    expect(() => resolve("S5+H9")).toThrow(/一致するコンポーネント定義が存在しません/);
  });

  it("サイズは、キーカードの数字によらず11。アップ・ダウンは足し引きする", () => {
    const { session, me, foe } = pairBoard({ field: ["SJ+H2", "S9"] }, { field: ["HJ+D10"] });
    expect([sizeOf(session, me.field[0]), sizeOf(session, foe.field[0]), sizeOf(session, me.field[1])]).toEqual([11, 11, 9]);
    fog(me, me.field[0], 3, "H3");
    fog(foe, me.field[0], -5, "C5");
    expect(sizeOf(session, me.field[0])).toBe(9);
    // 画面と AI に渡すサイズも同じ
    const seen = refresh(session).observation.players.flatMap((p) => p.field).map((u) => [u.kind, u.currentSize]);
    expect(seen).toEqual(expect.arrayContaining([["リアニメーター", 9], ["破砕士", 11], ["一般兵", 9]]));
  });

  it("2つのスートの兵士として扱う：♠でも♡でも、表切札のラベルをもらう。ほかのスートの分はもらわない", () => {
    const b = pairBoard({ trumps: ["S2", "H3", "D3", "C4"], field: ["SJ+H5", "HJ+D5", "DJ+C5", "CJ+S5"] });
    const labels = refresh(b.session).observation.players.find((p) => p.playerId === b.myKey)!.field.map((u) => u.grantedLabels ?? []);
    expect(labels).toEqual([["スラッシュ", "誘惑"], ["誘惑", "交渉"], ["交渉", "スイッチ"], ["スラッシュ", "スイッチ"]]);
    expect(findPattern(waiting(b.session), { action: "action.slash", unit: b.me.field[3].unitId })).toBeGreaterThanOrEqual(0);
    expect(findPattern(waiting(b.session), { action: "action.slash", unit: b.me.field[1].unitId })).toBe(-1);
  });

  it.each(PAIRS.map((p) => [p.title, p] as const))("%sは、装備アクションの対象にできない。どちらのスートのキーカードでも、選べない", (_, { trump, key, suits: [a, b] }) => {
    const { session, me } = pairBoard({ field: [`${trump}+${key}`, `${a}4`, `${b}4`, "-S3"], hand: [`${a}9`, `${b}9`] });
    const { catalog, patterns } = waiting(session);
    const targets = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.mountSoldier").map((p) => catalog.targetSelections[p.targetSelectionRef!].targetUnitId);
    expect(new Set(targets)).toEqual(new Set([unitOf(me, `${a}4`).unitId, unitOf(me, `${b}4`).unitId]));
  });

  it("装備の対象を、対象変更で2枚組の兵士に変えることもできない", () => {
    const b = pairBoard({ field: ["S4", "S6", "SJ+H5", "-D3"], hand: ["S9"] }, { hand: ["C9", "C10"] });
    play(b.session, b.me, "action.mountSoldier", ["S9"], unitOf(b.me, "S4").unitId);
    pass(b.session);
    const changing = waiting(b.session).patterns.findIndex((p) => p.kind === "ACTION" && waiting(b.session).catalog.actions[p.actionSelectionRef!].actionId === "action.changeTarget");
    expect(changing).toBeGreaterThanOrEqual(0);
    submit(b.session, changing);
    passToChoice(b.session);
    const { catalog } = waiting(b.session);
    expect(catalog.targetSelections.map((t) => t.targetUnitId)).toEqual([unitOf(b.me, "S4").unitId, unitOf(b.me, "S6").unitId]);
  });

  it.each(PAIRS.map((p) => [p.title, p] as const))("%sは、修繕の対象には選べるが、装備の対象にできないので、何も起きない（Q-006）", (_, { trump, key, suits: [a, b] }) => {
    const { session, me } = pairBoard({ trumps: ["D8"], field: [`${trump}+${key}`] });
    setGrave(me, `${a}9`, `${b}9`);
    refresh(session);
    act(session, { action: "action.repair", target: me.field[0].unitId });
    expect([waiting(session).source.type, fieldOf(me), stage(session)]).toEqual(["ACTION_REQUEST", [`${trump}+${key}`], []]);
  });

  it("ふつうの兵士として、アタックもブロックもできる。ダメージ判定では、11で比べる", () => {
    const fight = (mine: string, theirs: string) => {
      const b = pairBoard({ field: [mine] }, { field: [theirs] });
      act(b.session, { action: "action.attack" });
      for (let i = 0; i < 40 && b.session.state.stage.requests.length + (waiting(b.session).source.type === "ACTION_REQUEST" ? 0 : 1) > 0; i++) {
        const request = waiting(b.session);
        if (request.source.type === "ACTION_REQUEST") { pass(b.session); continue; }
        const counts = request.patterns.map((p) => { const e = request.catalog.effectSelections[p.effectSelectionRef!]; return e?.assignments?.flatMap((a) => a.selectedUnitIds).length ?? e?.selectedValues?.length ?? 0; });
        submit(b.session, counts.indexOf(Math.max(...counts)));
      }
      return [fieldOf(b.me), fieldOf(b.foe)];
    };
    expect(fight("SJ+H2", "CJ")).toEqual([[], []]); // 11 対 11
    expect(fight("SJ+H2", "S10")).toEqual([["SJ+H2"], []]);
    expect(fight("CQ", "HJ+D10")).toEqual([["CQ"], []]); // 21 なら、アタッカーが負ける
  });
});

describe.each(PAIRS.map((p) => [p.title, p] as const))("%s召喚とクイック%s召喚に共通すること", (title, pair) => {
  const mine = (more: Side = {}): Side => ({ trumps: [pair.trump], hand: [pair.key], field: ["-C2"], ...more });
  const suitOf = { S: "spade", H: "heart", D: "diamond", C: "club" } as const;

  it("メインは BL、クイックは D。どちらも召喚・直接・通常で、キーは決まったスートの2〜10", () => {
    const [main, quick] = [pair.summon, pair.quick].map(definition);
    for (const a of [main, quick]) {
      expect([a.type, a.request.trigger, a.request.speed]).toEqual(["summon", "direct", "normal"]);
      expect(a.key).toMatchObject({ condition: { card: { suit: suitOf[pair.suits[1]], rank: "2..10" } } });
    }
    expect([main.request.timing, main.cost, quick.request.timing, quick.cost]).toEqual(["main", "BL", "quick", "D"]);
    // 「効果の内容は「…」を参照。」
    expect(quick.effect).toEqual(main.effect);
  });

  it("キーカードは、決まったスートの2〜10だけ", () => {
    const b = pairBoard(mine({ hand: [pair.key, `${pair.suits[1]}10`, ...pair.wrongKeys] }));
    const { catalog, patterns } = waiting(b.session);
    const keys = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === `action.${pair.summon}`).map((p) => catalog.cardSelections[p.keyCardSelectionRef!].cardIds[0]);
    expect(new Set(keys)).toEqual(new Set([pair.key, `${pair.suits[1]}10`].map((k) => b.me.hand.find((c: any) => code(c) === k).id)));
  });

  it.each([pair.summon, pair.quick])("起動条件：自分の表切札にあるときだけ（%s）", (action) => {
    const can = (my: string[], foes: string[] = []) => canPlay(pairBoard(mine({ trumps: my, hand: [pair.key, "H9"] }), { trumps: foes }).session, `action.${action}`);
    expect([can([pair.trump]), can([`-${pair.trump}`]), can([], [pair.trump])]).toEqual([true, false, false]);
  });

  it.each([pair.summon, pair.quick])("キーカードと切札の J をあわせて、1体の兵士としてチャージ状態で場に出す（%s）", (action) => {
    const b = pairBoard(mine({ hand: [pair.key, "H9"] }));
    setGrave(b.me);
    refresh(b.session);
    const before = structuredClone(b.session.state);
    summon(b, pair, action);
    expect(stage(b.session)).toEqual([action]);
    finish(b.session);
    const unit = pairOf(b.me);
    expect([name(unit), unit.kind, unit.componentId, unit.state, unit.face]).toEqual([`${pair.trump}+${pair.key}`, title, `character.${pair.id}`, "charge", "up"]);
    expect([trumpsOf(b.me), sizeOf(b.session, unit), codes(b.me.grave).includes(pair.key)]).toEqual([[], 11, false]);
    expectSameCards(b.session, before);
  });

  it("場に出たターンには、アタックできない。コスト C は払える", () => {
    const b = pairBoard(mine({ hand: [pair.key], field: ["-C2", "-D2"] }));
    summon(b, pair);
    finish(b.session);
    expect(waiting(b.session).playerId).toBe(b.myKey);
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    const units = waiting(b.session).source.type === "EFFECT_RESOLUTION" ? choices(b.session).join(" ") : "";
    expect(units).not.toContain(pair.key);
  });

  it.each([
    ["裏になった", (b: Board) => (b.me.trumps[0].face = "down")],
    ["壊れた", (b: Board) => b.me.grave.push(...b.me.trumps.pop().cards)],
  ] as const)("リクエストした後に、切札が%sら、何も起きない。キーカードは墓地へ。コストは戻らない", (_, change) => {
    const b = pairBoard(mine({ field: ["-C2", "S4"] }), { field: ["C7", "-C8"] });
    setGrave(b.me, "S3");
    refresh(b.session);
    const before = structuredClone(b.session.state);
    summon(b, pair);
    const life = b.me.life.length;
    change(b);
    refresh(b.session);
    passToChoice(b.session);
    expect([waiting(b.session).source.type, fieldOf(b.me), fieldOf(b.foe)]).toEqual(["ACTION_REQUEST", ["C2", "S4"], ["C7", "C8"]]);
    expect([graveTop(b.me), codes(b.me.grave).includes("S3"), b.me.life.length, unitOf(b.me, "C2").state]).toEqual([pair.key, true, life, "drive"]);
    expectSameCards(b.session, before);
  });

  it("裏になってから、また表になっていれば、召喚できる（見るのは、解決するとき）", () => {
    const b = pairBoard(mine());
    summon(b, pair);
    b.me.trumps[0].face = "down";
    refresh(b.session);
    b.me.trumps[0].face = "up";
    refresh(b.session);
    finish(b.session);
    expect(pairOf(b.me)?.kind).toBe(title);
  });

  it("相手の喪失は、召喚を止めない。チャージ状態で場に出る（Q-014：止めるのは、チャージアクションの効果だけ）", () => {
    const b = pairBoard(mine(), { trumps: ["D5"] });
    summon(b, pair);
    finish(b.session);
    expect(pairOf(b.me)).toMatchObject({ kind: title, state: "charge" });
  });

  it("ほかの J が裏切札で先に置いてあっても、合わせるのは、名前の書いてある表切札だけ", () => {
    const other = pair.trump === "SJ" ? "CJ" : "SJ";
    const b = pairBoard(mine({ trumps: [`-${other}`, pair.trump] }));
    summon(b, pair);
    finish(b.session);
    expect([name(pairOf(b.me)), trumpsOf(b.me)]).toEqual([`${pair.trump}+${pair.key}`, [`-${other}`]]);
  });

  it("ほかの切札は、そのまま残る。相手が同じ J を表にしていても、使うのは自分の分だけ", () => {
    const b = pairBoard(mine({ trumps: ["-C9", pair.trump] }), { trumps: [pair.trump] });
    summon(b, pair);
    finish(b.session);
    expect([trumpsOf(b.me), trumpsOf(b.foe), pairOf(b.me).cards.every((c: any) => c.id.startsWith(b.myKey))]).toEqual([["-C9"], [pair.trump], true]);
  });
});

describe("リアニメーター召喚：1. 墓地にあるカードを1枚選び、兵士として表向きかつチャージ状態で場に出す", () => {
  const start = (grave: string[], theirs: Side = {}) => {
    const b = pairBoard({ trumps: ["SJ"], hand: ["H5", "D9"], field: ["-C2"] }, theirs);
    setGrave(b.me, ...grave);
    refresh(b.session);
    // コスト L で墓地に落ちる札が混ざらないように、クイック（D）で確かめる
    play(b.session, b.me, "action.quickSummonReanimator", ["H5"]);
    return b;
  };

  it("選ぶのは、自分の墓地のカード。どのカードでもよい。相手の墓地と、解決しているキーカードは選べない（Q-007）", () => {
    const b = start(["S9", "HK"], {});
    setGrave(b.foe, "C7");
    refresh(b.session);
    passToChoice(b.session);
    expect([waiting(b.session).playerId, choices(b.session).sort()]).toEqual([b.myKey, ["D9", "HK", "S9"]]);
  });

  it.each([["S9", "一般兵"], ["HK", "英雄"], ["CA", "エース"], ["JJoker", "魔術士"], ["DJ", "英雄"]])("%s は、%sとして場に出てから、リアニメーターが場に出る", (card, kind) => {
    const b = start([card, "C4"]);
    const before = structuredClone(b.session.state);
    passToChoice(b.session);
    choose(b.session, card);
    settle(b.session);
    expect([fieldOf(b.me), kindAt(b.me, card), unitOf(b.me, card).state]).toEqual([["C2", card, "SJ+H5"], kind, "charge"]);
    expectSameCards(b.session, before);
  });

  it("一番上の札を出したら、残りから一番上を選んでから、リアニメーターが場に出る", () => {
    const b = pairBoard({ trumps: ["SJ"], hand: ["H5"], field: ["-C2"] });
    setGrave(b.me, "S9", "HK", "D4");
    refresh(b.session);
    summon(b, PAIRS[0]);
    setGrave(b.me, "S9", "HK", "D4");
    refresh(b.session);
    passToChoice(b.session);
    choose(b.session, "S9");
    expect([waiting(b.session).source.type, waiting(b.session).playerId, pairOf(b.me)]).toEqual(["ZONE_TOP_SELECTION", b.myKey, undefined]);
    settle(b.session);
    expect(fieldOf(b.me)).toEqual(["C2", "S9", "SJ+H5"]);
  });

  it("墓地が空でも、2の召喚は行う（Q-007）", () => {
    const b = pairBoard({ trumps: ["SJ"], hand: ["H5"], field: ["-C2"] });
    summon(b, PAIRS[0]);
    setGrave(b.me);
    refresh(b.session);
    passToChoice(b.session);
    expect([waiting(b.session).source.type, fieldOf(b.me)]).toEqual(["ACTION_REQUEST", ["C2", "SJ+H5"]]);
  });

  it("選んでいる途中で保存して戻しても、続けられる", () => {
    const b = start(["S9", "HK"]);
    passToChoice(b.session);
    const other = pairSaveAndLoad(b.session);
    choose(b.session, "S9");
    choose(other, "HK");
    for (const s of [b.session, other]) settle(s);
    expect([fieldOf(b.me), fieldOf(other.state.players[b.myKey])]).toEqual([["C2", "S9", "SJ+H5"], ["C2", "HK", "SJ+H5"]]);
  });
});

describe("破砕士召喚：1. 防壁1体を選び墓地に移す", () => {
  const start = (mine: string[], theirs: Side = {}) => {
    const b = pairBoard({ trumps: ["HJ"], hand: ["D5"], field: mine }, theirs);
    summon(b, PAIRS[1]);
    passToChoice(b.session);
    return b;
  };

  it("リクエストした人が、どちらの場の防壁からでも選ぶ。必ず1体。兵士は選べない（Q-007）", () => {
    const b = start(["-C2", "S4", "-D7"], { field: ["-C5", "C6", "-S8"] });
    expect(waiting(b.session).playerId).toBe(b.myKey);
    expect(choices(b.session)).toEqual(["C2", "D7", `hidden-${b.foeKey}-field-0`, `hidden-${b.foeKey}-field-2`]);
    // 相手の伏せた防壁の中身は、どこにも出ない
    const text = JSON.stringify(waiting(b.session));
    for (const card of b.foe.field.filter((u: any) => u.face === "down").flatMap((u: any) => u.cards)) expect(text).not.toContain(card.id);
    expect(waiting(b.session).catalog.effectSelections.map((s) => s.summary)).toEqual(["1体を選ぶ: 防壁①", "1体を選ぶ: 防壁②", "1体を選ぶ: 相手の防壁①", "1体を選ぶ: 相手の防壁②"]);
  });

  it.each(["自分", "相手"])("%sの防壁は、持ち主の墓地へ移り、破砕士が場に出る", (whose) => {
    const b = start(["-C2", "-D7"], { field: ["-C5"] });
    const before = structuredClone(b.session.state);
    submit(b.session, whose === "自分" ? 1 : 2);
    settle(b.session);
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual(whose === "自分" ? [["C2", "HJ+D5"], ["C5"]] : [["C2", "D7", "HJ+D5"], []]);
    expect([codes(b.me.grave).includes("D7"), codes(b.foe.grave).includes("C5")]).toEqual([whose === "自分", whose === "相手"]);
    expectSameCards(b.session, before);
  });

  it("防壁が、どちらの場にもなければ、召喚だけを行う（Q-007）", () => {
    const b = pairBoard({ trumps: ["HJ"], hand: ["D5", "H9"], field: ["S4"] }, { field: ["C5"] });
    summon(b, PAIRS[1], PAIRS[1].quick);
    passToChoice(b.session);
    expect([waiting(b.session).source.type, fieldOf(b.me), fieldOf(b.foe)]).toEqual(["ACTION_REQUEST", ["S4", "HJ+D5"], ["C5"]]);
  });

  it("英雄の札の防壁が墓地へ移ると、持ち主の世代交代が誘発する", () => {
    const b = start(["-C2"], { field: ["-CK"] });
    submit(b.session, 1);
    settle(b.session);
    expect(resolved(b.session, "action.nextGeneration").map((r) => r.controller)).toEqual([b.foeKey]);
  });
});

describe("騎士召喚：1. 対戦相手は自分の場にある兵士を1枚選び墓地に移す", () => {
  const start = (theirs: Side, mine: string[] = ["-C2", "S4"]) => {
    const b = pairBoard({ trumps: ["CJ"], hand: ["S5"], field: mine }, theirs);
    summon(b, PAIRS[3]);
    passToChoice(b.session);
    return b;
  };

  it("選ぶのは対戦相手。候補は対戦相手の場の兵士だけで、必ず1体。防壁と、リクエストした人の兵士は選べない", () => {
    const b = start({ field: ["C5", "-C6", "JJoker", "CJ+S7"] });
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.foeKey, ["C5", "JJoker", "CJ+S7"]]);
    choose(b.session, "JJoker");
    settle(b.session);
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual([["C2", "S4", "CJ+S5"], ["C5", "C6", "CJ+S7"]]);
  });

  it("装備兵を選ぶと、カードが全部墓地へ移る。墓地の一番上は、対戦相手が選ぶ", () => {
    const b = pairBoard({ trumps: ["CJ"], hand: ["S5"], field: ["-C2"] }, { field: ["C5"] });
    arm(b.foe, "C5", "C9");
    refresh(b.session);
    summon(b, PAIRS[3]);
    const before = structuredClone(b.session.state);
    passToChoice(b.session);
    choose(b.session, "C5+C9");
    expect([waiting(b.session).source.type, waiting(b.session).playerId]).toEqual(["ZONE_TOP_SELECTION", b.foeKey]);
    settle(b.session);
    expect([fieldOf(b.foe), fieldOf(b.me)]).toEqual([[], ["C2", "CJ+S5"]]);
    expectSameCards(b.session, before);
  });

  it("対戦相手の場に兵士がいなければ、召喚だけを行う", () => {
    const b = start({ field: ["-C6"] });
    expect([waiting(b.session).source.type, fieldOf(b.me), fieldOf(b.foe)]).toEqual(["ACTION_REQUEST", ["C2", "S4", "CJ+S5"], ["C6"]]);
  });

  it("対戦相手の英雄が墓地へ移ると、対戦相手の世代交代が誘発する", () => {
    const b = start({ field: ["CK"] });
    choose(b.session, "CK");
    settle(b.session);
    expect(resolved(b.session, "action.nextGeneration").map((r) => r.controller)).toEqual([b.foeKey]);
  });
});

describe("策士召喚：1. 策士を場に出す。2. ライフの一番上からカードを1枚引き、手札に加える", () => {
  it("一番上の1枚を引く。相手には、引いた札が見えない", () => {
    const b = pairBoard({ trumps: ["DJ"], hand: ["C5"], field: ["-C2"] });
    summon(b, PAIRS[2]);
    const [top] = b.me.life;
    const { length } = b.me.life;
    finish(b.session);
    expect([fieldOf(b.me), codes(b.me.hand), b.me.life.length]).toEqual([["C2", "DJ+C5"], [code(top)], length - 1]);
    toFoesTurn(b);
    expect(JSON.stringify(waiting(b.session))).not.toContain(`"${top.id}"`);
  });

  it("最後の1枚を引くと、解決が終わったところで負ける", () => {
    const b = pairBoard({ trumps: ["DJ"], hand: ["C5", "H9"], field: ["-C2"] });
    b.me.grave.push(...b.me.life.splice(1));
    refresh(b.session);
    summon(b, PAIRS[2], PAIRS[2].quick);
    while (b.session.advance().type !== "FINISHED") pass(b.session);
    expect(b.session.advance()).toMatchObject({ type: "FINISHED", result: { winner: b.foeKey } });
  });
});

/** 兵士起因のアクション：キーユニットはその兵士1体、コスト C、即時、クイック、起動条件はない */
describe.each([
  ["転生召喚", "reincarnationSummon", "SJ+H5", "reanimator"],
  ["粉砕", "pulverize", "HJ+D5", "wallBreaker"],
  ["先読み", "strategistPredict", "DJ+C5", "strategist"],
  ["薙払", "knightSweep", "CJ+S5", "knight"],
] as const)("%s に共通すること", (_, id, pair, kind) => {
  it("兵士起因・直接・即時・クイック、コスト C、キーユニットはその兵士", () => {
    const { type, request, cost, keyUnit, key, activationCondition } = definition(id);
    expect([type, request, cost, keyUnit, key, activationCondition]).toEqual(["soldierOrigin", { trigger: "direct", speed: "immediate", timing: "quick" }, "C", { component: `character.${kind}` }, undefined, undefined]);
  });

  it("切札の置き場に J がなくても使える。ドライブ状態になる。もうドライブ状態なら使えない。相手の兵士は、キーユニットにできない", () => {
    const b = pairBoard({ field: [pair, "-S3", "S4"] }, { field: ["-C3", "C4"] });
    act(b.session, { action: `action.${id}` });
    settle(b.session);
    expect([unitOf(b.me, pair.split("+")[1])?.state ?? "drive", canPlay(b.session, `action.${id}`)]).toEqual(["drive", false]);
    const other = pairBoard({ field: ["-S3", "S4"] }, { field: [pair, "-C3", "C4"] });
    expect(canPlay(other.session, `action.${id}`)).toBe(false);
  });

  it("相手のターンにも、相手のリクエストに重ねても使え、ステージに積まれない", () => {
    const b = pairBoard({ field: [pair, "-S3", "S4"] }, { field: ["-C3", "C4"], hand: ["H9"] });
    toFoesTurn(b);
    play(b.session, b.foe, "action.up", ["H9"], b.foe.field[1].unitId);
    pass(b.session);
    act(b.session, { action: `action.${id}`, target: id === "reincarnationSummon" ? unitOf(b.me, "S4").unitId : undefined });
    settle(b.session);
    expect([stage(b.session), resolved(b.session, `action.${id}`).length]).toEqual([["up"], 1]);
  });

  it("切札の置き場にいる J と、英雄の J からは使えない", () => {
    const [j] = pair.split("+");
    for (const side of [{ trumps: [j] }, { field: [j] }] as Side[]) {
      const b = pairBoard({ ...side, field: [...(side.field ?? []), "-S3", "S4"] }, { field: ["-C3", "C4"] });
      expect(canPlay(b.session, `action.${id}`)).toBe(false);
    }
  });
});

describe("転生召喚：墓地のカード1枚を選び、対象のキャラクターを墓地に移せた場合、兵士として場に出す", () => {
  const start = (field: string[], grave: string[], theirs: Side = {}) => {
    const b = pairBoard({ field }, theirs);
    setGrave(b.me, ...grave);
    refresh(b.session);
    return b;
  };
  const reincarnate = (b: Board, target: string) => act(b.session, { action: "action.reincarnationSummon", target: unitOf(b.me, target).unitId });

  it("対象は、自分のキャラクター1体。防壁も、リアニメーター自身も選べる。相手のキャラクターは選べない", () => {
    const { session, me } = start(["SJ+H5", "S4", "-D3"], ["S9"], { field: ["C5"] });
    const { catalog, patterns } = waiting(session);
    const targets = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.reincarnationSummon").map((p) => name(me.field.find((u: any) => u.unitId === catalog.targetSelections[p.targetSelectionRef!].targetUnitId)));
    expect(targets).toEqual(["SJ+H5", "S4", "D3"]);
  });

  it("先に墓地のカードを選び、対象が墓地へ移り、選んだカードがチャージ状態で場に出る。選べるのは、対象が移る前の墓地のカード", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "HK", "C7"], { field: ["C5"] });
    setGrave(b.foe, "D9");
    refresh(b.session);
    const before = structuredClone(b.session.state);
    reincarnate(b, "S4");
    expect([waiting(b.session).playerId, choices(b.session).sort()]).toEqual([b.myKey, ["C7", "HK", "S9"]]);
    choose(b.session, "HK");
    settle(b.session);
    expect([fieldOf(b.me), kindAt(b.me, "HK"), unitOf(b.me, "HK").state, unitOf(b.me, "H5").state, graveTop(b.me)]).toEqual([["SJ+H5", "HK"], "英雄", "charge", "drive", "S4"]);
    expectSameCards(b.session, before);
  });

  it("対象が装備兵なら、カードが全部墓地へ移り、一番上を選んでから、選んだカードが場に出る", () => {
    const b = start(["SJ+H5", "S4"], ["C7", "D3"]);
    arm(b.me, "S4", "S8");
    refresh(b.session);
    reincarnate(b, "S4");
    choose(b.session, "C7");
    expect([waiting(b.session).source.type, fieldOf(b.me)]).toEqual(["ZONE_TOP_SELECTION", ["SJ+H5"]]);
    settle(b.session);
    expect(fieldOf(b.me)).toEqual(["SJ+H5", "C7"]);
  });

  it("選んでいる間に対象が場にいなくなると、移せないので、選んだカードは墓地のまま", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "C7"]);
    reincarnate(b, "S4");
    const at = choices(b.session).indexOf("C7");
    b.me.life.push(...b.me.field.pop().cards);
    submit(b.session, at);
    expect([waiting(b.session).source.type, fieldOf(b.me), codes(b.me.grave).sort()]).toEqual(["ACTION_REQUEST", ["SJ+H5"], ["C7", "S9"]]);
  });

  it("墓地にカードがなければ、対象が墓地へ移るだけ（リアニメイトと同じ。今の対象は、選んだ後に墓地へ移るので選べない）", () => {
    const b = start(["SJ+H5", "S4"], []);
    reincarnate(b, "S4");
    expect([waiting(b.session).source.type, fieldOf(b.me), codes(b.me.grave)]).toEqual(["ACTION_REQUEST", ["SJ+H5"], ["S4"]]);
  });

  it("リアニメーター自身を対象にすると、選んだカードが場に出てから、世代交代と再生が誘発した順に解決し、♠J が表切札に戻る", () => {
    const b = start(["SJ+H5"], ["C7"]);
    const before = structuredClone(b.session.state);
    b.me.life.unshift(takeCard(b.me, "D9"), takeCard(b.me, "DK"));
    refresh(b.session);
    reincarnate(b, "H5");
    choose(b.session, "C7");
    settle(b.session);
    expect([fieldOf(b.me), trumpsOf(b.me)]).toEqual([["C7"], ["SJ"]]);
    // 世代交代でめくれた♢Kは、手札に加わる
    expect([codes(b.me.grave).sort(), codes(b.me.hand)]).toEqual([["D9", "H5"], ["DK"]]);
    const order = b.session.state.stage.history.map((r: any) => r.actionId);
    expect(order.slice(-3)).toEqual(["action.reincarnationSummon", "action.nextGeneration", "action.reanimatorRevive"]);
    expectSameCards(b.session, before);
  });

  it("英雄を対象にすると、選んだカードが場に出た後で、世代交代が誘発する", () => {
    const b = start(["SJ+H5", "SK"], ["C7"]);
    reincarnate(b, "SK");
    choose(b.session, "C7");
    settle(b.session);
    expect([fieldOf(b.me), triggered(b.session, "nextGeneration"), triggered(b.session, "reanimatorRevive")]).toEqual([["SJ+H5", "C7"], 1, 0]);
  });
});

describe("粉砕：対象の防壁を場から墓地に移す", () => {
  it("対象は、どちらの場の防壁でもよい。兵士は選べない。相手の伏せた防壁の中身は、どこにも出ない", () => {
    const { session, me, foe, foeKey } = pairBoard({ field: ["HJ+D5", "S4", "-D3"] }, { field: ["C5", "-C6"] });
    const { catalog, patterns } = waiting(session);
    const targets = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.pulverize").map((p) => catalog.targetSelections[p.targetSelectionRef!].targetUnitId);
    expect(targets).toEqual(expect.arrayContaining([unitOf(me, "D3").unitId, `hidden-${foeKey}-field-1`]));
    expect(targets).toHaveLength(2);
    expect(JSON.stringify(waiting(session))).not.toContain(unitOf(foe, "C6").cards[0].id);
  });

  it.each(["自分", "相手"])("%sの防壁が、持ち主の墓地へ移る", (whose) => {
    const b = pairBoard({ field: ["HJ+D5", "-D3"] }, { field: ["-C6"] });
    act(b.session, { action: "action.pulverize", target: whose === "自分" ? unitOf(b.me, "D3").unitId : `hidden-${b.foeKey}-field-0` });
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual(whose === "自分" ? [["HJ+D5"], ["C6"]] : [["HJ+D5", "D3"], []]);
    expect(graveTop(whose === "自分" ? b.me : b.foe)).toBe(whose === "自分" ? "D3" : "C6");
  });
});

describe("先読み：1. ライフの一番上から2枚引く。2. 手札から1枚選び、ライフの一番上か一番下に移す", () => {
  const start = (life: string[], hand: string[] = ["S9"]) => {
    const b = pairBoard({ field: ["DJ+C5"], hand });
    b.me.life.unshift(...life.map((c) => takeCard(b.me, c)));
    refresh(b.session);
    act(b.session, { action: "action.strategistPredict" });
    return b;
  };

  it.each([["top", "一番上"], ["bottom", "一番下"]])("引いた札からも、前からの手札からも選べる。%s を選ぶと、ライフの%sに置く", (position) => {
    const b = start(["H4", "D6"]);
    const { length } = b.me.life;
    expect([codes(b.me.hand), choices(b.session)]).toEqual([["S9", "H4", "D6"], ["S9", "H4", "D6"]]);
    choose(b.session, "H4");
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.myKey, ["top", "bottom"]]);
    choose(b.session, position);
    const life = codes(b.me.life);
    expect([waiting(b.session).source.type, codes(b.me.hand), life.length, life[position === "top" ? 0 : length]]).toEqual(["ACTION_REQUEST", ["S9", "D6"], length + 1, "H4"]);
  });

  it("ライフが2枚なら、2枚とも引いて1枚戻す。ライフは1枚になり、負けない", () => {
    const b = pairBoard({ field: ["DJ+C5"] });
    b.me.grave.push(...b.me.life.splice(2));
    refresh(b.session);
    act(b.session, { action: "action.strategistPredict" });
    submit(b.session, 0);
    choose(b.session, "bottom");
    expect([b.session.advance().type, b.me.life.length, b.me.hand.length]).toEqual(["WAITING_FOR_DECISION", 1, 1]);
  });

  it("ライフが1枚なら、1枚だけ引いて、手札から1枚戻す", () => {
    const b = pairBoard({ field: ["DJ+C5"], hand: ["S9"] });
    b.me.grave.push(...b.me.life.splice(1));
    refresh(b.session);
    act(b.session, { action: "action.strategistPredict" });
    choose(b.session, "S9");
    choose(b.session, "top");
    expect([b.me.life.length, b.me.hand.length, code(b.me.life[0])]).toEqual([1, 1, "S9"]);
  });

  it("相手には、引いた札も、戻した札も見えない", () => {
    const b = start(["H4", "D6"]);
    choose(b.session, "H4");
    choose(b.session, "top");
    toFoesTurn(b);
    const text = JSON.stringify(waiting(b.session));
    for (const card of [...b.me.hand, b.me.life[0]]) expect(text).not.toContain(`"${card.id}"`);
  });
});

describe("薙払：対象の対戦相手は、自分の場にいるキャラクターを1体墓地に移す", () => {
  it("選ぶのは対戦相手。兵士も、伏せた防壁も選べる。必ず1体", () => {
    const b = pairBoard({ field: ["CJ+S5", "S4"] }, { field: ["C5", "-C6", "JJoker"] });
    act(b.session, { action: "action.knightSweep" });
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.foeKey, ["C5", "C6", "JJoker"]]);
    choose(b.session, "C6");
    settle(b.session);
    expect([fieldOf(b.me), fieldOf(b.foe), graveTop(b.foe)]).toEqual([["CJ+S5", "S4"], ["C5", "JJoker"], "C6"]);
  });

  it("対戦相手の場にキャラクターがいなければ、何も起きない", () => {
    const b = pairBoard({ field: ["CJ+S5"] }, {});
    act(b.session, { action: "action.knightSweep" });
    expect([waiting(b.session).source.type, unitOf(b.me, "S5").state]).toEqual(["ACTION_REQUEST", "drive"]);
  });
});

describe.each(PAIRS.map((p) => [p.title, p] as const))("%s再生：場から墓地に移った時に誘発し、墓地の J を表切札として置く", (_, pair) => {
  const spec = `${pair.trump}+${pair.key}`;
  const revived = (b: Board, player = b.me) => [trumpsOf(player), triggered(b.session, pair.revive), codes(player.grave).includes(pair.trump), codes(player.grave).includes(pair.key)];

  it("切札操作・誘発・即時・クイック", () => {
    expect([definition(pair.revive).type, definition(pair.revive).request]).toEqual(["trumpOperation", { trigger: "triggered", speed: "immediate", timing: "quick" }]);
  });

  it("スラッシュで墓地へ移ると、2枚移っても1回だけ誘発する。J は表切札に戻り、キーカードは墓地に残る", () => {
    const b = pairBoard({ trumps: ["S2"], field: ["SK"] }, { field: [spec] });
    const before = structuredClone(b.session.state);
    act(b.session, { action: "action.slash", target: b.foe.field[0].unitId });
    settle(b.session);
    expect([revived(b, b.foe), revived(b)]).toEqual([[[pair.trump], 1, false, true], [["S2"], 1, false, false]]);
    expect(resolved(b.session, `action.${pair.revive}`)[0].controller).toBe(b.foeKey);
    expectSameCards(b.session, before);
  });

  it("リセットで、ほかのキャラクターと同時に墓地へ移っても、1回だけ誘発する。2人とも同じ兵士なら、1人1回ずつ", () => {
    const b = pairBoard({ trumps: ["C8"], field: [spec, "S4"] }, { field: ["C6", spec] });
    act(b.session, { action: "action.reset" });
    for (let i = 0; i < 20 && waiting(b.session).source.type !== "ACTION_REQUEST"; i++) submit(b.session, 0);
    expect([fieldOf(b.me).includes(spec), fieldOf(b.foe).includes(spec)]).toEqual([false, false]);
    expect([trumpsOf(b.me).includes(pair.trump), trumpsOf(b.foe), triggered(b.session, pair.revive)]).toEqual([true, [pair.trump], 2]);
  });

  it("ほかの切札があっても、置き場に足す。裏切札はそのまま", () => {
    const b = pairBoard({ trumps: ["S2"], field: ["SK"] }, { trumps: ["-C9", "S5"], field: [spec] });
    act(b.session, { action: "action.slash", target: b.foe.field[0].unitId });
    settle(b.session);
    expect(trumpsOf(b.foe)).toEqual(["-C9", "S5", pair.trump]);
  });

  it("戻った切札で、同じターンに、また召喚できる", () => {
    const b = pairBoard({ trumps: ["S2"], field: ["SK", spec, "-C2"], hand: [`${pair.suits[1]}9`] });
    act(b.session, { action: "action.slash", target: unitOf(b.me, pair.key).unitId });
    settle(b.session);
    play(b.session, b.me, `action.${pair.summon}`, [`${pair.suits[1]}9`]);
    finish(b.session);
    expect(fieldOf(b.me)).toContain(`${pair.trump}+${pair.suits[1]}9`);
  });

  it.each([
    ["英雄の J が、場から墓地へ移った", { field: [pair.trump] }, pair.trump],
    ["J に同じスートを装備した装備兵が、墓地へ移った", { field: [pair.trump] }, "arm"],
  ] as const)("誘発しない：%s", (_, side, target) => {
    const b = pairBoard({ trumps: ["S2"], field: ["SK"] }, side as unknown as Side);
    fog(b.me, b.me.field[0], 10, "HQ");
    if (target === "arm") arm(b.foe, pair.trump, `${pair.suits[0]}2`);
    refresh(b.session);
    act(b.session, { action: "action.slash", target: b.foe.field[0].unitId });
    settle(b.session);
    expect([fieldOf(b.foe), revived(b, b.foe)]).toEqual([[], [[], 0, true, false]]);
  });

  it("誘発しない：誘惑で、2枚とも手札に戻った（Q-014）", () => {
    const b = pairBoard({ trumps: ["H3"], field: ["H4"] }, { field: [spec] });
    const before = structuredClone(b.session.state);
    act(b.session, { action: "action.allure", target: b.foe.field[0].unitId });
    settle(b.session);
    expect([fieldOf(b.foe), codes(b.foe.hand).sort(), revived(b, b.foe)]).toEqual([[], [pair.key, pair.trump].sort(), [[], 0, false, false]]);
    expectSameCards(b.session, before);
  });

  it("誘発しない：救済で、2枚ともライフに戻った。並べる順はオーナーが決める（Q-014）", () => {
    const b = pairBoard({ trumps: ["H8"], hand: ["H7"] }, { field: [spec] });
    play(b.session, b.me, "action.salvation", ["H7"]);
    passToChoice(b.session);
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.foeKey, [pair.trump, pair.key]]);
    choose(b.session, pair.key);
    settle(b.session);
    expect([codes(b.foe.life).slice(0, 2), revived(b, b.foe)]).toEqual([[pair.key, pair.trump], [[], 0, false, false]]);
  });

  it("誘発しない：防壁になった。2枚は1体ずつの防壁になり、その後に墓地へ移っても誘発しない（Q-014）", () => {
    const b = pairBoard({ trumps: ["C8"], field: ["S4"] }, { trumps: ["H7"], field: [spec] });
    toFoesTurn(b);
    // 幻影：ターンの終わりに、自分のキャラクターを防壁にする
    act(b.session, { action: "action.end" });
    for (let i = 0; i < 30 && !b.foe.field.every((u: any) => u.face === "down"); i++) {
      const at = waiting(b.session).patterns.findIndex((p) => p.kind === "PASS");
      submit(b.session, waiting(b.session).source.type === "ACTION_REQUEST" ? at : waiting(b.session).patterns.length - 1);
    }
    settle(b.session);
    expect([b.foe.field.map((u: any) => [name(u), u.kind]), triggered(b.session, pair.revive)]).toEqual([[[pair.trump, "防壁"], [pair.key, "防壁"]], 0]);
    passAll(b.session);
    act(b.session, { action: "action.reset" });
    for (let i = 0; i < 20 && waiting(b.session).source.type !== "ACTION_REQUEST"; i++) submit(b.session, 0);
    expect([codes(b.foe.grave).includes(pair.trump), triggered(b.session, pair.revive)]).toEqual([true, 0]);
  });

  it("誘発しない：切札の J が、切札破壊で墓地へ移った", () => {
    const b = pairBoard({ field: ["-C2"], hand: [pair.trump] }, { trumps: [pair.trump] });
    play(b.session, b.me, "action.trumpDestroy", [pair.trump], b.foe.trumps[0].unitId);
    finish(b.session);
    expect([trumpsOf(b.foe), codes(b.foe.grave).includes(pair.trump), triggered(b.session, pair.revive)]).toEqual([[], true, 0]);
  });

  it("墓地の一番上の J を取り出したら、残りから一番上を選び直す", () => {
    const b = pairBoard({ trumps: ["S2"], field: ["SK"] }, { field: [spec] });
    setGrave(b.foe, "C7");
    refresh(b.session);
    // 今は、世代交代が先に解決して（#745）、めくれた札が一番上になる。再生が先のときを見るために、世代交代を除く
    const rules = { ...strategistRules, actions: strategistRules.actions.filter((a) => a.id !== "action.nextGeneration") };
    b.session = GameSession.fromSnapshot(JSON.parse(JSON.stringify(b.session.createSnapshot())), rules);
    b.foe = b.session.state.players[b.foeKey];
    act(b.session, { action: "action.slash", target: b.foe.field[0].unitId });
    expect([waiting(b.session).playerId, waiting(b.session).source.type]).toEqual([b.foeKey, "ZONE_TOP_SELECTION"]);
    const pickTop = (card: string) => submit(b.session, waiting(b.session).patterns.findIndex((p) => JSON.stringify([p, waiting(b.session).catalog.effectSelections[p.effectSelectionRef!]]).includes(b.foe.grave.flatMap((e: any) => e.cards ?? [e]).find((c: any) => code(c) === card).id)));
    pickTop(pair.trump);
    expect([trumpsOf(b.foe), waiting(b.session).playerId, waiting(b.session).source.type, graveTop(b.foe)]).toEqual([[pair.trump], b.foeKey, "ZONE_TOP_SELECTION", undefined]);
    pickTop("C7");
    expect([waiting(b.session).source.type, graveTop(b.foe)]).toEqual(["ACTION_REQUEST", "C7"]);
  });
});

describe("再生の、効果の途中と、ほかのアクションとの組み合わせ", () => {
  it("墓地に J がなければ、何も置かない", () => {
    const b = pairBoard({ trumps: ["S2"], field: ["SK"] }, { field: ["SJ+H5"] });
    act(b.session, { action: "action.slash", target: b.foe.field[0].unitId });
    // 世代交代や再生が解決する前（墓地の一番上を選んでいる間）に、J を墓地から取り除く
    expect(waiting(b.session).source.type).toBe("ZONE_TOP_SELECTION");
    const j = takeCard(b.foe, "SJ");
    b.foe.life.push(j);
    b.session.state.pendingGraveTopSelections[0].candidateCardIds = b.session.state.pendingGraveTopSelections[0].candidateCardIds.filter((id: string) => id !== j.id);
    refresh(b.session);
    settle(b.session);
    expect([trumpsOf(b.foe), codes(b.foe.life).includes("SJ")]).toEqual([[], true]);
  });

  it("自分の表切札に戻るので、クローズで裏になっていた別の切札や、喪失とは関係なく、表で置かれる", () => {
    const b = pairBoard({ trumps: ["S2", "D5"], field: ["SK"] }, { trumps: ["-D5"], field: ["CJ+S5"] });
    act(b.session, { action: "action.slash", target: b.foe.field[0].unitId });
    settle(b.session);
    expect(trumpsOf(b.foe)).toEqual(["-D5", "CJ"]);
  });

  it("スイッチで場から手札に戻り、手札の札と入れ替わる。再生は誘発しない", () => {
    const b = pairBoard({ trumps: ["C4"], field: ["CJ+S5"], hand: ["D9"] });
    const before = structuredClone(b.session.state);
    act(b.session, { action: "action.switch", unit: b.me.field[0].unitId });
    choose(b.session, "D9");
    settle(b.session);
    expect([fieldOf(b.me), codes(b.me.hand).sort(), triggered(b.session, "knightRevive")]).toEqual([["D9"], ["CJ", "S5"], 0]);
    expectSameCards(b.session, before);
  });

  it("ドレインで、2枚ともライフの一番下に移る。再生は誘発しない", () => {
    const b = pairBoard({ trumps: ["S3"], field: ["SJ+H5"] });
    act(b.session, { action: "action.drain" });
    passToChoice(b.session);
    choose(b.session, "SJ+H5");
    choose(b.session, "H5");
    settle(b.session);
    expect([codes(b.me.life).slice(-2), triggered(b.session, "reanimatorRevive"), trumpsOf(b.me)]).toEqual([["H5", "SJ"], 0, ["S3"]]);
  });

  it("手札に戻った J は、ふつうの英雄として召喚できる。墓地の J は、転生召喚で英雄として出せる", () => {
    const b = pairBoard({ field: ["SJ+H5", "S4", "-C2"] });
    setGrave(b.me, "HJ");
    refresh(b.session);
    act(b.session, { action: "action.reincarnationSummon", target: unitOf(b.me, "S4").unitId });
    settle(b.session);
    expect(kindAt(b.me, "HJ")).toBe("英雄");
  });

  it.each([
    ["リアニメイト", { hand: ["S8", "H8"], field: ["S4"] }, (b: Board) => play(b.session, b.me, "action.reanimate", ["S8", "H8"], unitOf(b.me, "S4").unitId), 0],
    ["蘇生", { trumps: ["S5"], field: ["-C2"] }, (b: Board) => act(b.session, { action: "action.resurrection" }), 1],
  ] as const)("%sで、墓地に2枚そろっていても、出るのは選んだ1枚だけ。J は、ふつうの英雄になる", (_, side, request, trumps) => {
    const b = pairBoard(side as unknown as Side);
    setGrave(b.me, "SJ", "H5");
    refresh(b.session);
    const before = structuredClone(b.session.state);
    request(b);
    passToChoice(b.session);
    choose(b.session, "SJ");
    settle(b.session);
    expect([kindAt(b.me, "SJ"), name(unitOf(b.me, "SJ")), codes(b.me.grave).includes("H5"), b.me.trumps.length]).toEqual(["英雄", "SJ", true, trumps]);
    expectSameCards(b.session, before);
  });

  it("コスト S で墓地へ移っても、再生が誘発する。墓地へ移ったのは、もとのアクションの解決より先", () => {
    const b = pairBoard({ field: ["CJ+S5"] });
    b.me.grave.push(...b.me.life.splice(9));
    refresh(b.session);
    const before = structuredClone(b.session.state);
    act(b.session, { action: "action.rareSummon" });
    settle(b.session);
    expect([stage(b.session), fieldOf(b.me), trumpsOf(b.me), triggered(b.session, "knightRevive")]).toEqual([["rareSummon"], [], ["CJ"], 1]);
    expectSameCards(b.session, before);
  });

  it("召喚がカウンターで無効になると、キーカードは墓地へ、J は切札に残る", () => {
    const b = pairBoard({ trumps: ["SJ"], field: ["-C2"], hand: ["H5"] }, { hand: ["C6", "D2"] });
    const before = structuredClone(b.session.state);
    play(b.session, b.me, "action.summonReanimator", ["H5"]);
    pass(b.session);
    play(b.session, b.foe, "action.counter", ["C6"]);
    finish(b.session);
    expect([fieldOf(b.me), trumpsOf(b.me), codes(b.me.grave).includes("H5"), stage(b.session)]).toEqual([["C2"], ["SJ"], true, []]);
    expectSameCards(b.session, before);
  });

  it("革命のダメージ判定でも、11で比べる：大きい方が墓地へ移り、差のダメージを受ける", () => {
    const b = pairBoard({ trumps: ["SA"], field: ["SJ+H9"] }, { field: ["CQ"] });
    const life = b.foe.life.length;
    act(b.session, { action: "action.attack" });
    for (let i = 0; i < 40 && (b.session.state.stage.requests.length > 0 || waiting(b.session).source.type !== "ACTION_REQUEST"); i++) {
      const request = waiting(b.session);
      if (request.source.type === "ACTION_REQUEST") pass(b.session);
      else submit(b.session, request.source.type === "ZONE_TOP_SELECTION" ? 0 : request.patterns.length - 1);
    }
    // 11 対 12。20 と数えると、リアニメーターが墓地へ移る。世代交代は、ライフの一番上を1枚見る
    expect([fieldOf(b.me), codes(b.foe.grave).includes("CQ"), triggered(b.session, "nextGeneration")]).toEqual([["SJ+H9"], true, 1]);
    expect(life - b.foe.life.length).toBeGreaterThanOrEqual(1);
  });
});

describe("♢J を入れても、ほかの切札の動きは変わらない", () => {
  it("今のエクストラには、♢J（策士）のアクションも切札も入っていない（Q-005、#673）", () => {
    const has = (id: string) => [...extraRules.actions, ...extraRules.components].some((x) => x.id === id);
    expect(["action.summonStrategist", "action.counterSummonStrategist", "trump.dJ", "action.summonReanimator", "trump.sJ", "trump.hJ", "trump.cJ"].map(has)).toEqual([false, false, false, true, true, true, true]);
  });

  it("切札のアクションは、どれも、自分の表切札か、決まった兵士がいるときにしか起きない。一覧に入っているだけでは使えない", () => {
    const own = strategistRules.components.filter((c) => c.type === "trump").flatMap((c) => c.actions ?? []);
    expect(own.length).toBeGreaterThan(40);
    const open = own.filter((id) => {
      const a: any = strategistRules.actions.find((x) => x.id === id);
      return !JSON.stringify([a.activationCondition ?? {}, a.triggerCondition ?? {}]).includes('"activeComponent"') && !a.keyUnit?.component && !a.triggerCondition?.condition?.component;
    });
    expect(open).toEqual([]);
  });
});

// 使っていない読み込みを残さない
void [putUnit, setHand];
