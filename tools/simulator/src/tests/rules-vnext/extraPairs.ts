/** 切札の J とキーカードの2枚でできる兵士（#746）の盤面を作る、試験だけの部品 */
import { expect } from "vitest";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { GameSession } from "../../engine/session/GameSession";
import { buildFieldUnitFromComponent } from "../../engine/rules/commandHandlers";
import { resolveComponentForUnit } from "../../engine/rules/characterUtils";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import { Board, board, code, codes, name, pass, putTrump, refresh, Side, submit, takeCard, waiting } from "./extraGame";

const catalog = loadRegulationCatalogForBrowser();
const extra = catalog.frames.get("extra")!;
const strategistActions = ["summonStrategist", "quickSummonStrategist", "strategistPredict", "strategistRevive"].map((id) => `action.${id}`);

/**
 * ♢J（策士）も使えるエクストラ。カウンター策士召喚の文（#673）を待っているので、まだフレームには入っていない。
 * 入れた後は、extraRules を使えばよい。
 */
export const strategistFrame = { ...extra, actions: [...extra.actions!, ...strategistActions], components: [...extra.components!, "character.strategist", "trump.dJ"] };
export const strategistRules = RegulationRulePackageSelector.selectRulePackage(
  loadRulePackageForBrowser(), catalog.formats.get("mast")!, catalog.regulations.get("mast-extra")!, strategistFrame
);

/** 切札の札、兵士の種類、キーカードにできる札とできない札、2つのスート、アクション */
export const PAIRS = [
  { title: "リアニメーター", trump: "SJ", id: "reanimator", key: "H5", wrongKeys: ["HA", "HJ", "S5", "D5"], suits: ["S", "H"], summon: "summonReanimator", quick: "quickSummonReanimator", revive: "reanimatorRevive" },
  { title: "破砕士", trump: "HJ", id: "wallBreaker", key: "D5", wrongKeys: ["DA", "DJ", "H5", "C5"], suits: ["H", "D"], summon: "summonWallBreaker", quick: "quickSummonWallBreaker", revive: "wallBreakerRevive" },
  { title: "策士", trump: "DJ", id: "strategist", key: "C5", wrongKeys: ["CA", "CJ", "D5", "S5"], suits: ["D", "C"], summon: "summonStrategist", quick: "quickSummonStrategist", revive: "strategistRevive" },
  { title: "騎士", trump: "CJ", id: "knight", key: "S5", wrongKeys: ["SA", "SJ", "C5", "H5"], suits: ["C", "S"], summon: "summonKnight", quick: "quickSummonKnight", revive: "knightRevive" },
] as const;

/** 2枚組の兵士を場に置く。例: "SJ+H5"。前のターンからいたことにする */
export function putPair(player: any, spec: string, unitId: string, components = strategistRules.components): any {
  const cards = spec.split("+").map((c) => takeCard(player, c));
  const { id } = resolveComponentForUnit({ cards, face: "up", zone: "field", componentType: "character", components });
  const unit = { ...buildFieldUnitFromComponent({ unitId, componentId: id, playerKey: player.name, face: "up", components, turnCount: 0 }), cards };
  player.field.push(unit);
  return unit;
}

/** board と同じ。♢J も使え、場に "SJ+H5" のように2枚組の兵士も置ける */
export function pairBoard(mine: Side, theirs: Side = {}): Board {
  const isPair = (spec: string) => spec.includes("+");
  const plain = (side: Side): Side => ({ hand: side.hand, field: side.field?.filter((s) => !isPair(s)) });
  const base = board(plain(mine), plain(theirs));
  const { state, matchId, matchSeed } = base.session;
  const session = new GameSession(state, strategistRules, { matchId, matchSeed });
  const [me, foe] = [base.myKey, base.foeKey].map((key) => session.state.players[key]);
  for (const [player, side] of [[me, mine], [foe, theirs]] as const) {
    (side.field ?? []).filter(isPair).forEach((spec) => putPair(player, spec, `test-pair-${player.name}-${spec}`));
    // 書いた順に並べる
    player.field.sort((a: any, b: any) => orderIn(side, a) - orderIn(side, b));
    (side.trumps ?? []).forEach((spec) => putTrump(player, spec));
  }
  refresh(session);
  return { ...base, session, me, foe };
}
const orderIn = (side: Side, unit: any) => (side.field ?? []).findIndex((spec) => spec.replace("-", "") === name(unit));

export const pairSaveAndLoad = (session: GameSession): GameSession =>
  GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), strategistRules);

export const trumpsOf = (player: any): string[] => player.trumps.map((t: any) => `${t.face === "down" ? "-" : ""}${codes(t.cards)}`);
export const stage = (session: GameSession): string[] => session.state.stage.requests.map((r: any) => r.actionId.replace("action.", ""));
export const graveTop = (player: any): string | undefined => {
  const card = player.grave.flatMap((e: any) => e.cards ?? [e]).find((c: any) => c.id === player.graveTopCardId);
  return card && code(card);
};

/** 今の依頼の選択肢を、札の名前で書いたもの（ユニット、墓地と手札の札、並べている順）。選択肢の言葉はそのまま */
export const choices = (session: GameSession): string[] => {
  const { source, catalog: options, patterns } = waiting(session);
  expect(source.type).not.toBe("ACTION_REQUEST");
  const players = Object.values<any>(session.state.players);
  const cards = players.flatMap((p) => [...p.field, ...p.grave, ...p.hand].flatMap((e: any) => e.cards ?? [e]));
  // 相手の伏せたユニットは、見せる名前（hidden-p2-field-0）のままにする
  const names = new Map<string, string>([...cards.map((c: any) => [c.id, code(c)] as const), ...players.flatMap((p) => p.field.map((u: any) => [u.unitId, name(u)] as const))]);
  return patterns.map((p) => (p.orderSelectionRef !== undefined ? options.orderSelections![p.orderSelectionRef].orderedIds : options.effectSelections[p.effectSelectionRef!].selectedValues!).map((id) => names.get(id) ?? id).join(" "));
};
export const choose = (session: GameSession, want: string): void => {
  const index = choices(session).indexOf(want);
  if (index < 0) throw new Error(`選べない: ${want}（${choices(session).join(" / ")}）`);
  submit(session, index);
};
/** 2人がパスして、ステージの一番上が解決し始めるまで進める（効果の途中の選択で止まる） */
export const passToChoice = (session: GameSession): void => {
  while (waiting(session).source.type === "ACTION_REQUEST" && session.state.stage.requests.length > 0) pass(session);
};

/** 全部の置き場と、ステージのキーカードの札 */
const allCards = (state: any): string[] => [...Object.values<any>(state.players).flatMap((p) => [...iterateZoneCards(p)].map(({ card }) => card)), ...state.stage.requests.flatMap((r: any) => r.keyCards ?? [])].map((c) => c.id).sort();
export const expectSameCards = (session: GameSession, before: any) => expect(allCards(session.state)).toEqual(allCards(before));
