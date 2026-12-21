import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { bare, frames } from "../src/lib/table.mjs";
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

const find = (id, cs = cases) => cs.find((c) => c.id === id);
for (const [label, mutate] of [
  ["知らない札", (cs) => (find("soldier", cs).steps[1].moves.unknown = "墓地")],
  ["もうある場所への動き", (cs) => (find("soldier", cs).steps[1].moves["a-wall"] = "チャージ")],
  ["ステージに出ていないキーカード", (cs) => delete find("soldier", cs).steps[1].moves["key-soldier"]],
  ["解決後もステージに残るキーカード", (cs) => delete find("counter", cs).steps[6].moves["key-counter"]],
  ["重なった同じアクションの、積んだ人の食い違い", (cs) => (find("chain", cs).steps[5].stagePlayers = ["B", "A", "A"])],
  ["重なった同じアクションの、片方の札の欠落", (cs) => delete find("chain", cs).steps[5].moves["key-counter-a"]],
  ["場の同じ位置の2枚", (cs) => (find("attack", cs).table.cards["a-six"].slot = 2)],
  ["ライフ側から詰めていない防壁", (cs) => (find("bulwark", cs).table.cards["new-wall"].slot = 0)],
  ["表が分からない札", (cs) => delete find("attack", cs).table.cards["b-wall"].face],
  ["ステージに積まれた即時アクション", (cs) => (find("turn", cs).steps[4].stage = ["チャージ"], find("turn", cs).steps[4].stagePlayers = ["B"])],
  ["パスの後のチャンス", (cs) => (find("turn", cs).steps[2].chance = "A")],
  ["戦闘の組の知らない札", (cs) => (find("attack", cs).battle[0].blocker = "unknown")],
  ["ライフの枚数の欠落", (cs) => delete find("turn", cs).table.life.B],
]) {
  test("盤面の" + label + "を検出", () => {
    const cs = structuredClone(cases);
    mutate(cs);
    assert.throws(() => validate(cs, kits));
  });
}

const places = (frame) => Object.fromEntries(Object.entries(frame.cards).map(([id, card]) => [id, card["data-place"]]));
const paper = (frame, id) => ["data-name", "data-place", "data-by"].map((key) => frame.papers[id][key]).join(" ");

// 手順ごとの「ターン チャンス フォーカス 上から順のステージ」。公式ルールのコアフローと誘発チェックから決まる。
for (const [id, flow] of Object.entries({
  bulwark: ["A A A", "A A A"],
  soldier: ["A A A", "A A A 兵士召喚", "A B A 兵士召喚", "A ルールシステム A 兵士召喚", "A A A"],
  counter: ["A A A", "A A A 兵士召喚", "A B A 兵士召喚", "A B B カウンター 兵士召喚", "A A B カウンター 兵士召喚", "A ルールシステム B カウンター 兵士召喚", "A A A"],
  chain: ["A A A", "A A A 兵士召喚", "A B A 兵士召喚", "A B B カウンター 兵士召喚", "A A B カウンター 兵士召喚",
    "A A A カウンター カウンター 兵士召喚", "A B A カウンター カウンター 兵士召喚", "A ルールシステム A カウンター カウンター 兵士召喚",
    "A A A 兵士召喚", "A B A 兵士召喚", "A ルールシステム A 兵士召喚", "A A A"],
  turn: ["A A A エンド", "A B A エンド", "A ルールシステム A エンド", "B ルールシステム A", "B ルールシステム A", "B B B ドロー", "B A B ドロー", "B ルールシステム B ドロー", "B B B"],
  attack: [...["アタック", "ブロック", "ダメージ判定"].flatMap((name) => ["A A A " + name, "A B A " + name, "A ルールシステム A " + name]), "A A A"],
})) {
  test(id + " の進行", () => assert.deepEqual(find(id).steps.map((s) => [s.turn, s.chance, s.focus, ...s.stage].join(" ")), flow));
}

test("防壁設置：即時なのでステージに置かず、1点ダメージを受けて裏向きのチャージ状態で出す", () => {
  const [before, after] = frames(find("bulwark"));
  assert.deepEqual([after.text.chip, after.text["ライフA"]], ["即時", "ライフ\n7枚"]);
  assert.deepEqual([places(before)["new-wall"], places(after)["new-wall"], after.cards["new-wall"]["data-up"], places(after).damage], ["手札", "チャージ", "", "墓地"]);
});

test("ターンの受け渡し：エンドの札が裏返り、チャージはステージの外、ドローはステージの上", () => {
  const all = frames(find("turn"));
  assert.deepEqual(all.map((f) => paper(f, "end")), [
    "エンド stage A", "エンド stage A", "エンド stage A",
    "チャージ side B", "チャージ side B",
    "ドロー stage B", "ドロー stage B", "ドロー stage B", "ドロー away B",
  ]);
  assert.deepEqual(all.map((f) => f.papers.end["data-instant"]), ["", "", "", "", "1", "", "", "", ""]);
  const before = places(all[3]), after = places(all[4]);
  assert.deepEqual([before["b-wall"], before["b-soldier"], before["a-soldier"]], ["ドライブ", "ドライブ", "ドライブ"]);
  assert.deepEqual([after["b-wall"], after["b-soldier"], after["a-soldier"]], ["チャージ", "チャージ", "ドライブ"]);
  assert.deepEqual([all[7].text["ライフB"], all[7].text["手札B"]], ["ライフ\n5枚", "手札\n1枚"]);
  assert.deepEqual([all[8].text["ライフB"], all[8].text["手札B"]], ["ライフ\n3枚", "手札\n3枚"]);
});

test("攻撃：1枚の札が3つの面を順に見せ、防壁は判定まで裏向き", () => {
  const all = frames(find("attack"));
  assert.deepEqual(all.map((f) => paper(f, "attack")), [
    ...Array(3).fill("アタック stage A"), ...Array(3).fill("ブロック stage B"), ...Array(3).fill("ダメージ判定 stage A"), "ダメージ判定 away A",
  ]);
  assert.deepEqual(all.map((f) => f.cards["b-wall"]["data-up"]), [...Array(9).fill(""), "1"]);
  assert.deepEqual(places(all[9]), { "a-six": "墓地", "a-five": "ドライブ", "b-wall": "墓地", "b-three": "墓地" });
  assert.equal(all[9].text["ライフB"], "ライフ\n7枚");
  // 原文の順：同じ数字のアタッカーを墓地へ移してから、防壁を墓地へ移す。
  const order = Object.keys(find("attack").steps[9].moves);
  assert.ok(order.indexOf("a-six") < order.indexOf("b-wall"));
  const { battle, table } = find("attack"), face = (id) => table.cards[id].face;
  assert.deepEqual(battle.map((p) => [face(p.attacker), face(p.blocker), p.verdict]), [["♠5", "♥3", "5 ＞ 3"], ["♦6", "♣6", "6 ＝ 6"]]);
});

test("召喚とカウンター：コストを払い、キーカードがステージを通る", () => {
  const soldier = frames(find("soldier")), counter = frames(find("counter"));
  assert.deepEqual(soldier.map((f) => f.cards["key-soldier"]["data-place"]), ["手札", "ステージ", "ステージ", "ステージ", "チャージ"]);
  for (const all of [soldier, counter]) {
    assert.deepEqual([all[0].text["ライフA"], all[1].text["ライフA"]], ["ライフ\n8枚", "ライフ\n7枚"]);
    const { damage, "a-wall": wall } = places(all[1]);
    assert.deepEqual([damage, wall], ["墓地", "ドライブ"]);
  }
  assert.equal(places(counter[3]).discard, "墓地");
  assert.match(counter[3].cards["key-soldier"].style, /--i:0/);
  assert.match(counter[3].cards["key-counter"].style, /--i:1/);
  assert.deepEqual([places(counter[6])["key-soldier"], places(counter[6])["key-counter"]], ["墓地", "墓地"]);
});

test("3件重なった場面：同じアクションの札も重ならず、上の1件だけが解決の対象になる", () => {
  const all = frames(find("chain")), keys = ["key-soldier", "key-counter-b", "key-counter-a"];
  const stage = (frame) => keys.filter((id) => frame.cards[id]["data-place"] === "ステージ").map((id) => frame.cards[id].style.match(/--i:(\d)/)[1]);
  assert.deepEqual([stage(all[3]), stage(all[7]), stage(all[8])], [["0", "1"], ["0", "1", "2"], ["0"]]);
  assert.deepEqual(keys.map((id) => all[7].cards[id]["data-resolving"]), ["", "", "1"]);
  assert.deepEqual(keys.map((id) => all[10].cards[id]["data-resolving"]), ["1", "", ""]);
  assert.deepEqual(keys.map((id) => places(all[8])[id]), ["ステージ", "墓地", "墓地"]);
  assert.equal(places(all[11])["key-soldier"], "チャージ");
  // 1件解決して減っただけの場面を、「新しく積んだ」と見せない。
  assert.deepEqual([all[5].text.chip, all[7].text.chip, all[8].text.chip], ["通常", "解決", ""]);
});

test("札を配る前の場面は、元の場面を変えない", () => {
  const [first] = frames(find("soldier"));
  assert.equal(bare(first).board["data-bare"], "1");
  assert.equal(first.board["data-bare"], "");
  assert.equal(first.board["data-turn"], "A");
});
