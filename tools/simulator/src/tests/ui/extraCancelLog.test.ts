/** リクエストを無効にする切札（相殺・休戦・悪あがき）と、カウンター策士召喚の記録と知らせが、本当に起きたことと合うか（#757） */
import { describe, expect, it } from "vitest";
import { act, Board, pass, play, refresh, setGrave, settle, Side, submit, waiting } from "../rules-vnext/extraGame";
import { choose, pairBoard, stage } from "../rules-vnext/extraPairs";
import { record } from "./gameLogSupport";

/** me が action をリクエストして、foe の番にしたところ */
const start = (mine: Side, theirs: Side, action: string, keys: string[], prepare: (b: Board) => void = () => {}) => {
  const b = pairBoard(mine, theirs);
  setGrave(b.me);
  setGrave(b.foe);
  prepare(b);
  refresh(b.session);
  play(b.session, b.me, `action.${action}`, keys);
  pass(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
const resolveTop = ({ session }: Board, id: string) => { while (stage(session).at(-1) === id && waiting(session).source.type === "ACTION_REQUEST") pass(session); };
/** 3通りの見る人（2人とも、p1、p2）で同じ行。払ったコストの行と、持ち主にだけ正確に出る残りライフは省く */
const same = (log: ReturnType<typeof record>) => {
  const [both, p1, p2] = [log.both, log.p1, log.p2].map((l) => l.filter((m) => !m.startsWith("[COST]")).map((m) => m.replace(/ \(残りライフ: .*\)$/, "")));
  expect([p1, p2]).toEqual([both, both]);
  return both;
};
const flashes = (log: ReturnType<typeof record>) => log.flashes.map((f) => [f.detailBadge, f.mainText, f.subText]);
const upAsked = (theirs: Side, mine: Side = {}) => start({ field: ["S5"], hand: ["H3", "C2"], ...mine }, theirs, "up", ["H3"]);

describe("相殺", () => {
  it("受けたダメージ、無効になったリクエスト、解決を、起きた順に書く", () => {
    const { session, foe, log, names } = upAsked({ trumps: ["D4"], hand: ["C9"] });
    play(session, foe, "action.reckoning");
    settle(session);
    expect(same(log)).toEqual([
      `[DAMAGE] 「相殺」で ${names.foe} に 3 ダメージ！`,
      `[CANCELLED] ${names.me} の「アップ」が無効化されました`,
      `[RESOLVE] 「相殺」が解決されました (発動者: ${names.foe}、対象: ${names.me} の「アップ」)`,
    ]);
    expect(flashes(log)).toContainEqual(["CANCELLED", `${names.foe}「相殺」`, `→ ${names.me}の「アップ」無効化`]);
  });

  it("Joker（0点）なら、ダメージの行はない。不発とも書かない", () => {
    const { session, foe, log, names } = start({ field: ["-D7"], hand: ["JJoker", "C2"] }, { trumps: ["D4"], hand: ["C9"] }, "summonMagician", ["JJoker"]);
    play(session, foe, "action.reckoning");
    expect(same(log)).toEqual([
      `[CANCELLED] ${names.me} の「魔術士召喚」が無効化されました`,
      `[RESOLVE] 「相殺」が解決されました (発動者: ${names.foe}、対象: ${names.me} の「魔術士召喚」)`,
    ]);
  });
});

describe("休戦", () => {
  it("無効 → ♡4 が裏 → チャージ状態、の順に書く（公式の文の 1・2・3 の順）", () => {
    const { session, foe, log, names } = start({ field: ["S5"] }, { trumps: ["H4"], field: ["C7", "-C8"] }, "attack", [], (b) => b.foe.field.forEach((u: any) => (u.state = "drive")));
    play(session, foe, "action.retreat");
    expect(same(log)).toEqual([
      `[CANCELLED] ${names.me} の「アタック」が無効化されました`,
      `[切札] ${names.foe} の 休戦 ♡4 が裏になりました`,
      `[STATE] ${names.foe} の 一般兵 ♣7 が drive → charge に切り替わりました`,
      `[STATE] ${names.foe} の 防壁① が drive → charge に切り替わりました`,
      `[RESOLVE] 「休戦」が解決されました (発動者: ${names.foe}、対象: ${names.me} の「アタック」)`,
    ]);
  });
});

describe("悪あがき", () => {
  it("2枚以上捨てたときは、枚数だけを書く。札の名前は、捨てた人だけに出る（墓地で相手に見えるのは、一番上の1枚だけ）", () => {
    const { session, foe, foeKey, myKey, log, names } = upAsked({ trumps: ["C10"], hand: ["C9", "D9"] });
    play(session, foe, "action.lastDitch");
    settle(session);
    const discard = `[STATE] ${names.foe} が手札を2枚捨てました`;
    for (const l of [log.both, log[myKey]]) expect(l).toEqual([
      `[CANCELLED] ${names.me} の「アップ」が無効化されました`,
      discard,
      `[RESOLVE] 「悪あがき」が解決されました (発動者: ${names.foe}、対象: ${names.me} の「アップ」)`,
    ]);
    expect(log[foeKey][1]).toMatch(new RegExp(`^\\${discard}（(♣9, ♢9|♢9, ♣9)）$`));
    expect(JSON.stringify([log.both, log[myKey], log.flashes])).not.toMatch(/♣9|♢9/);
  });

  it("手札がないときは、♣10 が墓地へ行ったことを書く", () => {
    const { session, foe, log, names } = upAsked({ trumps: ["C10"], hand: [] });
    play(session, foe, "action.lastDitch");
    expect(same(log)).toEqual([
      `[CANCELLED] ${names.me} の「アップ」が無効化されました`,
      `[切札] ${names.foe} の 悪あがき ♣10 が墓地へ送られました`,
      `[RESOLVE] 「悪あがき」が解決されました (発動者: ${names.foe}、対象: ${names.me} の「アップ」)`,
    ]);
  });
});

describe("カウンター策士召喚", () => {
  const theirs: Side = { trumps: ["DJ"], hand: ["C5", "D9"] };
  const summoned = (names: { foe: string }) => `[STATE] ${names.foe} の 策士 ♢J+♣5 が、切札とキーカードを合わせて場に出ました`;

  it("無効にしたリクエストと、場に出た策士を、起きた順に書く", () => {
    const b = upAsked(theirs);
    play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
    resolveTop(b, "counterSummonStrategist");
    expect(same(b.log)).toEqual([
      `[CANCELLED] ${b.names.me} の「アップ」が無効化されました`,
      summoned(b.names),
      `[RESOLVE] 「カウンター策士召喚」が解決されました (発動者: ${b.names.foe})`,
    ]);
  });

  it("2枚のキーカードの一番上を選ぶ間が入っても、同じように書く", () => {
    const b = start({ field: ["-D7", "-D8"], hand: ["S2", "S3"] }, theirs, "swordRain", ["S2", "S3"]);
    play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
    resolveTop(b, "counterSummonStrategist");
    choose(b.session, "S3");
    expect(same(b.log)).toEqual([
      `[CANCELLED] ${b.names.me} の「剣の雨」が無効化されました`,
      summoned(b.names),
      `[RESOLVE] 「カウンター策士召喚」が解決されました (発動者: ${b.names.foe})`,
    ]);
  });

  it("当てはまるリクエストがなければ、無効の行はなく、策士が出たことだけを書く", () => {
    const b = start({ field: ["S5"], hand: ["H6", "C2"] }, theirs, "up", ["H6"]);
    play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
    resolveTop(b, "counterSummonStrategist");
    expect(same(b.log).filter((m) => !m.startsWith("[STAGE]"))).toEqual([summoned(b.names), `[RESOLVE] 「カウンター策士召喚」が解決されました (発動者: ${b.names.foe})`]);
  });

  it("解決する前に♢Jが裏になったら、理由を書いて、不発の知らせを出す", () => {
    const b = upAsked(theirs);
    play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
    b.foe.trumps[0].face = "down";
    refresh(b.session);
    resolveTop(b, "counterSummonStrategist");
    expect(same(b.log)).toContain(`[RESOLVE] 「カウンター策士召喚」は切札が裏になり、効果を発揮せずに解決されました (発動者: ${b.names.foe})`);
    expect(b.log.flashes.map((f) => f.detailBadge)).toEqual(["不発"]);
  });
});

it("どの行にも、コンポーネントやアクションの id は出ない", () => {
  const b = pairBoard({ field: ["S5"], hand: ["H3", "H4", "C2", "C3"] }, { trumps: ["DJ"], hand: ["C5", "D9"] });
  const log = record(b.session);
  const ids = b.me.hand.map((c: any) => c.id);
  for (const i of [0, 1]) act(b.session, { action: "action.up", key: ids[i], discard: ids[i + 2] });
  pass(b.session);
  play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
  resolveTop(b, "counterSummonStrategist");
  submit(b.session, 1);
  settle(b.session);
  expect(JSON.stringify([log.both, log.p1, log.p2, log.flashes.map((f) => [f.mainText, f.subText])])).not.toMatch(/action\.|trump\.|character\.|undefined|req-/);
});
