/**
 * 公式の定義（tools/actionlist/original の act.yaml / act-frame.yaml / frame.yaml）と、
 * Simulator の定義（src/data/rules-vnext、src/data/regulations）を比べる。
 *
 * 比べるもの:
 * - フォーマットとフレームごとの、アクション・キャラクター・フォグ・切札の顔ぶれ
 * - フレームで使えるフォーマット（frame.yaml の format と、recommendedFormatIds・regulations/）
 * - アクションごとの、きっかけ・スピード・タイミング・コストと、誘発条件の「ターンプレイヤーであり」
 *
 * 効果と、誘発条件のほかの部分の、文の違いは比べない。
 * 試験（officialYamlParity.test.ts）と `npm run compare:rules-vnext` の両方がこのモジュールを使う。
 */
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { parse } from "yaml";
import { RulePackage } from "../../domain/rules/RulePackage";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { loadRegulationCatalog } from "../../engine/regulation/RegulationLoader";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OFFICIAL_FILES = ["act.yaml", "act-frame.yaml", "frame.yaml"] as const;

export interface OfficialDefinitions {
  act: any;
  actFrame: any;
  frame: any;
}

export interface SimulatorDefinitions {
  actions: RulePackage["actions"];
  componentIds: readonly string[];
  formats: readonly { id: string; actions: readonly string[]; components?: readonly string[] }[];
  frames: readonly {
    id: string;
    actions?: readonly string[];
    components?: readonly string[];
    recommendedFormatIds: readonly string[];
  }[];
  regulations: readonly { formatId: string; frameId: string }[];
}

export interface ParityDifference {
  /** 比べた単位（例: "format light"、"action.up"） */
  target: string;
  /** 比べた項目（例: "タイミング"、"アクション action.up"） */
  item: string;
  official: string;
  simulator: string;
}

export interface ParityException extends ParityDifference {
  reason: string;
}

type Kind = "actions" | "characters" | "fogs" | "trumps";

export interface UnsupportedList {
  /** Simulator にないフレーム（公式の frameId） */
  frames: readonly string[];
  /**
   * 作っている途中のフレーム。Simulator にあるが、まだ足していないものがある。
   * 足していないものは、下の一覧に書く。一覧にあるものを除いて、顔ぶれを比べる
   */
  partialFrames: readonly string[];
  /** まだ足していないもの（公式の id）。フォーマットと、全部そろったフレームに入るものは書けない */
  actions: readonly string[];
  characters: readonly string[];
  fogs: readonly string[];
  trumps: readonly string[];
}

/** わざと違えている所。今は違わなくなった項目が残っていると失敗する */
export const PARITY_EXCEPTIONS: readonly ParityException[] = [];

/**
 * 未対応の一覧。エクストラは作っている途中なので、足したものからここを消す（段の順番は docs/work7a_extra_frame_implementation_plan.md）。
 * giant のように、定義だけがあってフレームに入っていないものも書く。定義があるアクションは、項目も比べる。
 */
export const PARITY_UNSUPPORTED: UnsupportedList = {
  frames: ["draft"],
  partialFrames: ["extra"],
  actions: [
    "slash", "quickSoldierSummonS",
    "drain", "intimidate", "quickIntimidate", "resurrection", "instantKill", "summonReanimator",
    "quickSummonReanimator", "reincarnationSummon", "reanimatorRevive", "summonDarkLord",
    "darkWhisper", "allure", "quickSoldierSummonH",
    "phantomReverse", "illusion", "salvation", "summonWallBreaker", "quickSummonWallBreaker",
    "pulverize", "wallBreakerRevive", "putBulwark", "quickSetBulwark", "negotiate",
    "quickSoldierSummonD", "lethargy", "repair", "rest", "satisfaction",
    "summonStrategist", "quickSummonStrategist", "strategistPredict",
    "strategistRevive", "switch", "quickSoldierSummonC", "civilWar", "riot", "handRefill", "reset",
    "summonKnight", "quickSummonKnight", "knightSweep", "knightRevive",
    // 公式の文面を待つもの（docs/work7a_extra_frame_rule_questions.md の2章）
    "pursuit", // 追撃：#671
    "retreat", "reckoning", "counterSummonStrategist", "lastDitch", // 休戦、相殺、カウンター策士召喚、悪あがき：#673
    "summonReinforcement", // 援軍：#674
    "summonGiant", // 巨人召喚：#675
  ],
  characters: ["reanimator", "darklord", "wallBreaker", "giant", "strategist", "knight"],
  fogs: [],
  trumps: [
    "s2", "s3", "s4", "s5", "s7", "sJ", "sK", "h2", "h3", "h4", "h5", "h7", "h8", "hJ", "hK",
    "dA", "d3", "d4", "d5", "d8", "d9", "dJ", "c4", "c5", "c7", "c8", "c10", "cJ",
  ],
};

/** 公式の id と Simulator の id が違うもの */
const ACTION_ID_MAP: Record<string, string> = {
  summonsSoldier: "summonSoldier",
  summonsHero: "summonHero",
  summonsAce: "summonAce",
  summonsMagic: "summonMagician",
  packopen: "packOpen",
  raredraw: "rareDraw",
  summonsRare: "rareSummon",
};
const CHARACTER_ID_MAP: Record<string, string> = { armedsoldier: "armedSoldier" };
const FOG_ID_MAP: Record<string, string> = { upFog: "up", downFog: "down", forceFog: "force" };
const TRUMP_ID_MAP: Record<string, string> = { sA: "revolution", c9: "fortress" };
const FORMAT_ID_MAP: Record<string, string> = { lite: "light", std: "standard", pro: "pro", mast: "mast" };

/** Simulator の値 -> 公式の表記 */
const TYPE_LABEL: Record<string, string> = {
  basic: "基本",
  summon: "召喚",
  magic: "魔法",
  trumpOperation: "切札操作",
  triggered: "誘発魔法",
  packOperation: "パック操作",
  rareCardOperation: "レアカード操作",
};
const TRIGGER_LABEL: Record<string, string> = { direct: "直接", triggered: "誘発" };
const SPEED_LABEL: Record<string, string> = { normal: "通常", immediate: "即時" };
const TIMING_LABEL: Record<string, string> = { main: "メイン", quick: "クイック" };
const TURN_LABEL: Record<string, string> = { turnPlayer: "ターンプレイヤーであり", nonTurnPlayer: "非ターンプレイヤーであり" };

const KINDS: readonly {
  kind: Kind;
  label: string;
  list: string;
  items: string;
  idKey: string;
  nameKey: string;
  simId: (id: string) => string;
}[] = [
  { kind: "actions", label: "アクション", list: "actList", items: "acts", idKey: "actId", nameKey: "actName",
    simId: (id) => `action.${ACTION_ID_MAP[id] ?? id}` },
  { kind: "characters", label: "キャラクター", list: "charList", items: "chars", idKey: "charId", nameKey: "charName",
    simId: (id) => `character.${CHARACTER_ID_MAP[id] ?? id}` },
  { kind: "fogs", label: "フォグ", list: "fogList", items: "fogs", idKey: "fogId", nameKey: "fogName",
    simId: (id) => `fog.${FOG_ID_MAP[id] ?? id}` },
  { kind: "trumps", label: "切札", list: "trumpList", items: "trumps", idKey: "trumpId", nameKey: "trumpName",
    simId: (id) => `trump.${TRUMP_ID_MAP[id] ?? id}` },
];

/** 公式の YAML があるフォルダの候補（コンテナの original-act と、リポジトリ内） */
export const OFFICIAL_DIR_CANDIDATES: readonly string[] = [
  path.resolve(__dirname, "../../../original-act"),
  path.resolve(__dirname, "../../../../actionlist/original"),
];

/** 公式の YAML を読む。見つからなければ失敗する（飛ばさない） */
export function loadOfficialDefinitions(
  candidates: readonly string[] = OFFICIAL_DIR_CANDIDATES
): OfficialDefinitions {
  // コンテナの外では空の original-act/ が残ることがあるので、フォルダではなくファイルの有無で選ぶ
  const dir = candidates.find((d) => OFFICIAL_FILES.every((f) => fs.existsSync(path.join(d, f))));
  if (!dir) {
    throw new Error(
      `公式の YAML（${OFFICIAL_FILES.join(", ")}）が見つかりません。探した場所:\n - ${candidates.join("\n - ")}`
    );
  }
  const [act, actFrame, frame] = OFFICIAL_FILES.map((f) => parse(fs.readFileSync(path.join(dir, f), "utf-8")));
  return { act, actFrame, frame };
}

export async function loadSimulatorDefinitions(): Promise<SimulatorDefinitions> {
  const rulePackage = await loadRulePackageFromDirectory(path.resolve(__dirname, "../../data/rules-vnext"));
  const catalog = await loadRegulationCatalog();
  return {
    actions: rulePackage.actions,
    componentIds: rulePackage.components.map((c) => c.id),
    formats: [...catalog.formats.values()],
    frames: [...catalog.frames.values()],
    regulations: [...catalog.regulations.values()],
  };
}

interface OfficialItem {
  kind: Kind;
  officialId: string;
  simId: string;
  name: string;
  formats: string[];
  frames: string[];
  entry: any;
}

interface OfficialFrame {
  id: string;
  formats: string[];
}

function formatIds(value: unknown, context: string): string[] {
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const id = FORMAT_ID_MAP[s];
      if (!id) throw new Error(`知らないフォーマット "${s}"（${context}）`);
      return id;
    });
}

function readOfficial(official: OfficialDefinitions): { frames: OfficialFrame[]; items: OfficialItem[] } {
  const frameByName = new Map<string, string>();
  const frames: OfficialFrame[] = official.frame.frames.map((f: any) => {
    frameByName.set(f.name, f.frameId);
    return { id: f.frameId, formats: formatIds(f.format, `frame.yaml ${f.name}`) };
  });
  // 元のフレーム（inherits）で使えるものは、書いていなくても使える（公式の表を作る FrameUtil.java と同じ）
  const parentOf = new Map<string, string>();
  for (const f of official.frame.frames) {
    if (!f.inherits) continue;
    const parent = frameByName.get(f.inherits);
    if (!parent) throw new Error(`知らないフレーム "${f.inherits}"（frame.yaml ${f.name} の inherits）`);
    parentOf.set(f.frameId, parent);
  }
  const isAvailableIn = (frameId: string | undefined, listed: readonly string[]): boolean =>
    frameId !== undefined && (listed.includes(frameId) || isAvailableIn(parentOf.get(frameId), listed));

  const items: OfficialItem[] = [];
  const seen = new Set<string>();
  for (const [fileName, doc] of [["act.yaml", official.act], ["act-frame.yaml", official.actFrame]] as const) {
    for (const k of KINDS) {
      for (const group of doc[k.list] ?? []) {
        if (!Array.isArray(group[k.items])) {
          throw new Error(`${fileName} の ${k.list} に ${k.items} がない項目があります: ${group.type}`);
        }
        for (const entry of group[k.items]) {
          const officialId = entry[k.idKey];
          const context = `${fileName} ${officialId ?? entry[k.nameKey]}`;
          if (!officialId) throw new Error(`${k.idKey} がありません（${context}）`);
          const simId = k.simId(officialId);
          if (seen.has(simId)) throw new Error(`公式の id が重複しています（${context}）`);
          seen.add(simId);

          const itemFormats = formatIds(entry.format, context);
          const listedFrames = String(entry.frame ?? "")
            .split("\n")
            .map((s) => s.replace(/^\s*・/, "").trim())
            .filter(Boolean)
            .map((name) => {
              const id = frameByName.get(name);
              if (!id) throw new Error(`知らないフレーム "${name}"（${context}）`);
              return id;
            });
          const itemFrames = frames.map((f) => f.id).filter((id) => isAvailableIn(id, listedFrames));
          if (itemFormats.length === 0 && itemFrames.length === 0) {
            throw new Error(`format も frame もありません（${context}）`);
          }
          items.push({ kind: k.kind, officialId, simId, name: entry[k.nameKey], formats: itemFormats, frames: itemFrames, entry });
        }
      }
    }
  }
  return { frames, items };
}

/** 2つの集まりの違いを「あり／なし」で出す */
function diffSets(target: string, label: string, official: Iterable<string>, simulator: Iterable<string>): ParityDifference[] {
  const o = new Set(official);
  const s = new Set(simulator);
  return [...new Set([...o, ...s])]
    .filter((id) => o.has(id) !== s.has(id))
    .map((id) => ({
      target,
      item: `${label} ${id}`,
      official: o.has(id) ? "あり" : "なし",
      simulator: s.has(id) ? "あり" : "なし",
    }));
}

function findDifferences(official: OfficialDefinitions, simulator: SimulatorDefinitions, unsupported: UnsupportedList) {
  const { frames, items } = readOfficial(official);
  const diffs: ParityDifference[] = [];
  const stale: string[] = [];

  const simFormatIds = simulator.formats.map((f) => f.id);
  const simFrameIds = simulator.frames.map((f) => f.id);
  const officialFrameIds = frames.map((f) => f.id);
  const kindOfId = (id: string) => KINDS.find((k) => id.startsWith(k.simId("")));

  diffs.push(...diffSets("全体", "フォーマット", Object.values(FORMAT_ID_MAP), simFormatIds));
  diffs.push(...diffSets("全体", "フレーム", officialFrameIds.filter((id) => !unsupported.frames.includes(id)), simFrameIds));
  for (const id of unsupported.frames) {
    if (!officialFrameIds.includes(id) || simFrameIds.includes(id)) {
      stale.push(`古い未対応: フレーム ${id} は、公式にないか、もう Simulator にあります`);
    }
  }

  // フォーマットとフレームごとの顔ぶれ。作っている途中のフレームは、まだ足していないものを除いて比べる
  const isListed = (i: OfficialItem) => unsupported[i.kind].includes(i.officialId);
  const isPartial = (frameId: string) => unsupported.partialFrames.includes(frameId);
  const containers = [
    ...simulator.formats.map((f) => ({
      target: `フォーマット ${f.id}`,
      ids: [...f.actions, ...(f.components ?? [])],
      includes: (i: OfficialItem) => i.formats.includes(f.id),
    })),
    ...simulator.frames.map((f) => ({
      target: `フレーム ${f.id}`,
      ids: [...(f.actions ?? []), ...(f.components ?? [])],
      includes: (i: OfficialItem) => i.frames.includes(f.id) && !(isPartial(f.id) && isListed(i)),
    })),
  ];
  for (const id of unsupported.partialFrames) {
    if (!officialFrameIds.includes(id) || !simFrameIds.includes(id) || !items.some((i) => i.frames.includes(id) && isListed(i))) {
      stale.push(`古い未対応: 作っている途中のフレーム ${id} は、公式か Simulator にないか、もう全部足してあります`);
    }
  }
  for (const c of containers) {
    for (const k of KINDS) {
      diffs.push(
        ...diffSets(
          c.target,
          k.label,
          items.filter((i) => i.kind === k.kind && c.includes(i)).map((i) => i.simId),
          c.ids.filter((id) => kindOfId(id)?.kind === k.kind)
        )
      );
    }
    for (const id of c.ids.filter((id) => !kindOfId(id))) {
      diffs.push({ target: c.target, item: id, official: "なし", simulator: "あり" });
    }
  }

  // フレームで使えるフォーマット
  const supportedFrames = frames.filter((f) => simFrameIds.includes(f.id));
  for (const f of supportedFrames) {
    const sim = simulator.frames.find((s) => s.id === f.id)!;
    diffs.push(...diffSets(`フレーム ${f.id}`, "使えるフォーマット", f.formats, sim.recommendedFormatIds));
  }
  diffs.push(
    ...diffSets(
      "全体",
      "レギュレーション",
      supportedFrames.flatMap((f) => f.formats.map((fmt) => `${fmt}+${f.id}`)),
      simulator.regulations.map((r) => `${r.formatId}+${r.frameId}`)
    )
  );

  // 定義の有無と、未対応の一覧
  const definedIds = new Set([...simulator.actions.map((a) => a.id), ...simulator.componentIds]);
  const isComplete = (i: OfficialItem) =>
    i.formats.some((f) => simFormatIds.includes(f)) || i.frames.some((f) => simFrameIds.includes(f) && !isPartial(f));
  const isSupported = (i: OfficialItem) =>
    isComplete(i) || (i.frames.some((f) => simFrameIds.includes(f)) && !isListed(i));
  for (const item of items) {
    const label = KINDS.find((k) => k.kind === item.kind)!.label;
    if (isSupported(item)) {
      if (!definedIds.has(item.simId)) {
        diffs.push({ target: item.simId, item: `${label}の定義（${item.name}）`, official: "あり", simulator: "なし" });
      }
    } else if (!isListed(item)) {
      diffs.push({ target: item.simId, item: `${label}（${item.name}、未対応の一覧にない）`, official: "あり", simulator: "なし" });
    }
  }
  const listedInContainers = new Set(containers.flatMap((c) => c.ids));
  for (const k of KINDS) {
    for (const id of unsupported[k.kind]) {
      const item = items.find((i) => i.kind === k.kind && i.officialId === id);
      if (!item || isComplete(item) || listedInContainers.has(item.simId)) {
        stale.push(`古い未対応: ${k.label} ${id} は、公式にないか、もう対応フォーマット・フレームに入っています`);
      }
    }
  }
  const officialSimIds = new Set(items.map((i) => i.simId));
  for (const id of definedIds) {
    if (!officialSimIds.has(id)) diffs.push({ target: id, item: "定義", official: "なし", simulator: "あり" });
  }

  // アクションごとの項目
  for (const action of simulator.actions) {
    const item = items.find((i) => i.simId === action.id);
    if (!item) continue; // 「定義」の違いとして出している
    const request: any = action.request ?? {};
    const fields: [string, unknown, unknown, Record<string, string>][] = [
      ["タイプ", item.entry.actType, action.type, TYPE_LABEL],
      ["きっかけ", item.entry.actTrigger, request.trigger, TRIGGER_LABEL],
      ["スピード", item.entry.actSpeed, request.speed, SPEED_LABEL],
      ["タイミング", item.entry.actTime, request.timing, TIMING_LABEL],
      ["コスト", item.entry.actCost, action.cost, {}],
      [
        "誘発条件（だれのターンか）",
        /^非?ターンプレイヤーであり/.exec(item.entry.actTriggerCond ?? "")?.[0],
        action.triggerCondition?.condition?.turnRelation?.relation,
        TURN_LABEL,
      ],
    ];
    for (const [name, officialValue, simValue, labels] of fields) {
      const o = String(officialValue ?? "");
      const s = String(simValue ?? "");
      if (o !== (labels[s] ?? s)) {
        diffs.push({ target: action.id, item: name, official: o || "(なし)", simulator: s || "(なし)" });
      }
    }
  }

  return { diffs, stale };
}

export function formatDifference(d: ParityDifference): string {
  return `${d.target} の ${d.item}: 公式=${d.official} / シミュレーター=${d.simulator}`;
}

/** 違いと、古い例外・未対応を、1件1行で返す。空なら一致 */
export function compareWithOfficial(
  official: OfficialDefinitions,
  simulator: SimulatorDefinitions,
  exceptions: readonly ParityException[] = PARITY_EXCEPTIONS,
  unsupported: UnsupportedList = PARITY_UNSUPPORTED
): string[] {
  const { diffs, stale } = findDifferences(official, simulator, unsupported);
  const excepted = new Set(exceptions.map(formatDifference));
  const found = new Set(diffs.map(formatDifference));
  return [
    ...[...found].filter((line) => !excepted.has(line)),
    ...[...excepted].filter((line) => !found.has(line)).map((line) => `古い例外（今は違わないか、値が変わった）: ${line}`),
    ...stale,
  ];
}
