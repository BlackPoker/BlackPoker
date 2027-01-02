/** 自分のエンドで、いくつも誘発したときの順番（#745）。公式の文は source/core/core.rst の [5-D-2] */
import { expect, it } from "vitest";
import { act, settle, submit, waiting } from "../rules-vnext/extraGame";
import { pairBoard } from "../rules-vnext/extraPairs";

/** エンドをリクエストしたときに誘発するアクションと、その元になる、自分の表切札か場の兵士 */
const SOURCES = { 幻影: { trumps: ["H7"] }, 手札補充: { trumps: ["C7"] }, 充足: { trumps: ["D9"] }, 魔王の囁き: { field: ["SK+CK"] } } as const;
type Name = keyof typeof SOURCES;
const names = Object.keys(SOURCES) as Name[];
const pairs = names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b] as const));

it.each(pairs.flatMap(([a, b]) => [[a, b], [b, a]] as const))("%s と %s が一緒に誘発したら、どちらを先にするかを聞かれて、選んだ順に解決する", (first, second) => {
  const sources: { trumps?: readonly string[]; field?: readonly string[] }[] = [SOURCES[first], SOURCES[second]];
  const b = pairBoard({ trumps: sources.flatMap((s) => s.trumps ?? []), field: ["S5", ...sources.flatMap((s) => s.field ?? [])] });
  act(b.session, { action: "action.end" });
  const { source, playerId, catalog } = waiting(b.session);
  const options = catalog.effectSelections.map((e) => e.summary!);
  expect([source.type, playerId, [...options].sort()]).toEqual(["TRIGGER_ORDER", b.myKey, [first, second].sort()]);
  submit(b.session, options.indexOf(first));
  settle(b.session);
  expect(b.session.state.stage.history.map((r: any) => r.action.name)).toEqual([first, second]);
});
