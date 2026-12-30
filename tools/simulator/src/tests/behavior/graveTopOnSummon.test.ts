/** 召喚で、墓地の一番上でないカードを取り出したときの、一番上の選び直し（#738）。公式の文は source/common/common-etc.rst の「墓地の一番上のカードの扱い」 */
import { describe, expect, it } from "vitest";
import { act, Board, codes, fieldOf, play, refresh, setGrave, waiting } from "../rules-vnext/extraGame";
import { choices, choose, graveTop, pairBoard, passToChoice, trumpsOf } from "../rules-vnext/extraPairs";

/** 今、何を聞かれているか */
const asked = ({ session }: Board) => {
  const { source } = waiting(session);
  return source.type === "ZONE_TOP_SELECTION" ? `${source.type}/${source.reason}` : source.type;
};

describe.each([
  { title: "魔王召喚", action: "action.summonDarkLord", trump: "SK", partner: "CK" },
  { title: "巨人召喚", action: "action.summonGiant", trump: "HK", partner: "DK" },
])("$title：あわせる K が、墓地の一番上でない所にある", ({ action, trump, partner }) => {
  /** コスト SS で ♣2 と ♣3 を墓地へ移し（一番上は ♣2）、墓地を見て K を見つけるところまで */
  const findInGrave = () => {
    const b = pairBoard({ trumps: [trump], field: ["C2", "C3"] });
    setGrave(b.me, "S9", partner, "D4");
    refresh(b.session);
    act(b.session, { action });
    choose(b.session, "C2");
    passToChoice(b.session);
    choose(b.session, "grave");
    return b;
  };

  it("K を取り出した後、残ったカード全部から一番上を選べる。先頭は、今の一番上。選んだカードが、召喚の後も一番上にある", () => {
    const b = findInGrave();
    expect([asked(b), waiting(b.session).playerId, choices(b.session)[0], [...choices(b.session)].sort()]).toEqual(["ZONE_TOP_SELECTION/CARD_REMOVED", b.myKey, "C2", ["C2", "C3", "D4", "S9"]]);
    choose(b.session, "D4");
    expect([asked(b), fieldOf(b.me), trumpsOf(b.me), graveTop(b.me)]).toEqual(["ACTION_REQUEST", [`${trump}+${partner}`], [], "D4"]);
  });

  it("選び直さなければ、一番上は、そのまま", () => {
    const b = findInGrave();
    choose(b.session, "C2");
    expect([asked(b), fieldOf(b.me), graveTop(b.me)]).toEqual(["ACTION_REQUEST", [`${trump}+${partner}`], "C2"]);
  });
});

describe.each([
  { title: "リアニメーター召喚", action: "action.summonReanimator", hand: ["H5"], paid: 1 },
  { title: "クイックリアニメーター召喚", action: "action.quickSummonReanimator", hand: ["H5", "S2"], paid: 1 },
])("$title：墓地の一番上でないカードを、兵士にして場に出す", ({ action, hand, paid }) => {
  it("残ったカードから一番上を選べる。キーカードは切札と一緒に場へ出るので、選んだカードが、召喚の後も一番上にある", () => {
    const b = pairBoard({ trumps: ["SJ"], field: ["-C3"], hand });
    setGrave(b.me, "S9", "D4", "C7");
    refresh(b.session);
    play(b.session, b.me, action, ["H5"]);
    passToChoice(b.session);
    const cost = codes(b.me.grave).filter((c) => !["S9", "D4", "C7"].includes(c)); // コストで墓地へ移ったカード。今の一番上
    expect([cost.length, graveTop(b.me)]).toEqual([paid, cost[0]]);
    choose(b.session, "D4");
    expect([asked(b), choices(b.session)[0], [...choices(b.session)].sort()]).toEqual(["ZONE_TOP_SELECTION/CARD_REMOVED", cost[0], [cost[0], "C7", "S9"].sort()]);
    choose(b.session, "C7");
    expect([asked(b), fieldOf(b.me).filter((name) => name !== "C3"), graveTop(b.me)]).toEqual(["ACTION_REQUEST", ["D4", "SJ+H5"], "C7"]);
  });
});
