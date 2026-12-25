import { tableErrors } from "./table.mjs";

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

const nonempty = (value) =>
  typeof value === "string" && value.trim().length > 0;
const version = (value) =>
  typeof value === "string" && /^\d+(\.\d+)+$/.test(value);

function validIds(records) {
  const ids = records.map((record) => record.id);
  return (
    ids.every((id) => /^[a-z][a-z0-9-]*$/.test(id)) &&
    new Set(ids).size === ids.length
  );
}

export function validate(cases, kits) {
  requireValue(
    cases.length && kits.length && validIds(cases) && validIds(kits),
    "教材・製品IDの欠落または重複",
  );
  for (const kit of kits) {
    requireValue(
      ["未確認", "条件付き対応", "対応確認済み", "非対応"].includes(
        kit.status,
      ) &&
        [kit.version, kit.rule].every((v) => v === null || nonempty(v)) &&
        (kit.status === "未確認" ||
          (nonempty(kit.version) && version(kit.rule))) &&
        nonempty(kit.name) &&
        nonempty(kit.note),
      kit.id + " 対応情報が不正です",
    );
  }
  for (const c of cases) {
    const check = (value, field) =>
      requireValue(value, c.id + " の " + field + " を確認してください");
    check(
      [c.title, c.category, c.goal, c.setup, c.note, c.frame].every(nonempty),
      "説明",
    );
    check(
      version(c.verifiedRule) && kits.some((k) => k.id === c.kit),
      "対応版",
    );
    check(
      [c.actions, c.formats].every(
        (list) => Array.isArray(list) && list.length && list.every(nonempty),
      ),
      "適用条件",
    );
    check(
      Array.isArray(c.related) &&
        c.related.every((id) => id !== c.id && cases.some((r) => r.id === id)),
      "関連ケース",
    );
    check(Array.isArray(c.steps) && c.steps.length >= 2, "ステップ数");
    for (const s of c.steps) {
      check(
        [s.heading, s.move, s.reason, s.cards].every(nonempty),
        "ステップ本文",
      );
      check(
        [s.turn, s.focus].every((p) => ["A", "B"].includes(p)) &&
          ["A", "B", "ルールシステム"].includes(s.chance),
        "プレイヤー",
      );
      check(
        Array.isArray(s.stage) &&
          s.stage.every((name) => c.actions.includes(name)),
        "ステージ",
      );
      if (s.stagePlayers !== undefined) {
        check(Array.isArray(s.stagePlayers) && s.stagePlayers.length === s.stage.length &&
          s.stagePlayers.every(player => ["A", "B"].includes(player)), "ステージのプレイヤー");
      }
    }
    const errors = tableErrors(c);
    check(!errors.length, errors.join("、"));
  }
}
