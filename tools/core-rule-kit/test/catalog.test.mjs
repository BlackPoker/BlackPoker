import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { frames, tableErrors } from "../src/lib/table.mjs";
import { validate } from "../src/lib/validate.mjs";
import { actions, CARDS, costText, keyCards } from "../src/lib/actions.mjs";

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
  assert.deepEqual(notes(all[7]), ["focus 次はA。フォーカスもA＝1周した", "chance だから、チャンスはルールシステムへ", "key-counter-a 一番上（右端）だけ解決"]);
  assert.deepEqual(notes(all[8]), ["key-counter-b 無効になって墓地へ", "key-counter-a 使い終わって墓地へ", "chance ターンを持つAへ"]);
});

const story = read("../src/data/guide.json");
test("使ってみる：盤面に食い違いがなく、1本の対戦としてつながる", () => {
  assert.deepEqual(tableErrors(story), []);
  assert.deepEqual([...new Set(story.steps.map((s) => s.chapter))], story.chapters.map((_, i) => i));
  assert.ok(story.steps.every((s) => s.caption.trim() && s.caption.length <= 33));
  // 再生の前に見せる説明があり、まとまりの長さがそろっている。
  assert.ok(story.chapters.every(({ name, text }, i) => name.trim() && text.trim() && text.length <= 60 && story.steps.filter((s) => s.chapter === i).length <= ([8, 7, 9][i] ?? 7)));
  // 教材と同じ進み方になる。
  const flow = (steps) => steps.map((s) => [s.turn, s.chance, s.focus, ...s.stage].join(" "));
  const all = flow(story.steps);
  assert.deepEqual(all.slice(24, 29), flow(find("soldier").steps));
  // 「割り込めるのはクイックだけ」の手順は、説明だけで、盤面は変わらない。
  assert.equal(all[31], all[30]);
  assert.deepEqual([...all.slice(28, 31), ...all.slice(32, 36)], flow(find("counter").steps));
  assert.deepEqual(all.slice(35, 45), flow(find("turn").steps));
  // 即時は、ステージに置かず、解決した後に、フォーカスがリクエストした人へ移る。誘発では、済むまで何も移らない。
  assert.deepEqual(all.slice(45), ["B B B 兵士召喚", "B A B 兵士召喚", "B A B 兵士召喚", "B A B 兵士召喚", "B A A 兵士召喚", "B A A ダウン 兵士召喚", "B B A ダウン 兵士召喚", "B ルールシステム A ダウン 兵士召喚", "B ルールシステム A 兵士召喚", "B ルールシステム A 兵士召喚", "B B B 兵士召喚"]);
  // 1つ目のまとまりは、始めのやり取り。次の2つは、カードを出さずに、3つの札と、仮想のリクエストだけを動かす。
  assert.deepEqual(story.steps.map((s) => Boolean(s.talk)), story.steps.map((s) => s.chapter < 1));
  assert.deepEqual(story.steps.map((s) => Boolean(s.empty)), story.steps.map((s) => s.chapter < 3));
  assert.deepEqual(all.slice(9, 24), ["A A A", "A A A リクエスト", "A B A リクエスト", "A ルールシステム A リクエスト", "A A A", "A A A", "A B A リクエスト", "A B B リクエスト リクエスト", "A A B リクエスト リクエスト", "A ルールシステム B リクエスト リクエスト", "A A A リクエスト", "A ルールシステム A リクエスト", "A A A", "B B B", "A A A"]);
  const asks = frames(story).map((f) => ["ask-1", "ask-2", "ask-3"].map((id) => f.cards[id]["data-place"] === "ステージ" ? f.cards[id].style.slice(-1) + (f.cards[id]["data-resolving"] && "解決") : "-").join(" "));
  assert.deepEqual(asks.slice(9, 25), ["- - -", "0 - -", "0 - -", "0解決 - -", "- - -", "- - -", "- 0 -", "- 0 1", "- 0 1", "- 0 1解決", "- 0 -", "- 0解決 -", "- - -", "- - -", "- - -", "- - -"]);
  // 仮想の札は、配った後の場面に残らない。カードは、配る前のステージに置けない。
  const stays = structuredClone(story), early = structuredClone(story);
  delete stays.steps[21].moves;
  early.steps[25].empty = true;
  for (const [wrong, id] of [[stays, "ask-2"], [early, "five"]]) assert.ok(tableErrors(wrong).some((text) => text.includes(id + " は、カードを配る前だけ")), id);
  // ルールシステムへ行くのは、1周したとき（フォーカス）。戻るのは、ターンを持つ人。どちらも、先に理由の札を指す。
  const told = frames(story).map(notes);
  assert.deepEqual([told[12], told[13].slice(1)], [["focus 次はA。フォーカスもA＝1周した", "chance だから、チャンスはルールシステムへ", "ask-1 ルールシステムが、これを解決", "system この間は、誰も割り込めない"], ["turn ターンを持つのはA", "chance だから、チャンスはAに戻る"]]);
  assert.deepEqual(told[19].slice(1), ["turn フォーカスはBでも、ターンはA", "chance だから、チャンスはAに戻る", "focus フォーカスも、Aへ"]);
  assert.deepEqual(told[20], ["focus AもBもパス＝1周した", "chance だから、チャンスはルールシステムへ", "ask-2 残りの1件を解決"]);
  assert.deepEqual(told[21], ["ask-2 残りも、実行して消える", "turn ターンを持つのはA", "chance だから、チャンスはAに戻る"]);
  const last = frames(story).at(-1);
  assert.deepEqual([last.text["ライフA"], last.text["ライフB"], last.text["手札B"], places(last).five, places(last).four], ["ライフ 5", "ライフ 6", "手札 2", "チャージ", "墓地"]);
  // 残りのリクエストは、誘発が済むまで解決しない。世代交代は、A・J・Q・K・Jokerが場から墓地へ移ったときに起こり、次の1枚が出るまで墓地へ移す。
  assert.deepEqual([52, 53, 54, 55].map((n) => frames(story)[n].cards[n === 52 ? "eight" : "draw-1"]["data-resolving"]), ["1", "", "", ""]);
  const { cards } = story.table, character = (id) => /[AJQK]/.test(cards[id].face);
  assert.ok(character("b-soldier") && !character("heir-1") && !character("heir-2"));
  assert.ok(1 - cards.eight.face.slice(1) <= 0);
});

const types = read("../src/data/kinds.json");
const official = (short = read("../src/data/actions.json")) => actions(readFileSync(new URL("../../actionlist/original/act.yaml", import.meta.url), "utf8"), short).list;
test("アクションの種類：公式の種類のとおりに動き、どこから見ても場面がそろう", () => {
  assert.deepEqual(tableErrors(types), []);
  assert.deepEqual(types.chapters.map(({ name }) => name), ["直接", "誘発", "通常", "即時", "クイック", "メイン"]);
  // 例にするアクションの、公式の種類（トリガー-スピード-タイミング）に、その名前がある。
  types.chapters.forEach(({ name, example }, i) => assert.equal(official().find((act) => act.name === example).style.split("-")[i >> 1], name, example));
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
    const { style, cost } = official().find(({ name }) => name === act), before = types.steps[n - 1], paid = frames(types)[n].beats.filter(({ note }) => note?.startsWith("コスト：")).length;
    assert.ok(style.startsWith("直接"), act);
    if (style.endsWith("メイン")) assert.ok(s.turn === s.say.by && !before.stage.length, act);
    assert.equal(paid, cost.split("＋").length, act);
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
  const rst = (file) => readFileSync(new URL("../../../source/" + file, import.meta.url), "utf8");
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

test("手札から探す：公式のアクションリストから、カードごとにできることが出る", () => {
  const source = readFileSync(new URL("../../actionlist/original/act.yaml", import.meta.url), "utf8"), short = read("../src/data/actions.json"), { list, total } = actions(source, short);
  assert.ok(list.length < total && list.every(({ group }) => group !== "odd"), "キーカードの書き方が読めないアクションがあります（src/lib/actions.mjs の keyCards）");
  // 短い説明は手で書くので、公式の文が変わったら見直す。見直すまで、画面には公式の文が出る。
  assert.deepEqual(list.filter(({ fresh }) => !fresh).map(({ id, name, stamp }) => `${name}：src/data/actions.json の "${id}" の text を見直し、for を "${stamp}" にします`), []);
  assert.deepEqual(Object.keys(short).filter((id) => !list.some((act) => act.id === id)), [], "公式のライトの一覧から外れたアクションです。src/data/actions.json から消します");
  // 公式の文、注、強さや速攻のどれが変わっても、古い短い説明は画面に出ない。
  for (const [from, to, stale] of [["1ターンに1回までこのアクションを", "1ターンに2回までこのアクションを", "attack setBulwark"], ["      actName: アップ\n", "      actName: アップ\n      actNote: ※カウンターの対象にならない。\n", "up"], ["速攻(キーカードにAが含まれる場合のみ)", "速攻", "attack mountSoldier"]]) {
    assert.ok(source.includes(from), from);
    const changed = actions(source.replaceAll(from, to), short).list.filter(({ fresh }) => !fresh);
    assert.deepEqual(changed.map(({ id }) => id).sort().join(" "), stale);
    assert.ok(changed.every(({ id, text }) => text !== short[id].text));
  }
  const names = (card) => list.filter(({ cards }) => cards?.includes(card)).map(({ name }) => name).join(" ");
  for (const [card, want] of Object.entries({
    "♥4": "防壁設置 兵士召喚 装備 アップ 防壁破壊", "♠A": "防壁設置 エース召喚 装備 ダウン 投擲", "♦10": "防壁設置 兵士召喚 装備 ツイスト 防壁破壊",
    "♣K": "防壁設置 英雄召喚 装備 投擲", Joker: "防壁設置 サーチ",
  })) assert.equal(names(card), want, card);
  assert.ok(CARDS.every((card) => names(card)) && CARDS.length === 53);
  assert.deepEqual([costText("BBL"), costText("D"), costText()], ["防壁2体を横向きに＋1点ダメージを受ける", "ほかの手札を1枚捨てる", ""]);
  assert.deepEqual([keyCards("♡A〜10")?.cards.length, keyCards("♡A〜K と ♢A〜K")?.pair, keyCards("♠A〜10 を 2枚"), keyCards("A と J")], [10, { "♥": "♦", "♦": "♥" }, undefined, undefined]);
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
