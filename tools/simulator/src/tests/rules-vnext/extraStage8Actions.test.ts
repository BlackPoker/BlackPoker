/**
 * 魔王（♠K）と巨人（♡K）の切札、兵士、アクション（#748）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の♠K・♡K の acts・chars・trumps と、act.yaml の attack・end・nextGeneration・armedsoldier。
 * 2枚のユニットの動きは source/common/common-component.rst、領域の公開レベルは source/common/public-level.csv、墓地の一番上は source/common/common-etc.rst。
 * 作者の答えは docs/work7a_extra_frame_rule_questions.md の Q-008（探し方と、♢K を抜いた残りの兵士。#675）・Q-013（巨人のアタック）。
 * 巨人がアタックした後の扱い（U-02）のうち、追撃のアタックと合わさるところは、extraPursuit.test.ts にある。
 */
import { describe, expect, it } from "vitest";
import { loadOfficialDefinitions } from "../../cli/support/officialYamlParity";
import { AbilityEvaluator } from "../../engine/rules/AbilityEvaluator";
import { resolveComponentForUnit } from "../../engine/rules/characterUtils";
import { GameSession } from "../../engine/session/GameSession";
import { evaluateUnitTargetCondition, resolveTargetType } from "../../engine/rules/targetConditionUtils";
import { ActionRequestValidator, ValidationError } from "../../engine/rules/ActionRequestValidator";
import { pickRequiredUnits } from "../../engine/rules/requiredActions";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import { act, arm, Board, canPlay, code, codes, extraRules, fieldOf, findPattern, fog, name, pass, passAll, play, putUnit, refresh, resolved, saveAndLoad, setGrave, setHand, settle, Side, submit, takeCard, toFoesTurn, unitOf, waiting } from "./extraGame";
import { choices, choose, expectSameCards, graveTop, pairBoard, passToChoice, stage, trumpsOf } from "./extraPairs";

const definition = (id: string): any => extraRules.actions.find((a) => a.id === `action.${id}`);
const component = (id: string): any => extraRules.components.find((c) => c.id === id);
const sizeOf = (session: GameSession, unit: any): number => new AbilityEvaluator().calculateUnitSize(unit, session.state, extraRules.components);
const isSame = (text: string) => text.replace(/\s+/g, "");
const count = (session: GameSession, id: string) => resolved(session, `action.${id}`).length;
const bossOf = (player: any): any => player.field.find((u: any) => ["character.darklord", "character.giant"].includes(u.componentId));

/** 切札の札、兵士、探す札、先に墓地へ移すもの（mine・theirs は、その盤面。kept は残るもの） */
const LORD = { title: "魔王", trump: "SK", partner: "CK", id: "darklord", summon: "summonDarkLord", sweep: "soldier", pair: "SK+CK" } as const;
const GIANT = { title: "巨人", trump: "HK", partner: "DK", id: "giant", summon: "summonGiant", sweep: "bulwark", pair: "HK+DK" } as const;
type Boss = typeof LORD | typeof GIANT;
const BOSSES = [LORD, GIANT].map((boss) => [boss.title, boss] as const);

/** コスト SS で墓地へ移す2体を、札の名前で決めて、召喚をリクエストする。墓地の一番上も、先頭に決めておく */
const summon = (b: Board, boss: Boss, cost: readonly [string, string] = ["C2", "C3"]): void => {
  const ids = cost.map((c) => unitOf(b.me, c).unitId).sort().join();
  const { catalog, patterns } = waiting(b.session);
  const index = patterns.findIndex((p) =>
    p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === `action.${boss.summon}` &&
    [...(catalog.costPayments[p.costPaymentRef!].sacrificedUnitIds ?? [])].sort().join() === ids);
  if (index < 0) throw new Error(`召喚をリクエストできない: ${boss.title} ${cost}`);
  submit(b.session, index);
  while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
};

type Place = "life" | "hand" | "hero" | "bulwark" | "grave" | "pack" | "openPack" | "rare" | "trump" | "fog";
/** 札を1枚、決まった置き場に動かす */
const put = (player: any, spec: string, place: Place): void => {
  const [face, zone] = place === "bulwark" ? ["down", "field"] : ["up", place];
  if (zone === "hero" || zone === "field") return void putUnit(player, face === "down" ? `-${spec}` : spec);
  const card = takeCard(player, spec);
  if (zone === "life") player.life.splice(3, 0, card);
  else if (zone === "hand") player.hand.push(card);
  else if (zone === "grave") { player.grave.push(card); player.graveTopCardId = card.id; }
  else if (zone === "rare") player.rareCards.push(card);
  else if (zone === "trump") player.trumps.push({ unitId: `test-secret-${spec}`, face: "down", cards: [card] });
  else if (zone === "fog") player.fog.push({ fogId: `test-fog-${spec}`, componentId: "fog.up", card, cards: [card], bindings: { target: "nobody", amount: 1 } });
  else { player.pack.cards.push(card); Object.assign(player.pack, { count: player.pack.cards.length, opened: place === "openPack" }); }
};
const placeOf = (player: any, spec: string): string | undefined => [...iterateZoneCards(player)].find(({ card }) => code(card) === spec)?.zone.yaml;

/** 召喚のコスト2体（♣2・♣3）を場に置き、探す札を place に動かしてから、召喚をリクエストし、解決し始めるところまで進めた盤面 */
const start = (boss: Boss, place?: Place, mine: Side = {}, theirs: Side = {}): Board => {
  const b = pairBoard({ trumps: [boss.trump], hand: mine.hand, field: ["C2", "C3", ...(mine.field ?? [])] }, theirs);
  if (place) put(b.me, boss.partner, place);
  refresh(b.session);
  summon(b, boss);
  return b;
};
/** 途中の「墓地の一番上」だけを先頭で決めて、探す領域を選ぶ所か、行動の番まで進める */
const toSearch = (session: GameSession): void => {
  passToChoice(session);
  while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0);
};
/** 探す領域を、まだなら1つ選びながら、行動の番まで進める */
const finish = (session: GameSession, ...zones: string[]): void => {
  toSearch(session);
  for (const zone of zones) choose(session, zone);
  settle(session);
};

describe("公式の文を、そのまま持つ", () => {
  const { actFrame } = loadOfficialDefinitions();
  const itemsOf = (list: string, items: string): any[] => actFrame[list].flatMap((g: any) => g[items]);

  it.each(["summonDarkLord", "darkWhisper", "summonGiant"])("アクション %s", (id) => {
    const official = itemsOf("actList", "acts").find((a) => a.actId === id);
    const mine = definition(id);
    expect([mine.name, mine.ruby, isSame(mine.text.effect)]).toEqual([official.actName, official.ruby, isSame(official.actEffect)]);
  });

  it.each(BOSSES)("兵士 %s：サイズ26、攻撃と防御。切札は、能力がない", (title, { id, trump }) => {
    const official = itemsOf("charList", "chars").find((c) => c.charId === id);
    const mine = component(`character.${id}`);
    expect([mine.name, mine.ruby, mine.properties.size, mine.properties.characterType, isSame(mine.text.ability)]).toEqual([title, official.ruby, official.charSize, "soldier", isSame(official.charAbility)]);
    expect([mine.properties.size, mine.properties.labels, official.charLabel]).toEqual([26, ["attack", "defense"], "攻撃, 防御"]);
    const mineTrump = component(`trump.${trump[0].toLowerCase()}K`);
    expect([mineTrump.name, mineTrump.abilities ?? [], mineTrump.text.ability]).toEqual([title, [], "なし"]);
  });
});

describe("魔王と巨人になる条件：♠K と♣K、♡K と♢K", () => {
  const resolve = (cards: string) => {
    const { me } = pairBoard({});
    return resolveComponentForUnit({ cards: cards.split("+").map((c) => takeCard(me, c)), face: "up", zone: "field", componentType: "character", components: extraRules.components }).id;
  };

  it.each(BOSSES)("%s は、決まった2枚だけ。どちらが先でもよい", (_, { trump, partner, id }) => {
    expect([resolve(`${trump}+${partner}`), resolve(`${partner}+${trump}`)]).toEqual([`character.${id}`, `character.${id}`]);
    expect([resolve(trump), resolve(partner), resolve(`${trump}+${trump[0]}5`)]).toEqual(["character.hero", "character.hero", "character.armedSoldier"]);
    for (const wrong of [`${trump}+${partner[0]}Q`, `${trump}+${partner}+S2`, "SK+HK", "CK+DK", "SK+DK"]) expect(() => resolve(wrong)).toThrow(/一致するコンポーネント定義が存在しません/);
  });

  it("サイズは26。アップ・ダウンの足し引きは、ほかの兵士と同じ", () => {
    const { session, me, foe } = pairBoard({ field: ["SK+CK"] }, { field: ["HK+DK"] });
    expect([me, foe].map((p) => sizeOf(session, p.field[0]))).toEqual([26, 26]);
    const seen = refresh(session).observation.players.flatMap((p) => p.field).map((u) => [u.kind, u.currentSize]);
    expect(seen).toEqual(expect.arrayContaining([["魔王", 26], ["巨人", 26]]));
  });

  it("2つのスートの兵士として扱う：魔王は♠と♣、巨人は♡と♢の兵士だけに付くラベルを、両方もらう", () => {
    const { session, me } = pairBoard({ trumps: ["S2", "H3", "D3", "C4"], field: ["SK+CK", "HK+DK"] });
    expect(me.field.map((u: any) => new AbilityEvaluator().findGrantedLabels(u, session.state, extraRules.components).sort())).toEqual([["スイッチ", "スラッシュ"], ["交渉", "誘惑"]]);
  });
});

describe.each(BOSSES)("%s召喚", (title, boss) => {
  const { trump, partner, summon: id, pair } = boss;
  const other = boss === LORD ? GIANT : LORD;

  it("召喚・直接・通常・メイン・コスト SS。キーカードも対象もない", () => {
    const { type, request, cost, key, targets } = definition(id);
    expect([type, request, cost, key, targets]).toEqual(["summon", { trigger: "direct", speed: "normal", timing: "main" }, "SS", undefined, undefined]);
  });

  it("起動条件：自分の表切札にあるときだけ", () => {
    const can = (mine: string[], theirs: string[] = []) => canPlay(pairBoard({ trumps: mine, field: ["C2", "C3"] }, { trumps: theirs }).session, `action.${id}`);
    expect([can([trump]), can([`-${trump}`]), can([]), can([other.trump]), can([], [trump])]).toEqual([true, false, false, false, false]);
  });

  it("コスト SS：自分のキャラクターを2体墓地に移す。兵士でも防壁でもよい。1体しかいなければ、リクエストできない", () => {
    expect(canPlay(pairBoard({ trumps: [trump], field: ["C2"] }, { field: ["C4", "C5"] }).session, `action.${id}`)).toBe(false);
    const b = pairBoard({ trumps: [trump], field: ["C2", "-C3", "C5"] });
    summon(b, boss, ["C2", "C3"]);
    expect([fieldOf(b.me), codes(b.me.grave)]).toEqual([["C5"], expect.arrayContaining(["C2", "C3"])]);
  });

  it("切札とその K をあわせて、1体の兵士としてチャージ状態で場に出す", () => {
    const b = start(boss, "hand");
    const before = structuredClone(b.session.state);
    finish(b.session, "hand");
    const unit = bossOf(b.me);
    expect([name(unit), unit.kind, unit.componentId, unit.state, unit.face]).toEqual([pair, title, `character.${boss.id}`, "charge", "up"]);
    expect([trumpsOf(b.me), codes(b.me.hand), fieldOf(b.me)]).toEqual([[], [], [pair]]);
    expect(sizeOf(b.session, unit)).toBe(26);
    expectSameCards(b.session, before);
  });

  it("場に出たターンには、アタックできない。相手のターンには、ブロックできる向きでいる", () => {
    const b = start(boss, "hand");
    finish(b.session, "hand");
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    expect([waiting(b.session).source.type, bossOf(b.me).state]).toEqual(["ACTION_REQUEST", "charge"]);
  });

  /** 相手が、応えて action を1つ使ってから、召喚を解決する。払ったコストは戻らない */
  const answered = (action: string, key: string) => {
    const b = start(boss, "hand", { field: ["S4", "-S6"] }, { hand: [key, "D8"], field: ["C6", "-C7"] });
    pass(b.session);
    play(b.session, b.foe, action, [key]);
    const before = structuredClone(b.session.state);
    finish(b.session);
    passToChoiceOrEnd(b);
    expect([fieldOf(b.me), fieldOf(b.foe), codes(b.me.hand), codes(b.me.grave)]).toEqual([["S4", "S6"], ["C6", "C7"], [partner], expect.arrayContaining(["C2", "C3"])]);
    expectSameCards(b.session, before);
    return b;
  };
  /** ステージが空になるまで。探す領域を聞かれたら失敗 */
  const passToChoiceOrEnd = (b: Board) => passAll(b.session, (request) => { if ((request.source as any).search) throw new Error("探してしまった"); return 0; });

  it("解決する前に、相手のクローズで切札の K が裏になったら、何も起きない。1も行わない", () => {
    expect(trumpsOf(answered("action.close", "CQ").me)).toEqual([`-${trump}`]);
  });
  it("解決する前に、相手の切札破壊で切札の K が墓地へ移ったら、何も起きない", () => {
    const b = answered("action.trumpDestroy", trump);
    expect([trumpsOf(b.me), placeOf(b.me, trump)]).toEqual([[], "grave"]);
  });
  it("キーカードがないので、カウンター（対象はキーカードが1枚か2枚のリクエスト）では無効にできない", () => {
    const b = start(boss, "hand", {}, { hand: ["C10", "D8", "H9"], field: ["-C7"] });
    pass(b.session);
    expect([stage(b.session), waiting(b.session).playerId, canPlay(b.session, "action.counter"), canPlay(b.session, "action.twist")]).toEqual([[id], b.foeKey, false, true]);
  });

  it(`1. 全ての${boss.sweep === "soldier" ? "兵士" : "防壁"}を、両方の場から墓地に移す。ほかのキャラクターは残る`, () => {
    const b = start(boss, "hand", { field: ["S4", "-S6", "S9"] }, { field: ["C6", "-C7", "-C8", "DQ"] });
    const before = structuredClone(b.session.state);
    finish(b.session, "hand");
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual(boss === LORD ? [["S6", pair], ["C7", "C8"]] : [["S4", "S9", pair], ["C6", "DQ"]]);
    expectSameCards(b.session, before);
  });

  it("1で2枚以上が墓地に移ったら、それぞれの持ち主が一番上を決めてから、2へ進む", () => {
    const f = boss === LORD ? "" : "-";
    const b = start(boss, "hand", { field: [`${f}S4`, `${f}S9`] }, { field: [`${f}C6`, `${f}C8`] });
    passToChoice(b.session);
    const asked: [string, string][] = [];
    while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") {
      asked.push([waiting(b.session).playerId, choices(b.session).join()]);
      choose(b.session, choices(b.session).at(-1)!);
    }
    expect(asked).toEqual(expect.arrayContaining([[b.myKey, "S4,S9"], [b.foeKey, "C6,C8"]]));
    expect([asked.length, graveTop(b.me), graveTop(b.foe), choices(b.session)]).toEqual([2, "S9", "C8", ["life", "hand", "pack"]]);
  });

  describe("2. 自分の全ての領域から探す", () => {
    it.each<[Place, string]>([["life", "life"], ["hand", "hand"], ["grave", "grave"], ["pack", "pack"], ["openPack", "pack"], ["rare", "rare"], ["trump", "trump"], ["fog", "fog"]])("%s にあれば見つかり、場に出る", (place, zone) => {
      const b = start(boss, place);
      const before = structuredClone(b.session.state);
      finish(b.session, zone);
      expect([fieldOf(b.me), trumpsOf(b.me), placeOf(b.me, partner)]).toEqual([[pair], [], "field"]);
      expectSameCards(b.session, before);
    });

    it("場のユニットの中にもある", () => {
      // 魔王召喚では、先に兵士が全部墓地に移るので、場にあるのは防壁のときだけ。巨人召喚では、逆に英雄のときだけ
      const b = start(boss, boss === LORD ? "bulwark" : "hero");
      const before = structuredClone(b.session.state);
      finish(b.session, "field");
      expect([fieldOf(b.me), trumpsOf(b.me)]).toEqual([[pair], []]);
      expectSameCards(b.session, before);
    });

    it("1で墓地に移った中にもある。そのときは、墓地で見つかる", () => {
      const b = start(boss, boss === LORD ? "hero" : "bulwark");
      toSearch(b.session);
      expect([placeOf(b.me, partner), choices(b.session)]).toEqual(["grave", ["life", "grave", "pack"]]);
      finish(b.session, "grave");
      expect(fieldOf(b.me)).toEqual([pair]);
    });

    it("コスト S で墓地へ移した K も、墓地で見つかる", () => {
      const b = pairBoard({ trumps: [trump], field: ["C2", partner] });
      summon(b, boss, ["C2", partner]);
      finish(b.session, "grave");
      expect(fieldOf(b.me)).toEqual([pair]);
    });

    it("探すのは、自分の領域だけ。相手の同じ札は使わない", () => {
      const b = start(boss, "life", {}, { hand: [partner] });
      finish(b.session, "life");
      expect([fieldOf(b.me), codes(b.foe.hand)]).toEqual([[pair], [partner]]);
    });

    it("どの領域から見るかは、リクエストした人が選ぶ（Q-008）。出るのは、中が見えない領域（ライフ、開けていないパック）と、その札がある領域だけ", () => {
      const b = start(boss, "hand");
      toSearch(b.session);
      const { source, playerId } = waiting(b.session);
      expect([playerId, source, choices(b.session)]).toEqual([b.myKey, expect.objectContaining({ effectStepId: "searchCard", search: { card: { suit: boss === LORD ? "club" : "diamond", rank: "K" }, lookedZones: [] } }), ["life", "hand", "pack"]]);
    });

    it("墓地や手札にあると分かっていても、ライフとパックを先に見て、シャッフルできる", () => {
      const b = start(boss, "hand");
      const [life, pack] = [b.me.life, b.me.pack.cards].map((cards) => codes(cards));
      toSearch(b.session);
      choose(b.session, "life");
      expect([choices(b.session), codes(b.me.life)]).not.toEqual([["hand", "pack"], life]);
      expect([choices(b.session), (waiting(b.session).source as any).search.lookedZones, fieldOf(b.me)]).toEqual([["hand", "pack"], ["life"], []]);
      choose(b.session, "pack");
      settle(b.session);
      // 残りが1つなら、聞かずに見る
      expect([fieldOf(b.me), codes(b.me.pack.cards)]).not.toEqual([[pair], pack]);
      expect([codes(b.me.life).sort(), codes(b.me.pack.cards).sort(), fieldOf(b.me)]).toEqual([[...life].sort(), [...pack].sort(), [pair]]);
    });

    it("見つけたら、残りは見ない。見ていない非公開の領域は、シャッフルしない。公開の領域も、並びを変えない", () => {
      const b = start(boss, "hand", { hand: ["S5", "S8"] });
      const orders = () => [b.me.life, b.me.pack.cards, b.me.grave].map((cards) => codes(cards).join());
      toSearch(b.session);
      const before = orders();
      choose(b.session, "hand");
      settle(b.session);
      expect([orders(), codes(b.me.hand)]).toEqual([before, ["S5", "S8"]]);
    });

    it("ライフで見つけたら、ライフをシャッフルする。パックは見ないので、そのまま", () => {
      const b = start(boss, "life");
      toSearch(b.session);
      const [life, pack] = [codes(b.me.life).filter((c) => c !== partner), codes(b.me.pack.cards)];
      choose(b.session, "life");
      settle(b.session);
      expect([codes(b.me.life).sort(), codes(b.me.pack.cards), fieldOf(b.me)]).toEqual([[...life].sort(), pack, [pair]]);
      expect(codes(b.me.life)).not.toEqual(life);
    });

    it("開けていないパックで見つけても、パックは開けていないまま（Q-008）。残りの札は、そこに残る", () => {
      const b = start(boss, "pack");
      const rest = codes(b.me.pack.cards).filter((c) => c !== partner);
      toSearch(b.session);
      choose(b.session, "pack");
      settle(b.session);
      expect([b.me.pack.opened, b.me.pack.count, codes(b.me.pack.cards).sort(), fieldOf(b.me)]).toEqual([false, rest.length, [...rest].sort(), [pair]]);
      expect(codes(b.me.pack.cards)).not.toEqual(rest);
    });

    it("開けたパックは、中が見えているので、その札があるときだけ選べる。見てもシャッフルしない", () => {
      const open = start(boss, "hand");
      open.me.pack.opened = true;
      refresh(open.session);
      toSearch(open.session);
      expect(choices(open.session)).toEqual(["life", "hand"]);
      const inPack = start(boss, "openPack");
      const rest = codes(inPack.me.pack.cards).filter((c) => c !== partner);
      toSearch(inPack.session);
      choose(inPack.session, "pack");
      settle(inPack.session);
      expect([codes(inPack.me.pack.cards), inPack.me.pack.opened]).toEqual([rest, true]);
    });

    it("選べる領域が1つだけなら、聞かずに見る。札のない領域は、選べない", () => {
      const b = start(boss, "life");
      b.me.life.push(...b.me.pack.cards.splice(0));
      refresh(b.session);
      toSearch(b.session);
      expect([waiting(b.session).source.type, fieldOf(b.me)]).toEqual(["ACTION_REQUEST", [pair]]);
    });

    it("シャッフルは対戦の種から決まる。同じ手なら同じ並び、保存して戻しても同じ並び", () => {
      const once = (reload: boolean) => {
        const b = start(boss, "hand");
        toSearch(b.session);
        const shuffled = b.session.state.runtimeShuffleCount ?? 0;
        const session = reload ? saveAndLoad(b.session) : b.session;
        choose(session, "life");
        const later = reload ? saveAndLoad(session) : session;
        choose(later, "pack");
        settle(later);
        const me = later.state.players[b.myKey];
        return [codes(me.life), codes(me.pack.cards), fieldOf(me), later.state.runtimeShuffleCount - shuffled];
      };
      const [first, again, loaded] = [once(false), once(false), once(true)];
      // 種と、何回目のシャッフルかで決まる。2つの領域を見たので2回
      expect(first.slice(2)).toEqual([[pair], 2]);
      expect([again, loaded]).toEqual([first, first]);
    });

    it("墓地の一番上で見つけたら、残りから一番上を選び直す", () => {
      const b = start(boss, "hand");
      setGrave(b.me, partner, "S9", "D4");
      refresh(b.session);
      toSearch(b.session);
      choose(b.session, "grave");
      expect([waiting(b.session).source.type, waiting(b.session).playerId, choices(b.session).sort(), fieldOf(b.me)]).toEqual(["ZONE_TOP_SELECTION", b.myKey, ["D4", "S9"], [pair]]);
      choose(b.session, "D4");
      expect([graveTop(b.me), waiting(b.session).source.type]).toEqual(["D4", "ACTION_REQUEST"]);
    });

    it("ライフの最後の1枚だったら、場に出した後に負ける（ライフが0枚）", () => {
      const b = start(boss, "life");
      toSearch(b.session);
      b.me.pack.cards.push(...b.me.life.filter((c: any) => code(c) !== partner));
      b.me.life = b.me.life.filter((c: any) => code(c) === partner);
      choose(b.session, "life");
      const step = b.session.advance();
      expect([step.type, (step as any).result?.winner, fieldOf(b.me)]).toEqual(["FINISHED", b.foeKey, [pair]]);
    });
  });

  it("4. 自分のどの領域にもないとき、切札の K を墓地に移す。見た非公開の領域は、シャッフルする", () => {
    // 今の札では起きない（召喚はステージが空のときだけなので、キーカードになっている K はない）。札を1枚抜いて確かめる
    const b = start(boss);
    const missing = takeCard(b.me, partner);
    refresh(b.session);
    toSearch(b.session);
    expect(choices(b.session)).toEqual(["life", "pack"]);
    choose(b.session, "life");
    settle(b.session);
    expect([trumpsOf(b.me), placeOf(b.me, trump), fieldOf(b.me), graveTop(b.me), missing.rank]).toEqual([[], "grave", [], trump, "K"]);
    expect(count(b.session, "nextGeneration")).toBe(0);
  });

  it("ほかの切札は、そのまま残る。相手が同じ切札を表にしていても、使うのは自分の分だけ", () => {
    const b = pairBoard({ trumps: [trump, "-C9"], field: ["C2", "C3"], hand: [partner] }, { trumps: [trump] });
    summon(b, boss);
    finish(b.session, "hand");
    expect([trumpsOf(b.me), trumpsOf(b.foe)]).toEqual([["-C9"], [trump]]);
  });

  it("場にいる間にもう一度切札の K はないので、召喚は1回だけ。墓地に行っても、切札には戻らない", () => {
    const b = pairBoard({ field: [pair, "C2", "C3"] });
    expect(canPlay(b.session, `action.${id}`)).toBe(false);
  });
});

describe("1で墓地に移った札の世代交代", () => {
  it("魔王召喚：両者の K・Q・J・A・Joker が、1枚につき1回誘発する。解決は、召喚が終わった後で、番の人から", () => {
    const b = start(LORD, "hand", { field: ["DQ", "S9"] }, { field: ["HJ", "CA", "C6"] });
    finish(b.session, "hand");
    const history = b.session.state.stage.history.map((r: any) => [r.actionId.replace("action.", ""), r.controller === b.myKey ? "番の人" : "相手"]);
    expect(history.slice(-4)).toEqual([["summonDarkLord", "番の人"], ["nextGeneration", "番の人"], ["nextGeneration", "相手"], ["nextGeneration", "相手"]]);
  });

  it("巨人召喚：英雄の札の防壁も、持ち主の世代交代が誘発する", () => {
    const b = start(GIANT, "hand", { field: ["-DQ"] }, { field: ["-HJ"] });
    finish(b.session, "hand");
    expect(resolved(b.session, "action.nextGeneration").map((r) => r.controller)).toEqual([b.myKey, b.foeKey]);
  });

  it("♣K を含む装備兵が先に墓地へ移っても、♣K は墓地で見つかる。世代交代は1回誘発し、♣K が場に出た後でも解決する", () => {
    const b = pairBoard({ trumps: ["SK"], field: ["C2", "C3", "CK"] });
    arm(b.me, "CK", "C9");
    refresh(b.session);
    summon(b, LORD);
    const before = structuredClone(b.session.state);
    finish(b.session, "grave");
    expect([fieldOf(b.me), placeOf(b.me, "C9"), count(b.session, "nextGeneration")]).toEqual([["SK+CK"], "grave", 1]);
    expectSameCards(b.session, before);
  });

  it("2枚組の兵士が墓地へ移ると、再生も誘発する。J は表切札に戻る", () => {
    const b = pairBoard({ trumps: ["SK"], hand: ["CK"], field: ["C2", "C3", "HJ+D5"] }, { field: ["SJ+H6"] });
    summon(b, LORD);
    finish(b.session, "hand");
    expect([trumpsOf(b.me), trumpsOf(b.foe), count(b.session, "wallBreakerRevive"), count(b.session, "reanimatorRevive")]).toEqual([["HJ"], ["SJ"], 1, 1]);
  });

  it("相手の魔王と巨人も、兵士なので墓地へ移る。2枚とも移り、世代交代は2回", () => {
    const b = pairBoard({ trumps: ["SK"], hand: ["CK"], field: ["C2", "C3"] }, { field: ["HK+DK"] });
    summon(b, LORD);
    finish(b.session, "hand");
    expect([fieldOf(b.foe), resolved(b.session, "action.nextGeneration").map((r) => r.controller)]).toEqual([[], [b.foeKey, b.foeKey]]);
  });
});

describe("巨人召喚：装備兵の中の♢K だけを抜く（Q-008、#675）。残りは場に残り、何の兵士かを決め直す", () => {
  const armed = (cards: string[], more: Side = {}) => {
    const b = pairBoard({ trumps: ["HK"], field: ["C2", "C3", cards[0], ...(more.field ?? [])], hand: more.hand });
    cards.slice(1).forEach((c) => arm(b.me, cards[0], c));
    refresh(b.session);
    return b;
  };
  it.each([
    [["DK", "D5"], "D5", "一般兵", "character.soldier"],
    [["D5", "DK"], "D5", "一般兵", "character.soldier"],
    [["DK", "DQ"], "DQ", "英雄", "character.hero"],
    [["DA", "DK"], "DA", "エース", "character.ace"],
    [["D5", "DK", "D9"], "D5+D9", "装備兵", "character.armedSoldier"],
  ])("%s から♢K を抜くと、%s の%sになる", (cards, rest, kind, componentId) => {
    const b = armed(cards);
    const { unitId } = unitOf(b.me, "DK");
    summon(b, GIANT);
    const before = structuredClone(b.session.state);
    finish(b.session, "field");
    const left = b.me.field[0];
    expect([fieldOf(b.me), left.unitId, left.kind, left.componentId]).toEqual([[rest, "HK+DK"], unitId, kind, componentId]);
    expect(count(b.session, "nextGeneration")).toBe(0);
    expectSameCards(b.session, before);
  });

  it("残りの兵士は、向き、受けている効果、場に出たターンを、そのまま残す（U-01。もりくまの回答、2026-12-24）", () => {
    for (const state of ["charge", "drive"]) {
      const b = armed(["DK", "D5"]);
      const unit = unitOf(b.me, "DK");
      unit.state = state;
      fog(b.me, unit, 3, "H3");
      refresh(b.session);
      summon(b, GIANT);
      finish(b.session, "field");
      const left = unitOf(b.me, "D5");
      expect([left.state, sizeOf(b.session, left)]).toEqual([state, 8]);
      if (state === "charge") {
        // 前のターンからいたので、アタックできる
        act(b.session, { action: "action.attack" });
        passToChoice(b.session);
        expect(choices(b.session)).toEqual(["", "D5"]);
      }
    }
  });

  it.each([
    [["DA", "DK"], "DA"],
    [["D5", "DK", "DA"], "D5+DA"],
  ])("%s がこのターンに場に出ていても、残りの %s は、エースの速攻でアタックできる", (cards, rest) => {
    const b = armed(cards);
    const unit = unitOf(b.me, "DA");
    // 装備したエースの速攻（mountUnit が付ける）
    Object.assign(unit, { enteredTurn: b.session.state.turnCount, enteredFieldTurn: b.session.state.turnCount, turnEntered: b.session.state.turnCount, labels: [...unit.labels, "速攻"] });
    refresh(b.session);
    summon(b, GIANT);
    finish(b.session, "field");
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    expect(choices(b.session)).toEqual(["", rest]);
  });
});

describe("魔王・巨人は、アクションの対象にできない", () => {
  const withTargets = () => extraRules.actions.filter((a) => a.targets?.some((t) => resolveTargetType(t) === "unit"));

  it.each(BOSSES)("%s：ユニットを対象に取るどのアクションでも、だれからも、対象の条件に合わない", (_, { pair, id }) => {
    const { me } = pairBoard({ field: [pair, "S5", "-S6"] });
    const actions = withTargets().filter((a) => (a.targets![0] as any).condition?.componentType !== "trump");
    expect(actions.length).toBeGreaterThan(15);
    // 虚脱は、ドライブ状態のものだけが対象なので、どちらの向きでも確かめる
    const ok = (unit: any, action: any, playerKey: string) => ["charge", "drive"].some((state) =>
      evaluateUnitTargetCondition({ ...unit, state }, { ...action.targets[0].condition, matchSuitWithKey: undefined }, { components: extraRules.components, playerKey, unitOwnerKey: "p1", unitZone: "field", actionId: action.id }).isValid);
    for (const action of actions) {
      for (const playerKey of ["p1", "p2"]) expect([action.id, playerKey, ok(unitOf(me, pair.split("+")[0]), action, playerKey)]).toEqual([action.id, playerKey, false]);
      // 同じ条件で、ふつうの兵士か防壁なら、だれかが対象にできる（条件の試し方が正しいこと）
      expect([action.id, ["p1", "p2"].some((k) => ok(unitOf(me, "S5"), action, k) || ok(unitOf(me, "S6"), action, k))]).toEqual([action.id, true]);
    }
    expect(component(`character.${id}`).abilities).toContainEqual({ preventTargeting: {} });
  });

  it("選択肢にも出ない。相手の番でも、自分の番でも", () => {
    const hand = ["S5", "H5", "D5", "C5", "S9", "H9", "D9", "C9", "SA", "HA", "DA", "CA", "S2", "H2", "D2", "C2"];
    const b = pairBoard({ hand, field: ["SK+CK", "HK+DK", "S4", "-C10", "-H10", "-D10"], trumps: ["S7", "H7", "D8"] }, { hand, field: ["SK+CK", "HK+DK", "S4", "-C10", "-H10", "-D10"], trumps: ["S7", "H7", "D8"] });
    const bosses = [b.me, b.foe].flatMap((p) => p.field.filter((u: any) => u.cards.length === 2).map((u: any) => u.unitId));
    const targets = () => waiting(b.session).catalog.targetSelections.map((t) => t.targetUnitId).filter(Boolean);
    for (const player of [b.me, b.foe]) {
      const seen = targets();
      expect([seen.length > 0, seen.filter((id) => bosses.includes(id!))]).toEqual([true, []]);
      if (player === b.me) { play(b.session, b.me, "action.up", ["H5"]); pass(b.session); }
    }
    expect(bosses.length).toBe(4);
  });

  it("対象変更で、対象を魔王に変えることもできない", () => {
    const b = pairBoard({ hand: ["H5", "D2"], field: ["S4", "S6"] }, { hand: ["C7", "C8"], field: ["SK+CK", "HK+DK", "C9"] });
    play(b.session, b.me, "action.up", ["H5"], unitOf(b.me, "S4").unitId);
    pass(b.session);
    play(b.session, b.foe, "action.changeTarget", ["C7", "C8"]);
    passToChoice(b.session);
    const { catalog, patterns } = waiting(b.session);
    const wanted = ["C9", "S4", "S6"].map((c) => (unitOf(b.me, c) ?? unitOf(b.foe, c)).unitId);
    expect(patterns.map((p) => catalog.targetSelections[p.targetSelectionRef!].targetUnitId).sort()).toEqual(wanted.sort());
  });

  it("自分のアクションの対象にもできない。装備も、アップ・ダウン・ツイストも選べない。ふつうの兵士がいれば選べる", () => {
    const can = (id: string, ...more: string[]) => canPlay(pairBoard({ hand: ["S5", "C5", "H5", "D5", "CA"], field: ["SK+CK", "HK+DK", ...more] }).session, `action.${id}`);
    for (const id of ["up", "down", "twist"]) expect([id, can(id), can(id, "S4")]).toEqual([id, false, true]);
    // 装備のコスト BL を払う防壁を置く
    expect([can("mountSoldier", "-C10"), can("mountSoldier", "-C10", "S4")]).toEqual([false, true]);
  });

  it("対象ではないものは効く：キーユニット、アタッカー、ブロッカー、コスト S", () => {
    const b = pairBoard({ trumps: ["S2"], field: ["SK+CK", "C2"] }, { field: ["CQ"] });
    act(b.session, { action: "action.slash", unit: bossOf(b.me).unitId, target: unitOf(b.foe, "CQ").unitId });
    passAll(b.session);
    expect([bossOf(b.me).state, fieldOf(b.foe)]).toEqual(["drive", []]);
    const cost = pairBoard({ trumps: ["SK"], hand: ["CK"], field: ["HK+DK", "C2"] });
    summon(cost, LORD, ["HK+DK".split("+")[0], "C2"]);
    expect([fieldOf(cost.me), codes(cost.me.grave)]).toEqual([[], expect.arrayContaining(["HK", "DK", "C2"])]);
  });
});

describe("魔王の囁き：自分の場に「魔王」があり、自分がエンドアクションをリクエストした時に誘発する", () => {
  /** ライフの一番上から、この札を並べる（残りは下） */
  const topLife = (player: any, ...cards: string[]) => { const top = cards.map((c) => takeCard(player, c)); player.life.unshift(...top); };
  const lord = (life: string[], side: Side = {}, theirs: Side = {}) => {
    const b = pairBoard({ ...side, field: ["SK+CK", ...(side.field ?? [])] }, theirs);
    topLife(b.me, ...life);
    refresh(b.session);
    return b;
  };

  it("誘発魔法・誘発・即時・クイック", () => {
    const { type, request, cost, key } = definition("darkWhisper");
    expect([type, request, cost, key]).toEqual(["triggered", { trigger: "triggered", speed: "immediate", timing: "quick" }, undefined, undefined]);
  });

  it.each([["CJ"], ["DA"], ["HQ"], ["SA"], ["DK"], ["JJoker"]])("%s が出るまで墓地に移し、出たら手札に加える。エンドがステージに乗る前に終わる（Q-003）", (last) => {
    const b = lord(["S5", "H9", last, "D4"]);
    const [life, grave] = [b.me.life.length, b.me.grave.length];
    act(b.session, { action: "action.end" });
    expect([codes(b.me.hand), b.me.life.length, b.me.grave.length, codes(b.me.life)[0]]).toEqual([[last], life - 3, grave + 2, "D4"]);
    // 1枚ずつ移すので、後から移したほうが一番上（世代交代と同じ。資料の6章）
    expect([graveTop(b.me), count(b.session, "darkWhisper"), stage(b.session)]).toEqual(["H9", 1, ["end"]]);
  });

  it("一番上がすぐ出れば、墓地には何も移らない。場から墓地ではないので、世代交代は誘発しない", () => {
    const b = lord(["HK", "S5"]);
    const grave = b.me.grave.length;
    act(b.session, { action: "action.end" });
    expect([codes(b.me.hand), b.me.grave.length, count(b.session, "nextGeneration")]).toEqual([["HK"], grave, 0]);
  });

  it("手札に加えてから、エンドの効果で7枚にそろえる", () => {
    const hand = ["C2", "C3", "C4", "C5", "C6", "C7", "C8"];
    const b = lord(["HK"], { hand });
    act(b.session, { action: "action.end" });
    expect(b.me.hand.length).toBe(8);
    passToChoice(b.session);
    expect([(waiting(b.session).source as any).effectStepId, choices(b.session).length]).toEqual(["selectDiscardCards", 8]);
    choose(b.session, "C2");
    expect([b.me.hand.length, codes(b.me.hand)]).toEqual([7, [...hand.slice(1), "HK"]]);
  });

  it("ライフがなくなるまで出なければ、全部が墓地に移り、そこで負ける。エンドは解決しない", () => {
    const b = lord([]);
    const low = b.me.life.filter((c: any) => !["A", "J", "Q", "K", "Joker"].includes(c.rank));
    b.me.pack.cards.push(...b.me.life.filter((c: any) => !low.includes(c)));
    b.me.life = low;
    act(b.session, { action: "action.end" });
    const step = b.session.advance();
    expect([step.type, (step as any).result.winner, b.me.life.length, b.me.hand.length, count(b.session, "end")]).toEqual(["FINISHED", b.foeKey, 0, 0, 0]);
  });

  it("最後の1枚が当たりでも、ライフは0枚になるので負ける", () => {
    const b = lord([]);
    b.me.pack.cards.push(...b.me.life);
    b.me.life = [b.me.pack.cards.splice(b.me.pack.cards.findIndex((c: any) => c.rank === "J"), 1)[0]];
    act(b.session, { action: "action.end" });
    expect([b.session.advance().type, b.me.hand.length]).toEqual(["FINISHED", 1]);
  });

  it("誘発しない：魔王が切札のまま、相手の場の魔王、相手のエンド、エンドのほかのリクエスト", () => {
    const trump = pairBoard({ trumps: ["SK"] });
    act(trump.session, { action: "action.end" });
    const foes = pairBoard({}, { field: ["SK+CK"] });
    act(foes.session, { action: "action.end" });
    expect([trump, foes].map((b) => count(b.session, "darkWhisper"))).toEqual([0, 0]);
    const mine = lord(["HK"]);
    act(mine.session, { action: "action.attack" });
    expect(count(mine.session, "darkWhisper")).toBe(0);
    passAll(mine.session);
    toFoesTurn(mine);
    const before = count(mine.session, "darkWhisper");
    if (canPlay(mine.session, "action.end")) act(mine.session, { action: "action.end" });
    expect([before, count(mine.session, "darkWhisper")]).toEqual([1, 1]);
  });

  it("魔王がドライブ状態でも誘発する", () => {
    const b = lord(["HK"]);
    bossOf(b.me).state = "drive";
    refresh(b.session);
    act(b.session, { action: "action.end" });
    expect(count(b.session, "darkWhisper")).toBe(1);
  });

  it("充足（♢9）と両方誘発しても、どちらもエンドより先に終わる", () => {
    const b = lord(["HK"], { trumps: ["D9"] });
    bossOf(b.me).state = "drive";
    refresh(b.session);
    act(b.session, { action: "action.end" });
    submit(b.session, 0); // どちらを先にするかを選ぶ（[5-D-2]）
    expect([count(b.session, "darkWhisper"), count(b.session, "satisfaction"), bossOf(b.me).state, stage(b.session)]).toEqual([1, 1, "charge", ["end"]]);
  });
});

describe("巨人：自分のターンに可能な限りアタックアクションをリクエストし、巨人がチャージ状態の場合、アタッカーに指定する", () => {
  const canEnd = (session: GameSession) => canPlay(session, "action.end");

  it("前のターンからいるチャージ状態の巨人がいる間は、アタックをリクエストするまで、エンドをリクエストできない", () => {
    const b = pairBoard({ field: ["HK+DK"] });
    expect([canEnd(b.session), canPlay(b.session, "action.attack")]).toEqual([false, true]);
    act(b.session, { action: "action.attack" });
    passAll(b.session);
    expect([bossOf(b.me).state, canEnd(b.session)]).toEqual(["drive", true]);
  });

  it("選択肢の外から送っても、エンドのリクエストは断る", () => {
    const b = pairBoard({ field: ["HK+DK"] });
    const context: any = { state: b.session.state, playerKey: b.myKey, actions: extraRules.actions, components: extraRules.components };
    expect(() => new ActionRequestValidator().validateActionRequest(definition("end"), context)).toThrow(ValidationError);
    expect(() => new ActionRequestValidator().validateActionRequest(definition("attack"), context)).not.toThrow();
  });

  it("ターンの最初でなくてよい。ほかのアクションは、先にできる（Q-013）", () => {
    const b = pairBoard({ field: ["HK+DK", "-C10"], hand: ["S5", "D4"] });
    expect(["setBulwark", "summonSoldier"].map((id) => canPlay(b.session, `action.${id}`))).toEqual([true, true]);
    play(b.session, b.me, "action.setBulwark");
    passAll(b.session);
    expect([canEnd(b.session), canPlay(b.session, "action.attack")]).toEqual([false, true]);
  });

  it("アタックでは、巨人を必ずアタッカーに入れる。ほかの兵士は、入れても入れなくてもよい", () => {
    const b = pairBoard({ field: ["S5", "HK+DK", "S9"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    expect([choices(b.session).sort(), (waiting(b.session).source as any).requiredUnitIds]).toEqual([["HK+DK", "HK+DK S9", "S5 HK+DK", "S5 HK+DK S9"].sort(), [bossOf(b.me).unitId]]);
  });

  it("ほかの兵士がアタックできるかは、関係ない。巨人がアタックできないなら、ほかの兵士だけのアタックも、0体も選べる", () => {
    const b = pairBoard({ field: ["S5", "HK+DK"] });
    bossOf(b.me).state = "drive";
    refresh(b.session);
    expect(canEnd(b.session)).toBe(true);
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    expect([choices(b.session), (waiting(b.session).source as any).requiredUnitIds]).toEqual([["", "S5"], undefined]);
  });

  it("ドライブ状態のときと、召喚したターンは、アタックしなくてよい（Q-013）。エンドできる", () => {
    const b = start(GIANT, "hand");
    finish(b.session, "hand");
    expect([bossOf(b.me).state, canEnd(b.session)]).toEqual(["charge", true]);
    act(b.session, { action: "action.end" });
    passAll(b.session);
    expect(b.session.state.turnPlayer).toBe(b.foeKey);
  });

  it("ドライブ状態だった巨人が、同じターンの中でチャージ状態になったら、アタックが要る", () => {
    const b = pairBoard({ field: ["HK+DK", "-C10"], trumps: ["D9"] });
    bossOf(b.me).state = "drive";
    refresh(b.session);
    expect(canEnd(b.session)).toBe(true);
    act(b.session, { action: "action.rest" });
    passAll(b.session);
    expect([bossOf(b.me).state, canEnd(b.session)]).toEqual(["charge", false]);
  });

  it("アタックをリクエストした後で巨人がドライブ状態になったら、アタッカーに入れなくてよい", () => {
    const b = pairBoard({ field: ["HK+DK", "S5"] });
    act(b.session, { action: "action.attack" });
    bossOf(b.me).state = "drive";
    refresh(b.session);
    passToChoice(b.session);
    expect(choices(b.session)).toEqual(["", "S5"]);
  });

  it("アタックの後で、もう一度チャージ状態になっても、アタックは1ターンに1回なので、もう一度はしない。エンドできる（追撃のアタックもあるときは、extraPursuit.test.ts。#671）", () => {
    const b = pairBoard({ field: ["HK+DK", "-C10"], trumps: ["D9"] });
    act(b.session, { action: "action.attack" });
    passAll(b.session);
    act(b.session, { action: "action.rest" });
    passAll(b.session);
    expect([bossOf(b.me).state, canPlay(b.session, "action.attack"), canEnd(b.session)]).toEqual(["charge", false, true]);
  });

  it("相手の場の巨人は、自分のエンドに関係ない。相手のターンが来ると、相手はアタックが要る", () => {
    const b = pairBoard({}, { field: ["HK+DK"] });
    expect(canEnd(b.session)).toBe(true);
    toFoesTurn(b);
    expect([b.session.state.turnPlayer, canEnd(b.session)]).toEqual([b.foeKey, false]);
  });

  it("エンドを選べない理由（どのアクションが先に要るか、どのユニットのためか）を、依頼に付ける。ほかのときは付けない", () => {
    const b = pairBoard({ field: ["HK+DK"] });
    expect((waiting(b.session).source as any).requiredFirst).toEqual([{ actionId: "action.attack", before: "action.end", unitIds: [bossOf(b.me).unitId] }]);
    act(b.session, { action: "action.attack" });
    expect(waiting(b.session).source).toEqual({ type: "ACTION_REQUEST", playerId: b.myKey });
    passAll(b.session);
    expect(waiting(b.session).source).toEqual({ type: "ACTION_REQUEST", playerId: b.myKey });
  });

  it("必ず選ぶのは、アタックのアタッカーのときだけ。ほかのアクションの選択や、アタックの中のほかの選択では、選ばなくてよい", () => {
    const { me } = pairBoard({ field: ["HK+DK", "S5"] });
    const picked = (action: string | undefined, selection: string) => pickRequiredUnits(me.field, action, selection, extraRules.components).map(name);
    expect([picked("action.attack", "attackers"), picked("action.drain", "attackers"), picked("action.attack", "others"), picked(undefined, "attackers")]).toEqual([["HK+DK"], [], [], []]);
  });

  it("魔王には、この決まりはない", () => {
    expect(canEnd(pairBoard({ field: ["SK+CK"] }).session)).toBe(true);
  });
});

describe("巨人：「ダメージ判定」にてブロッカーが防壁の場合、条件に該当してもこの巨人は墓地に移されない", () => {
  /** 前のターンからいるユニットでアタックし、相手の1体でブロックして、ダメージ判定まで進める */
  const fight = (attacker: string, blocker: string) => {
    const b = pairBoard({ field: [attacker] }, { field: [blocker] });
    const wall = unitOf(b.foe, blocker.replace("-", "").split("+")[0]).unitId;
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    choose(b.session, attacker);
    passAll(b.session, (request) => {
      if (!request.blockAssignmentStream && request.source.type !== "ZONE_TOP_SELECTION") return request.patterns.findIndex((p) => request.catalog.effectSelections[p.effectSelectionRef!]?.assignments?.some((a: any) => a.selectedUnitIds.includes(wall)));
      for (let i = 0; i < (request.blockAssignmentStream?.patternCount ?? 0); i++) {
        if (request.blockAssignmentStream!.instantiatePatternAt(i)?.effectSelection.assignments?.some((a: any) => a.selectedUnitIds.length > 0)) return i;
      }
      return 0;
    });
    return b;
  };
  it("数字の合う防壁（K）にブロックされても、巨人は場に残る。防壁は墓地へ移る", () => {
    const b = fight("HK+DK", "-SK");
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual([["HK+DK"], []]);
  });
  it("魔王は、数字の合う防壁にブロックされると、2枚とも墓地へ移る", () => {
    const b = fight("SK+CK", "-HK");
    expect([fieldOf(b.me), codes(b.me.grave)]).toEqual([[], expect.arrayContaining(["SK", "CK"])]);
  });
  it("兵士にブロックされたときは、26で比べる。同じサイズなら、巨人も2枚とも墓地へ移る", () => {
    const b = fight("HK+DK", "SK+CK");
    expect([fieldOf(b.me), fieldOf(b.foe), codes(b.me.grave), codes(b.foe.grave)]).toEqual([[], [], expect.arrayContaining(["HK", "DK"]), expect.arrayContaining(["SK", "CK"])]);
  });
});

describe("2枚で1体：ほかの場所へ移るときは2枚一緒、防壁になるときは2体", () => {
  const both = BOSSES.map(([title, { pair }]) => [title, pair] as const);
  const check = (b: Board, run: () => void) => { const before = structuredClone(b.session.state); run(); expectSameCards(b.session, before); };

  it.each(both)("%s：リセットで、2枚とも墓地へ移る。一番上は持ち主が決め、世代交代は2回誘発する", (_, pair) => {
    const b = pairBoard({ trumps: ["C8"], hand: ["C5"], field: ["-C10", "-S10"] }, { field: [pair] });
    check(b, () => {
      act(b.session, { action: "action.reset" });
      passToChoice(b.session);
      settle(b.session);
    });
    expect([fieldOf(b.foe), resolved(b.session, "action.nextGeneration").filter((r) => r.controller === b.foeKey).length]).toEqual([[], 2]);
  });

  it.each(both)("%s：内乱・スラッシュ・薙払のように、だれかが選んで墓地へ移すときも、2枚一緒", (_, pair) => {
    const b = pairBoard({ field: ["CJ+S5"] }, { field: [pair] });
    check(b, () => {
      act(b.session, { action: "action.knightSweep" });
      passToChoice(b.session);
      choose(b.session, pair);
      settle(b.session);
    });
    expect([fieldOf(b.foe), codes(b.foe.grave)]).toEqual([[], expect.arrayContaining(pair.split("+"))]);
  });

  it.each(both)("%s：救済（サイズが7以上の全ての兵士）で、2枚ともライフの一番上に移る。順はオーナーが決め、世代交代は誘発しない", (_, pair) => {
    const b = pairBoard({ trumps: ["H8"], hand: ["H7"] }, { field: [pair] });
    const [first, second] = pair.split("+");
    check(b, () => {
      play(b.session, b.me, "action.salvation", ["H7"]);
      passToChoice(b.session);
      expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.foeKey, [first, second]]);
      choose(b.session, second);
      settle(b.session);
    });
    expect([fieldOf(b.foe), codes(b.foe.life).slice(0, 2), count(b.session, "nextGeneration")]).toEqual([[], [second, first], 0]);
  });

  it.each(both)("%s：ドレインで、2枚ともライフの一番下に移る", (_, pair) => {
    const b = pairBoard({ trumps: ["S3"], field: [pair] });
    const [first, second] = pair.split("+");
    check(b, () => {
      act(b.session, { action: "action.drain" });
      passToChoice(b.session);
      choose(b.session, pair);
      choose(b.session, first);
      settle(b.session);
    });
    expect([fieldOf(b.me), codes(b.me.life).slice(-2).sort()]).toEqual([[], [first, second].sort()]);
  });

  it("魔王をキーユニットにしたスイッチで、2枚とも手札に戻り、手札の札と入れ替わる（魔王は♣の兵士でもある）", () => {
    const b = pairBoard({ trumps: ["C4"], field: ["SK+CK"], hand: ["D9"] });
    check(b, () => {
      act(b.session, { action: "action.switch", unit: bossOf(b.me).unitId });
      choose(b.session, "D9");
      settle(b.session);
    });
    expect([fieldOf(b.me), codes(b.me.hand).sort()]).toEqual([["D9"], ["CK", "SK"]]);
  });

  it.each(both)("%s：瞬殺で選ぶと、サイズ26と数え、2枚とも墓地へ移る", (_, pair) => {
    const b = pairBoard({ trumps: ["S7"], field: [pair], hand: ["S9", "H4"] }, { field: ["CQ"] });
    arm(b.foe, "CQ", "CJ");
    refresh(b.session);
    check(b, () => {
      play(b.session, b.me, "action.instantKill", [], unitOf(b.foe, "CQ").unitId);
      passToChoice(b.session);
      choose(b.session, pair);
      settle(b.session);
    });
    expect([fieldOf(b.me), codes(b.me.grave), fieldOf(b.foe)]).toEqual([[], expect.arrayContaining(pair.split("+")), []]);
  });

  it.each(both)("%s：幻影で、1枚ずつ2体の防壁になる。番号と順番も決められる", (_, pair) => {
    const b = pairBoard({ trumps: ["H7"], field: [pair, "-C5"] });
    // 巨人は、アタックできる間はエンドを選べないので、ドライブ状態にしておく
    bossOf(b.me).state = "drive";
    refresh(b.session);
    check(b, () => {
      act(b.session, { action: "action.end" });
      for (let i = 0; i < 30 && b.me.field.some((u: any) => u.face !== "down"); i++) {
        const request = waiting(b.session);
        submit(b.session, request.source.type === "ACTION_REQUEST" ? request.patterns.findIndex((p) => p.kind === "PASS") : request.patterns.length - 1);
      }
    });
    expect(b.me.field.map((u: any) => [name(u), u.kind, u.face, u.state]).sort()).toEqual([["C5", "防壁", "down", "charge"], ...pair.split("+").map((c) => [c, "防壁", "down", "charge"])].sort());
  });

  it("防壁になった K は、もう魔王・巨人ではない。対象にでき、巨人のアタックの決まりもなくなる", () => {
    const b = pairBoard({ hand: ["D5", "D6"], field: ["-HK", "-DK"] });
    expect([canPlay(b.session, "action.twist"), canPlay(b.session, "action.end")]).toEqual([true, true]);
  });

  it("革命のときは、大きいほうが墓地へ移る。魔王は♠5に負け、差の21のダメージは魔王の側が受ける", () => {
    const b = pairBoard({ trumps: ["SA"], field: ["S5"] }, { field: ["SK+CK"] });
    const life = b.foe.life.length;
    check(b, () => {
      act(b.session, { action: "action.attack" });
      passToChoice(b.session);
      choose(b.session, "S5");
      passAll(b.session, (request) => {
        for (let i = 0; i < (request.blockAssignmentStream?.patternCount ?? 0); i++) {
          if (request.blockAssignmentStream!.instantiatePatternAt(i)?.effectSelection.assignments?.some((a: any) => a.selectedUnitIds.length > 0)) return i;
        }
        const at = request.patterns.findIndex((p) => request.catalog.effectSelections[p.effectSelectionRef!]?.assignments?.some((a: any) => a.selectedUnitIds.length > 0));
        return at < 0 ? 0 : at;
      });
    });
    expect([fieldOf(b.me), fieldOf(b.foe), life - b.foe.life.length >= 21]).toEqual([["S5"], [], true]);
  });
});
