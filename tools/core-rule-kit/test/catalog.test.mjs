import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { validate } from "../src/lib/validate.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const cases = readdirSync(new URL("../src/data/cases/", import.meta.url)).map(
  (name) => read("../src/data/cases/" + name),
);
const kits = read("../src/data/kits.json");
test("全ケースと対応表の整合性", () => validate(cases, kits));
for (const [label, mutate] of [
  ["ID重複", (cs) => cs.push(cs[0])],
  ["不明な参照", (cs) => cs[0].related.push("missing")],
  ["照合版の欠落", (cs) => (cs[0].verifiedRule = "")],
  ["未知のステージ項目", (cs) => cs[0].steps[0].stage.push("不明")],
  ["製品版数が未確定の対応表示", (_, ks) => Object.assign(ks[0], { version: null, status: "対応確認済み" })],
  ["対象ルール版が未確定の対応表示", (_, ks) => Object.assign(ks[0], { rule: null, status: "対応確認済み" })],
]) {
  test(label + "を検出", () => {
    const cs = structuredClone(cases),
      ks = structuredClone(kits);
    mutate(cs, ks);
    assert.throws(() => validate(cs, ks));
  });
}
