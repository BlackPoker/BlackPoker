/**
 * 公式の act.yaml / act-frame.yaml / frame.yaml と、Simulator の定義が一致することの検査。
 */
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import { describe, it, expect, beforeAll } from "vitest";
import {
  compareWithOfficial,
  loadOfficialDefinitions,
  loadSimulatorDefinitions,
  OfficialDefinitions,
  SimulatorDefinitions,
  PARITY_EXCEPTIONS,
  PARITY_UNSUPPORTED,
} from "../../cli/support/officialYamlParity";

describe("公式の YAML との一致", () => {
  let official: OfficialDefinitions;
  let simulator: SimulatorDefinitions;

  /** ♡5 追撃を、まだ足していないときの Simulator と、そのときの未対応の一覧（作っている途中のフレームの検査に使う） */
  let withoutPursuit: SimulatorDefinitions;
  const PURSUIT_UNSUPPORTED = { ...PARITY_UNSUPPORTED, partialFrames: ["extra"], actions: ["pursuit"], trumps: ["h5"] };
  const withExtra = (change: (f: any) => any): SimulatorDefinitions => ({ ...simulator, frames: simulator.frames.map((f) => (f.id === "extra" ? change(f) : f)) });

  beforeAll(async () => {
    official = loadOfficialDefinitions();
    simulator = await loadSimulatorDefinitions();
    const isKept = (id: string) => id !== "action.pursuit" && id !== "trump.h5";
    withoutPursuit = {
      ...withExtra((f) => ({ ...f, actions: f.actions.filter(isKept), components: f.components.filter(isKept) })),
      actions: simulator.actions.filter((a) => isKept(a.id)),
      componentIds: simulator.componentIds.filter(isKept),
    };
  });

  /** 公式側の写しを書き換えて比べる */
  const compareChanged = (change: (o: any) => void) => {
    const copy = structuredClone(official) as any;
    change(copy);
    return compareWithOfficial(copy, simulator);
  };

  const find = (doc: any, list: string, items: string, idKey: string, id: string) =>
    doc[list].flatMap((g: any) => g[items]).find((e: any) => e[idKey] === id);
  const act = (doc: any, id: string) => find(doc, "actList", "acts", "actId", id);

  it("公式と Simulator に違いがない", () => {
    expect(compareWithOfficial(official, simulator)).toEqual([]);
  });

  it("タイプ・きっかけ・スピード・タイミング・コストの違いを、1件1行で出す", () => {
    const lines = compareChanged((o) => {
      Object.assign(act(o.act, "up"), { actType: "召喚", actTrigger: "誘発", actSpeed: "即時", actTime: "メイン", actCost: "DD" });
    });
    expect(lines).toEqual([
      "action.up の タイプ: 公式=召喚 / シミュレーター=sorcery",
      "action.up の きっかけ: 公式=誘発 / シミュレーター=direct",
      "action.up の スピード: 公式=即時 / シミュレーター=normal",
      "action.up の タイミング: 公式=メイン / シミュレーター=quick",
      "action.up の コスト: 公式=DD / シミュレーター=D",
    ]);
  });

  it("誘発条件の「ターンプレイヤーであり」の違いを出す", () => {
    const blockTrigger = simulator.actions.find((a) => a.id === "action.block")!.text!.trigger;
    // 書き忘れると、Simulator では2人とも誘発する（#722）
    const actions = simulator.actions.map((a) => {
      if (a.id !== "action.charge") return a;
      const { turnRelation, ...condition } = a.triggerCondition!.condition!;
      return { ...a, triggerCondition: { ...a.triggerCondition!, condition } };
    });
    expect(compareWithOfficial(official, { ...simulator, actions })).toEqual([
      "action.charge の 誘発条件（だれのターンか）: 公式=ターンプレイヤーであり / シミュレーター=(なし)",
    ]);
    expect(compareChanged((o) => { act(o.act, "block").actTriggerCond = "ターンプレイヤーであり、かつ、…"; })).toEqual([
      "action.block の 誘発条件（だれのターンか）: 公式=ターンプレイヤーであり / シミュレーター=nonTurnPlayer",
      // 画面に出す文（text.trigger）も、公式の文と比べる（#752）
      `action.block の 誘発条件の文: 公式=ターンプレイヤーであり、かつ、… / シミュレーター=${blockTrigger}`,
    ]);
  });

  it("id の名前が違うアクションも比べる", () => {
    expect(compareChanged((o) => { act(o.actFrame, "summonsRare").actCost = "L"; })).toEqual([
      "action.rareSummon の コスト: 公式=L / シミュレーター=S",
    ]);
  });

  it("フォーマットのアクションの顔ぶれの違いを出す", () => {
    expect(compareChanged((o) => { act(o.act, "kill").format = "std,pro,mast"; })).toEqual([
      "フォーマット standard の アクション action.kill: 公式=あり / シミュレーター=なし",
    ]);
  });

  it("フレームのアクションの顔ぶれの違いを出す", () => {
    expect(compareChanged((o) => { act(o.actFrame, "raredraw").frame = "・ストラテジー\n・エクストラ"; })).toEqual([
      "フレーム rarePack の アクション action.rareDraw: 公式=なし / シミュレーター=あり",
    ]);
  });

  it("元のフレーム（inherits）で使えるものは、書いていなくても使えるものとして比べる", () => {
    expect(compareChanged((o) => { act(o.actFrame, "raredraw").frame = "・レアパック"; })).toEqual([]);

    // シミュレーターが、続きのフレームに足し忘れている
    const frames = simulator.frames.map((f: any) =>
      f.id === "strategy" ? { ...f, actions: f.actions.filter((id: string) => id !== "action.rareDraw") } : f
    );
    const copy = structuredClone(official) as any;
    act(copy.actFrame, "raredraw").frame = "・レアパック";
    expect(compareWithOfficial(copy, { ...simulator, frames })).toEqual([
      "フレーム strategy の アクション action.rareDraw: 公式=あり / シミュレーター=なし",
    ]);
  });

  it("キャラクターとフォグの顔ぶれの違いを出す", () => {
    const lines = compareChanged((o) => {
      find(o.act, "charList", "chars", "charId", "magician").format = "lite,std,pro,mast";
      find(o.act, "fogList", "fogs", "fogId", "forceFog").format = "pro,mast";
    });
    expect(lines).toEqual([
      "フォーマット light の キャラクター character.magician: 公式=あり / シミュレーター=なし",
      "フォーマット pro の フォグ fog.force: 公式=あり / シミュレーター=なし",
    ]);
  });

  it("切札が、全部そろったフレームに入ったら出す", () => {
    const copy = structuredClone(official) as any;
    for (const id of ["c9", "h5"]) find(copy.actFrame, "trumpList", "trumps", "trumpId", id).frame = "・ストラテジー\n・エクストラ";
    const lines = compareWithOfficial(copy, withoutPursuit, PARITY_EXCEPTIONS, PURSUIT_UNSUPPORTED);
    expect(lines).toContain("フレーム strategy の 切札 trump.fortress: 公式=あり / シミュレーター=なし");
    // まだ足していない切札でも、全部そろったフレームに入るものは、未対応の一覧に置いておけない
    expect(lines).toContain("フレーム strategy の 切札 trump.h5: 公式=あり / シミュレーター=なし");
    expect(lines.some((l) => l.startsWith("古い未対応: 切札 h5"))).toBe(true);
  });

  describe("作っている途中のフレーム（#734）", () => {
    it("一覧にあるものを、もう足していたら落とす", () => {
      const lines = compareWithOfficial(official, simulator, PARITY_EXCEPTIONS, PURSUIT_UNSUPPORTED);
      expect(lines).toContain("フレーム extra の アクション action.pursuit: 公式=なし / シミュレーター=あり");
      expect(lines).toContain("古い未対応: アクション pursuit は、公式にないか、もう対応フォーマット・フレームに入っています");
    });

    it("一覧にないのに、足し忘れていたら落とす", () => {
      expect(compareWithOfficial(official, withExtra((f) => ({ ...f, components: ["trump.revolution"] })))).toContain(
        "フレーム extra の 切札 trump.fortress: 公式=あり / シミュレーター=なし"
      );
      expect(compareWithOfficial(official, withoutPursuit, PARITY_EXCEPTIONS, PURSUIT_UNSUPPORTED)).toEqual([]);
      expect(compareWithOfficial(official, withoutPursuit, PARITY_EXCEPTIONS, { ...PURSUIT_UNSUPPORTED, trumps: [] })).toEqual([
        "フレーム extra の 切札 trump.h5: 公式=あり / シミュレーター=なし",
        expect.stringMatching(/^trump\.h5 の 切札の定義（.*）: 公式=あり \/ シミュレーター=なし$/),
      ]);
    });

    it("全部足したら、作っている途中の印を消すまで落とす", () => {
      const lines = compareWithOfficial(official, simulator, PARITY_EXCEPTIONS, {
        ...PARITY_UNSUPPORTED, partialFrames: ["extra"],
      });
      expect(lines).toContain(
        "古い未対応: 作っている途中のフレーム extra は、公式か Simulator にないか、もう全部足してあります"
      );
    });
  });

  it("フレームで使えるフォーマットの違いを出す", () => {
    const lines = compareChanged((o) => {
      o.frame.frames.find((f: any) => f.frameId === "pack").format = "lite";
    });
    expect(lines).toEqual([
      "フレーム pack の 使えるフォーマット standard: 公式=なし / シミュレーター=あり",
      "全体 の レギュレーション standard+pack: 公式=なし / シミュレーター=あり",
    ]);
  });

  it("公式に増えた未対応のアクションと、公式から消えた未対応を出す", () => {
    const copy = structuredClone(official) as any;
    act(copy.actFrame, "pursuit").actId = "pursuit2";
    const lines = compareWithOfficial(copy, withoutPursuit, PARITY_EXCEPTIONS, PURSUIT_UNSUPPORTED);
    // エクストラを Simulator に足した（#734）ので、フレームの顔ぶれの違いとしても出る
    expect(lines).toEqual([
      "フレーム extra の アクション action.pursuit2: 公式=あり / シミュレーター=なし",
      "action.pursuit2 の アクションの定義（追撃）: 公式=あり / シミュレーター=なし",
      "古い未対応: アクション pursuit は、公式にないか、もう対応フォーマット・フレームに入っています",
    ]);
  });

  it("定義だけがある未対応のアクションも、項目を比べる", () => {
    expect(compareChanged((o) => { act(o.actFrame, "counterattack").actSpeed = "通常"; })).toEqual([
      "action.counterattack の スピード: 公式=通常 / シミュレーター=immediate",
    ]);
  });

  it("今は違わない例外が残っていると失敗する", () => {
    const lines = compareWithOfficial(official, simulator, [
      ...PARITY_EXCEPTIONS,
      { target: "action.up", item: "コスト", official: "DD", simulator: "D", reason: "試験用" },
    ], PARITY_UNSUPPORTED);
    expect(lines).toEqual([
      "古い例外（今は違わないか、値が変わった）: action.up の コスト: 公式=DD / シミュレーター=D",
    ]);
  });

  it("公式の YAML が見つからなければ失敗する（空のフォルダは選ばない）", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "bp-parity-"));
    try {
      expect(() => loadOfficialDefinitions([empty])).toThrow(/見つかりません/);
    } finally {
      fs.rmdirSync(empty);
    }
  });
});
