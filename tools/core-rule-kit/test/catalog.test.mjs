import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { frames, tableErrors } from "../src/lib/table.mjs";
import { judge } from "../src/lib/judge.mjs";
import { validate } from "../src/lib/validate.mjs";
import { actions, entryDeck, shortKey } from "../src/lib/actions.mjs";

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

test("公式ルールの版数を、手で書いていない（版が上がったときの更新漏れを防ぐ）", () => {
  const src = new URL("../src/", import.meta.url);
  const written = readdirSync(src, { recursive: true })
    .filter((name) => /\.(astro|ts|mjs|json)$/.test(name) && !name.endsWith("kits.json"))
    .filter((name) => /[\d０-９][.．][\d０-９]\s*(<[^>]+>\s*)?版|ルール\s*(第|v|Ver\.?)?\s*[\d０-９]+[.．][\d０-９]|verifiedRule\s*\}/i.test(readFileSync(new URL(name, src), "utf8")));
  assert.deepEqual(written, [], "版数は version.json から出します（README の「ケースと版数の更新」）");
});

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
  ["ステージに積まれた即時アクション", (cs) => (find("turn", cs).steps[5].stage = ["チャージ"], find("turn", cs).steps[5].stagePlayers = ["B"])],
  ["パスの後のチャンス", (cs) => (find("turn", cs).steps[3].chance = "A")],
  ["戦闘の組の知らない札", (cs) => (find("attack", cs).battle[0].blocker = "unknown")],
  ["ライフの枚数の欠落", (cs) => delete find("turn", cs).table.life.B],
  ["配った後の、ルールシステムの名札への吹き出し", (cs) => (find("attack", cs).steps[10].notes.system = "説明")],
  ["知らない物への吹き出し", (cs) => (find("attack", cs).steps[10].notes.unknown = "説明")],
]) {
  test("盤面の" + label + "を検出", () => {
    const cs = structuredClone(cases);
    mutate(cs);
    assert.throws(() => validate(cs, kits));
  });
}

const notes = (frame) => frame.beats.filter((beat) => beat.note).map(({ at, note }) => at + " " + note);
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
  turn: ["A A A", "A A A エンド", "A B A エンド", "A ルールシステム A エンド", "B ルールシステム A", "B ルールシステム A", "B B B ドロー", "B A B ドロー", "B ルールシステム B ドロー", "B B B"],
  attack: ["A A A", ...["アタック", "ブロック", "ダメージ判定"].flatMap((name) => ["A A A " + name, "A B A " + name, "A ルールシステム A " + name]), "A A A"],
})) {
  test(id + " の進行", () => assert.deepEqual(find(id).steps.map((s) => [s.turn, s.chance, s.focus, ...s.stage].join(" ")), flow));
}

test("防壁設置：即時なのでステージに置かず、1点ダメージを受けて裏向きのチャージ状態で出す", () => {
  const [before, after] = frames(find("bulwark"));
  assert.deepEqual([notes(after), after.text["ライフA"]], [["damage コスト：1点ダメージ（ライフ8→7）", "new-wall 即時：すぐ場に出る"], "ライフ 7"]);
  assert.deepEqual([places(before)["new-wall"], places(after)["new-wall"], after.cards["new-wall"]["data-up"], places(after).damage], ["手札", "チャージ", "", "墓地"]);
});

test("ターンの受け渡し：エンドの札が裏返り、チャージはステージの外、ドローはステージの上", () => {
  const all = frames(find("turn"));
  assert.deepEqual(all.map((f) => paper(f, "end")), [
    "エンド away A", "エンド stage A", "エンド stage A", "エンド stage A",
    "チャージ side B", "チャージ side B",
    "ドロー stage B", "ドロー stage B", "ドロー stage B", "ドロー away B",
  ]);
  assert.deepEqual(all.map((f) => f.papers.end["data-instant"]), ["", "", "", "", "", "1", "", "", "", ""]);
  const before = places(all[4]), after = places(all[5]);
  assert.deepEqual([before["b-wall"], before["b-soldier"], before["a-soldier"]], ["ドライブ", "ドライブ", "ドライブ"]);
  assert.deepEqual([after["b-wall"], after["b-soldier"], after["a-soldier"]], ["チャージ", "チャージ", "ドライブ"]);
  assert.deepEqual([all[8].text["ライフB"], all[8].text["手札B"]], ["ライフ 5", "手札 1"]);
  assert.deepEqual([all[9].text["ライフB"], all[9].text["手札B"]], ["ライフ 3", "手札 3"]);
});

test("攻撃：1枚の札が3つの面を順に見せ、防壁は判定まで裏向き", () => {
  const all = frames(find("attack"));
  assert.deepEqual(all.map((f) => paper(f, "attack")), [
    "アタック away A", ...Array(3).fill("アタック stage A"), ...Array(3).fill("ブロック stage B"), ...Array(3).fill("ダメージ判定 stage A"), "ダメージ判定 away A",
  ]);
  assert.deepEqual(all.map((f) => f.cards["b-wall"]["data-up"]), [...Array(10).fill(""), "1"]);
  assert.deepEqual(places(all[10]), { "a-six": "墓地", "a-five": "ドライブ", "b-wall": "墓地", "b-three": "墓地" });
  assert.equal(all[10].text["ライフB"], "ライフ 7");
  // 原文の順：同じ数字のアタッカーを墓地へ移してから、防壁を墓地へ移す。
  const order = Object.keys(find("attack").steps[10].moves);
  assert.ok(order.indexOf("a-six") < order.indexOf("b-wall"));
  const { battle, table } = find("attack"), face = (id) => table.cards[id].face;
  assert.deepEqual(battle.map((p) => [face(p.attacker), face(p.blocker), p.verdict]), [["♠5", "♥3", "5 ＞ 3"], ["♦6", "♣6", "6 ＝ 6"]]);
});

test("召喚とカウンター：コストを払い、キーカードがステージを通る", () => {
  const soldier = frames(find("soldier")), counter = frames(find("counter"));
  assert.deepEqual(soldier.map((f) => f.cards["key-soldier"]["data-place"]), ["手札", "ステージ", "ステージ", "ステージ", "チャージ"]);
  for (const all of [soldier, counter]) {
    assert.deepEqual([all[0].text["ライフA"], all[1].text["ライフA"]], ["ライフ 8", "ライフ 7"]);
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
  assert.deepEqual(notes(all[5]), ["discard-a コスト：1枚捨てる", "key-counter-a 上（右）に重ねる＝割り込み", "focus 重ねたAから、1周を数え直す"]);
  assert.deepEqual(notes(all[7]), ["focus 次はA。フォーカスもA＝全員パス", "chance だから、チャンスはルールシステムへ", "key-counter-a 一番上（右端）だけ解決"]);
  assert.deepEqual(notes(all[8]), ["key-counter-b 無効になって墓地へ", "key-counter-a 使い終わって墓地へ", "chance ターンを持つAへ"]);
});

const story = read("../src/data/guide.json");
test("使ってみる：盤面に食い違いがなく、1本の対戦としてつながる", () => {
  assert.deepEqual(tableErrors(story), []);
  assert.deepEqual([...new Set(story.steps.map((s) => s.chapter))], story.chapters.map((_, i) => i));
  assert.ok(story.steps.every((s) => s.caption.trim() && s.caption.length <= 33));
  // 再生の前に見せる説明があり、まとまりの長さがそろっている。
  assert.ok(story.chapters.every(({ name, text }, i) => name.trim() && text.trim() && text.length <= 60 && story.steps.filter((s) => s.chapter === i).length <= ([8, 7, 9][i] ?? (i === story.chapters.length - 1 ? 8 : 7))));
  // 教材と同じ進み方になる。
  const flow = (steps) => steps.map((s) => [s.turn, s.chance, s.focus, ...s.stage].join(" "));
  const all = flow(story.steps);
  // 「アクション」と「コスト」の手順は、説明だけで、盤面は変わらない。
  assert.equal(all[25], all[24]);
  assert.deepEqual(all.slice(25, 30), flow(find("soldier").steps));
  // 「割り込めるのはクイックだけ」の手順は、説明だけで、盤面は変わらない。
  assert.equal(all[32], all[31]);
  assert.deepEqual([...all.slice(29, 32), ...all.slice(33, 37)], flow(find("counter").steps));
  assert.deepEqual(all.slice(36, 46), flow(find("turn").steps));
  // 即時は、ステージに置かず、解決した後に、フォーカスがリクエストした人へ移る。誘発では、済むまで何も移らない。
  assert.deepEqual(all.slice(46), ["B B B 兵士召喚", "B A B 兵士召喚", "B A B 兵士召喚", "B A B 兵士召喚", "B A A 兵士召喚", "B A A ダウン 兵士召喚", "B B A ダウン 兵士召喚", "B ルールシステム A ダウン 兵士召喚", "B ルールシステム A 兵士召喚", "B ルールシステム A 兵士召喚", "B B B 兵士召喚", "B B B", "B B B"]);
  // 最後の1手順は「まとめ」。盤面は動かさない。
  assert.deepEqual([story.steps.map((s, n) => s.sum && n).filter(Boolean), frames(story).at(-1).beats], [[story.steps.length - 1], []]);
  // 図はAの側から見ているので、相手のライフは、10枚以上なら正確には書かない（公式ルールの「よくある質問」）。
  assert.ok(rst("common/common-etc.rst").includes("10枚未満であれば枚数を答え、10枚以上の場合「10枚以上です」と答えてください。"));
  assert.deepEqual([...new Set(frames(story).map((f) => f.text["ライフB"]))], ["ライフ\n10枚以上", "ライフ 9", "ライフ 6"]);
  // 1つ目のまとまりは、始めのやり取り。次の2つは、カードを出さずに、3つの札と、仮想のリクエストだけを動かす。
  assert.deepEqual(story.steps.map((s) => Boolean(s.talk)), story.steps.map((s) => s.chapter < 1));
  assert.deepEqual(story.steps.map((s) => Boolean(s.empty)), story.steps.map((s) => s.chapter < 3));
  assert.deepEqual(all.slice(9, 24), ["A A A", "A A A リクエスト", "A B A リクエスト", "A ルールシステム A リクエスト", "A A A", "A A A", "A B A リクエスト", "A B B リクエスト リクエスト", "A A B リクエスト リクエスト", "A ルールシステム B リクエスト リクエスト", "A A A リクエスト", "A ルールシステム A リクエスト", "A A A", "B B B", "A A A"]);
  const asks = frames(story).map((f) => ["ask-1", "ask-2", "ask-3"].map((id) => f.cards[id]["data-place"] === "ステージ" ? f.cards[id].style.slice(-1) + (f.cards[id]["data-resolving"] && "解決") : "-").join(" "));
  assert.deepEqual(asks.slice(9, 25), ["- - -", "0 - -", "0 - -", "0解決 - -", "- - -", "- - -", "- 0 -", "- 0 1", "- 0 1", "- 0 1解決", "- 0 -", "- 0解決 -", "- - -", "- - -", "- - -", "- - -"]);
  // 仮想の札は、配った後の場面に残らない。カードは、配る前のステージに置けない。
  const stays = structuredClone(story), early = structuredClone(story);
  delete stays.steps[21].moves;
  early.steps[26].empty = true;
  for (const [wrong, id] of [[stays, "ask-2"], [early, "five"]]) assert.ok(tableErrors(wrong).some((text) => text.includes(id + " は、カードを配る前だけ")), id);
  // ルールシステムへ行くのは、1周したとき（フォーカス）。戻るのは、ターンを持つ人。どちらも、先に理由の札を指す。
  const told = frames(story).map(notes);
  assert.deepEqual([told[12], told[13].slice(1)], [["focus 次はA。フォーカスもA＝全員パス", "chance だから、チャンスはルールシステムへ", "ask-1 ルールシステムが、これを解決", "system この間は、誰も割り込めない"], ["turn ターンを持つのはA", "chance だから、チャンスはAに戻る"]]);
  assert.deepEqual(told[19].slice(1), ["turn フォーカスはBでも、ターンはA", "chance だから、チャンスはAに戻る", "focus フォーカスも、Aへ"]);
  assert.deepEqual(told[20], ["focus AもBもパス＝全員パス", "chance だから、チャンスはルールシステムへ", "ask-2 残りの1件を解決"]);
  assert.deepEqual(told[21], ["ask-2 残りも、実行して消える", "turn ターンを持つのはA", "chance だから、チャンスはAに戻る"]);
  const last = frames(story).at(-1);
  assert.deepEqual([last.text["ライフA"], last.text["ライフB"], last.text["手札B"], places(last).five, places(last).four], ["ライフ 5", "ライフ 6", "手札 2", "チャージ", "墓地"]);
  // 残りのリクエストは、誘発が済むまで解決しない。世代交代は、A・J・Q・K・Jokerが場から墓地へ移ったときに起こり、次の1枚が出るまで墓地へ移す。
  assert.deepEqual([53, 54, 55, 56].map((n) => frames(story)[n].cards[n === 53 ? "eight" : "draw-1"]["data-resolving"]), ["1", "", "", ""]);
  const { cards } = story.table, character = (id) => /[AJQK]/.test(cards[id].face);
  assert.ok(character("b-soldier") && !character("heir-1") && !character("heir-2"));
  assert.ok(1 - cards.eight.face.slice(1) <= 0);
});

const types = read("../src/data/kinds.json");
const original = (name) => readFileSync(new URL("../../actionlist/original/" + name, import.meta.url), "utf8");
const official = actions(original("act.yaml"));
const rst = (file) => readFileSync(new URL("../../../source/" + file, import.meta.url), "utf8");
test("アクションの種類：公式の種類のとおりに動き、どこから見ても場面がそろう", () => {
  assert.deepEqual(tableErrors(types), []);
  assert.deepEqual(types.chapters.map(({ name }) => name), ["直接", "誘発", "通常", "即時", "クイック", "メイン"]);
  // 例にするアクションの、公式の種類（トリガー-スピード-タイミング）に、その名前がある。
  types.chapters.forEach(({ name, example }, i) => assert.equal(official.find((act) => act.name === example).style.split("-")[i >> 1], name, example));
  assert.ok(types.steps.every((s) => s.caption.trim() && s.caption.length <= 33) && types.chapters.every(({ text, title }) => text.length <= 60 && title.length <= 14));
  const all = frames(types), of = (chapter) => types.steps.map((s, n) => ({ ...s, n })).filter((s) => s.chapter === chapter), flow = (chapter) => of(chapter).filter((s) => !s.sum).map((s) => [s.turn, s.chance, s.focus, ...s.stage].join(" "));
  // どのまとまりも、前から続けずに、新しい場面で始まる。
  assert.ok(types.chapters.every((_, i) => of(i)[0].scene && of(i).length <= 6));
  // どのまとまりも、最後の1手順は「つまり」。盤面は、その前の手順のまま、動かさない。
  assert.ok(types.steps.every((s, n) => !!s.sum === (types.steps[n + 1]?.chapter !== s.chapter) && !!s.sum === s.caption.startsWith("つまり、")));
  for (const n of types.steps.keys()) if (types.steps[n].sum) {
    assert.deepEqual([all[n].beats, all[n].cards, all[n].board], [[], all[n - 1].cards, { ...all[n - 1].board, "data-speaker": "" }]);
  }
  assert.deepEqual(types.chapters.map((_, i) => flow(i)), [
    ["B A B 兵士召喚", "B A B カウンター 兵士召喚", "B A A カウンター 兵士召喚"],
    ["A ルールシステム A ダウン", "A ルールシステム A", "A ルールシステム A", "A A A"],
    ["A A A", "A A A 兵士召喚", "A B A 兵士召喚", "A ルールシステム A 兵士召喚", "A A A"],
    ["A A A", "A A A", "A A A"],
    ["B A B 兵士召喚", "B A A ダウン 兵士召喚", "A A A", "A A A ダウン"],
    ["B A B 兵士召喚", "B A B 兵士召喚", "A A A", "A A A 兵士召喚"],
  ]);
  // メインを起こすのは、自分のターンで、ステージが空のときだけ。自分で起こしたら、コストを払う。
  types.steps.forEach((s, n) => {
    const act = s.say && s.stage.length > (types.steps[n - 1].stage.length) ? s.stage[0] : s.say && s.instant;
    if (!act) return;
    const { style, cost } = official.find(({ name }) => name === act), before = types.steps[n - 1], paid = frames(types)[n].beats.filter(({ note }) => note?.startsWith("コスト：")).length;
    assert.ok(style.startsWith("直接"), act);
    if (style.endsWith("メイン")) assert.ok(s.turn === s.say.by && !before.stage.length, act);
    assert.equal(paid, new Set(cost).size, act);
  });
  // 場面を替えたら、前の場面の札は残らず、ライフも始めの枚数に戻る。
  for (const n of types.steps.keys()) if (types.steps[n].scene) {
    assert.deepEqual([all[n].text["ライフA"], all[n].text["ライフB"]], ["ライフ 8", "ライフ 8"]);
    for (const [id, card] of Object.entries(types.table.cards)) assert.equal(places(all[n])[id], types.steps[n].scene[id] ?? card.at, id);
    assert.ok(all[n].beats.every(({ set }) => !Object.keys(set).length));
  }
  assert.match(types.table.cards["b-soldier"].face, /[AJQK]/);
  const moving = structuredClone(types), lost = structuredClone(types);
  const first = types.steps.findIndex((s) => s.chapter === 2);
  moving.steps[first].moves = { five: "ステージ" };
  lost.steps[first].scene.unknown = "手札";
  for (const [wrong, text] of [[moving, "新しい場面では札を動かせません"], [lost, "場面の、知らない札か場所"]]) assert.ok(tableErrors(wrong).some((error) => error.includes(text)), text);
});

test("始めのやり取り：公式ルールの会話と同じ順に重なり、後から出したほうから実行する", () => {
  const talk = story.steps.filter((s) => s.talk), all = frames(story), ids = ["up", "down", "stop", "stop-2", "hero"];
  // 画面に引いた文と会話が、公式ルールに今もあるか。変わったら、図と文を見直す。
  const quote = readFileSync(new URL("../src/pages/quick-start.astro", import.meta.url), "utf8").match(/const quote = "([^"]+)"/)[1];
  assert.ok(rst("appendix/design-notes.rst").includes(quote), quote);
  const said = [...rst("common/common-action.rst").matchAll(/- \*\*([AB])(?:くん|さん)\*\*：「(.+)」/g)].map(([, by, text]) => by + text.replace(/[、。・！（）()\s]/g, ""));
  const plain = (by, text) => by + text.replace(/[、。・！（）()\s]/g, "");
  assert.deepEqual(talk.flatMap(({ say }) => !say ? [] : [...(say.reply ? [plain("A", say.reply)] : []), plain(say.by, say.text)]), said);
  assert.deepEqual(talk.map((s) => s.stage.join(" ")), ["", "アップ", "ダウン アップ", "カウンター ダウン アップ", "カウンター カウンター ダウン アップ", "ダウン アップ", "", ""]);
  assert.deepEqual(ids.map((id) => places(all[7])[id]), ["実行済み", "実行済み", "打ち消し", "実行済み", "実行済み"]);
  // カウンターには、打ち消すカードの数字以上が要る。ダウンで、強さが0以下になる。
  const size = (id) => Number(story.table.cards[id].face.slice(1));
  assert.ok(size("stop") >= size("down") && size("stop-2") >= size("stop") && size("hero") - size("down") <= 0);
  assert.ok(all.slice(8).every((f) => !f.board["data-talk"] && !f.text.reply));
});

test("ダメージ判定のまとめ：公式の文のとおり", () => {
  const act = original("act.yaml");
  for (const text of ["アタッカーとブロッカーの数字を比較し、小さい方を墓地に移す。数字が同じ場合は両方を墓地に移す。1体のアタッカーに対して複数のブロッカーがいる場合、ブロッカーの合計数字と比較する。", "-1. 防壁を表にし、防壁が次の条件に当てはまる場合、アタッカーを墓地に移す。\n        --A. 防壁がJokerの場合\n        --B. 防壁のカードに記載されている数字と同じ数字がアタッカーのカードに含まれている場合\n        -2. 防壁を墓地に移す。", "3. アタッカーをブロックするブロッカーが場に存在しない場合、アタッカーの数字だけ対戦相手にダメージを与える。", "・兵士でブロックする場合、1アタッカーに対して複数の兵士を指定できる。", "Joker,A,J,Q,Kのカードが自分の場から墓地に移るたびに1枚につき1回誘発する。"]) assert.ok(act.includes(text), "公式の文が変わりました。src/lib/judge.mjs と src/components/Judge.astro を見直します：" + text);
  const lost = (...pair) => { const { attack, block, damage } = judge(...pair); return [attack, block, damage]; };
  assert.deepEqual([lost(["♦9"], ["♠6"]), lost(["♦6"], ["♠9"]), lost(["♦9"], ["♣9"])], [[false, true, 0], [true, false, 0], [true, true, 0]]);
  assert.deepEqual([lost(["♦9"], ["♥6", "♥8"]), lost(["♦9"], ["♥4", "♠5"]), lost(["♦9"], ["♥2", "♣3"])], [[true, false, 0], [true, true, 0], [false, true, 0]]);
  assert.deepEqual([lost(["♦9"], ["♦3"], true), lost(["♦9"], ["♠K"], true), lost(["♦9"], ["♣9"], true), lost(["♦9"], ["Joker"], true), lost(["♠J", "♠A"], ["♦A"], true), lost(["♠J", "♠A"], ["♦Q"], true)], [[false, true, 0], [false, true, 0], [true, true, 0], [true, true, 0], [true, true, 0], [false, true, 0]]);
  assert.deepEqual([lost(["♦9"], []), lost(["♠J", "♠A"], [])], [[false, false, 9], [false, false, 12]]);
  // 装備の例は、公式の条件（同じスート）に合う組にする。
  assert.ok(act.includes("actTarget: キーカードとスートが等しい自分の兵士1体"));
  const gears = [...readFileSync(new URL("../src/components/Judge.astro", import.meta.url), "utf8").matchAll(/attack: \["(.)[^"]*", "(.)/g)];
  assert.ok(gears.length && gears.every(([, under, over]) => under === over));
  // 攻撃の例も、同じ結果になる。
  const { battle, table, steps } = find("attack"), gone = Object.keys(steps.at(-1).moves), face = (id) => table.cards[id].face;
  for (const { attacker, blocker } of battle) assert.deepEqual(lost([face(attacker)], [face(blocker)], table.cards[blocker].kind === "防壁").slice(0, 2), [gone.includes(attacker), gone.includes(blocker)]);
});

test("アクションリストの読み方：公式のデータと手順のとおり", () => {
  const direct = official.filter(({ style }) => style.startsWith("直接"));
  // 手札から引く表は、キーカードの欄から作る。欄がないものは、ActionList.astro の keys に書いてある。
  assert.deepEqual(direct.filter(({ key }) => !key).map(({ id }) => id), ["end", "attack", "setBulwark"], "キーカードの欄がないアクションが変わりました。src/components/ActionList.astro の keys を見直します");
  assert.deepEqual(direct.filter(({ key }) => key && !/^(Joker|[♠♥♦♣]＋[♠♥♦♣]|[♠♥♦♣]?(A|10|[2-9JQK])(〜(A|10|[2-9JQK]))?)$/.test(shortKey(key))).map(({ name, key }) => name + "：" + key), [], "キーカードの書き方が変わりました。src/lib/actions.mjs の shortKey を見直します");
  assert.deepEqual([...new Set(official.flatMap(({ cost }) => [...cost]))].sort(), ["B", "D", "L"], "コストの種類が変わりました。src/components/ActionList.astro の説明を見直します");
  assert.deepEqual(["アップ", "防壁破壊", "サーチ"].map((name) => shortKey(official.find((act) => act.name === name).key)), ["♥A〜10", "♥＋♦", "Joker"]);
  const deck = entryDeck(original("frame.yaml")).flatMap(({ suit, ranks }) => ranks.map((rank) => suit + rank));
  assert.equal(new Set(deck).size, 16); assert.ok(deck.every((card) => /^[♠♥♦♣](A|10|[2-9JQK])$/.test(card)), deck.join());
  // 数字が限られた2枚組は、縮めて落とさない。
  assert.equal(shortKey("♥A〜10 と ♦A〜10"), "♥A〜10＋♦A〜10");
  assert.equal(official.find(({ name }) => name === "アップ").cost, "D", "読み方の見本（アップ）のコストが変わりました。src/components/ActionList.astro の見本を見直します");
  // 始め方、進め方、読み方の文は手で書いたので、もとの公式の文が変わったら、見直す。続きの文は、順番も確かめるので、つなげて比べる。
  const act = original("act.yaml"), once = "actActCond: プレイヤーは、1ターンに1回までこのアクションを起こすことができる。";
  for (const [text, blocks] of [
    [original("frame.yaml").split("frameId: entry16")[1].split("- name:")[0], [`start: |-
      #. デッキをシャッフルする。
      #. デッキをライフとし、配置図の場所に伏せておく。
      #. ライフの一番上のカード7枚引き手札とする。
      #. :numref:\`common_gamestart_preset\` に従ってプリセットする。
      #. :numref:\`common_gamestart_first\` に従って先攻プレイヤーを決定する。
      #. :numref:\`common_gamestart_start\` に従ってゲームを開始する。

`]],
    [rst("common/common.rst"), ["#. ライフの一番上のカードを裏向きにして「防壁」として場に出す。\n#. 続けてライフの次のカードを表向きにして「兵士」として場に出す。", "#. 両者ライフの一番上のカードを表向きにする。\n#. 数字の大きいプレイヤーが先攻(数値は :numref:`cardrank` を参照)。\n#. 同じ数値の場合、さらにライフの一番上をめくって同様に比較。\n#. 表にしたカードはすべて墓地に移す。\n", "#. 先攻プレイヤーはライフから1枚引いて手札に加える。\n#. 先攻プレイヤーがターンとチャンスを持ち、そのプレイヤーにフォーカスを設定してゲームが開始される", "| A      | 1          |", "| J      | 11         |", "| Q      | 12         |", "| K      | 13         |", "1点につき、ライフが1枚減ります。"]],
    [rst("common/common-action.rst"), ["手順でアクションをリクエストすることができます。\n\n #. 起こすアクションを対戦相手に伝える。\n #. アクションに応じたコストを支払う。\n #. アクションにキーカード条件があれば、条件に合ったカードを手札から出し、キーカードとする。\n #. アクションにキーユニット条件があれば、条件に合ったユニットを指定し、キーユニットとする。\n #. 対象の指定が必要な場合、対象を指定する。\n\n", "記載されていない項目は無視して構いません。", "「メイン」は自分のターンかつステージが空のときに起こせます。\n    「クイック」はいつでも起こすことができます。", "| B (Bulwark)         | 防壁をドライブする                       |", "| L (Life)            | 1点ダメージを受ける                      |", "| D (Discard)         | 手札を1枚捨てる                          |", "全員がパスすると、ステージ上の最後のリクエストを1件解決します。", "リクエストはステージに積まれず、すぐに解決されます。", "リクエストしたプレイヤーがチャンスを持ちます。そのプレイヤーがパスすると、相手にチャンスが移動します。", "チャンスとフォーカスを現在のターンプレイヤーに設定します。\nステージにリクエストが残っている場合、次の1件を解決する前に改めて全員に応答の機会があり、全員のパスが必要です。", "「対象」項目がある場合、記載された条件を満たした対象を指定できなければ、", "キーカードを墓地に移します。\nただし、次の場合はキーカードを墓地に移しません。\n\n  * 効果の中でキーカードを場などのゾーンに出した場合  \n  * 効果の中でキーカードを手札に戻した場合  \n\n", "勝敗はライフを確認し0枚の場合そのプレイヤーは敗北となります。"]],
    [rst("common/common-etc.rst"), ["防壁を置く際は、ライフ側に寄せて配置してください。", "ステージ上にあるリクエストのキーカードは傾けて置いてください。"]],
    [rst("core/core.rst"), ["チャンスを持っている間は何度でもリクエストすることができます。"]],
    [act, ["手札からカード1枚を防壁として", "全員のフォグのカードを、持ち主の墓地に同時に移す。", "自分のターンを終了し、対戦相手にターンを渡す。", "actKey: ♣A〜10\n      actTarget: キーカードが1枚または2枚のリクエスト\n", "・対象のリクエストのキーカードが1枚かつこのリクエストのキーカードの数字が対象のリクエストのキーカードの数字以上\n        ・対象のリクエストのキーカードが2枚\n", "自分の場にいるキャラクターを全てチャージ状態にする。", "ライフの一番上からカードを2枚引き、手札に加える。", "charSize: ユニットカードの数字\n", "charSize: ユニットカードがJなら11,Qなら12,Kなら13\n", "charSize: '1'\n", "charSize: ユニットカードの数字の合計\n"]],
  ]) for (const block of blocks) assert.ok(text.includes(block), "公式の文が変わりました。src/components/ActionList.astro と src/lib/words.ts を見直します：" + block);
  assert.ok(rst("common/common-action.rst").includes("- 対象が存在していない場合\n- 対象が分裂した場合\n- 対象が「対象」項目の条件に合わなくなった場合\n"), "不発になる条件が変わりました。src/pages/retrace.astro と src/lib/words.ts を見直します");
  // 「1ターンに1回まで」なのは、防壁設置とアタックだけ。
  const limited = act.split("actName: ").slice(1).filter((part) => part.includes(once)).map((part) => part.split("\n")[0].trim()).filter((name) => official.some((one) => one.name === name));
  assert.deepEqual(limited, ["アタック", "防壁設置"], "回数の決まりが変わりました。src/components/ActionList.astro を見直します");
});

test("動きの順番：1つずつ動かすと、どの手順も最後の盤面になる", () => {
  for (const c of [...cases, story, types]) {
    const all = frames(c);
    all.slice(1).forEach((frame, n) => {
      if (frame.scene) return;
      const board = { ...all[n].board }, cards = structuredClone(all[n].cards), papers = structuredClone(all[n].papers);
      for (const { set, at, note } of frame.beats) {
        for (const [key, names] of Object.entries(set)) {
          const [from, to] = key === "board" ? [frame.board, board] : key.startsWith("paper-") ? [frame.papers[key.slice(6)], papers[key.slice(6)]] : [frame.cards[key], cards[key]];
          for (const name of names.length ? names : Object.keys(from)) to[name] = from[name];
        }
        if (note) assert.ok(at, note);
      }
      // 話す人は手順の始めに変える。重なりの番号と、解決の枠は、最後に合わせる。
      const rest = ({ style, "data-resolving": _, ...attributes }) => attributes;
      board["data-speaker"] = frame.board["data-speaker"];
      if (frame.board["data-talk"]) Object.assign(board, frame.board);
      assert.deepEqual(board, frame.board);
      assert.deepEqual(Object.values(cards).map(rest), Object.values(frame.cards).map(rest));
      for (const [id, paper] of Object.entries(papers)) if (frame.papers[id]["data-place"] !== "away") assert.deepEqual(paper["data-name"] + paper["data-place"], frame.papers[id]["data-name"] + frame.papers[id]["data-place"]);
    });
  }
});

test("音での解説：動く図の文の全部に、音声がある", () => {
  const voice = read("../src/data/voice.json"), folder = new URL("../public/voice/", import.meta.url);
  const texts = [...cases, story, types].flatMap((c) => [
    ...(c.chapters?.map(({ text }) => text) ?? [c.goal]),
    ...c.steps.map((s) => s.caption ?? s.heading),
    ...frames(c).flatMap((f) => f.beats.flatMap(({ note }) => note || [])),
  ]);
  assert.deepEqual([...new Set(texts)].filter((text) => !voice[text]), [], "文を変えたら、音声を作り直します（README の「音での解説」）");
  assert.deepEqual(Object.keys(voice).filter((text) => !texts.includes(text)), [], "使わなくなった文が、voice.json に残っています");
  assert.deepEqual(readdirSync(folder).sort(), [...new Set(Object.values(voice).map(([name]) => name + ".mp3"))].sort());
});
