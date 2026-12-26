// 教材のデータから、手順ごとの盤面を作る。ビルド時の表示、再生、検査が、同じ結果を使う。

/** 札を置ける場所。チャージとドライブは、場での状態。 */
export const PLACES = ["ライフ", "手札", "ステージ", "チャージ", "ドライブ", "墓地"];
/** 仮想の札（まだ実行していないリクエストの印）と、始めのやり取りのカードだけの場所。言う前と、実行した後と、打ち消された後。どれも見えない。 */
const UNSEEN = ["これから", "実行済み", "打ち消し"];
/** カードを配る前の場面だけで使う札か。 */
const early = (card) => Boolean(card.virtual || card.talk);
/** ライフの枚数の書き方。図はAの側から見ているので、相手のBのライフは、公式ルールの「よくある質問」のとおり、10枚以上なら正確には書かない。 */
const lifeOf = (owner, n) => (owner === "B" && n >= 10 ? "10枚以上" : String(n));
/** 盤面の名札。長いときは、隣の札にかからないように、2行にする。 */
const lifeTag = (owner, n) => "ライフ" + (lifeOf(owner, n).length > 2 ? "\n" : " ") + lifeOf(owner, n);
const onField = (place) => place === "チャージ" || place === "ドライブ";

/** 基礎アクションカード。1枚の紙の表と裏。 */
export const PAPERS = {
  attack: { front: "attack.png", back: "block.png", names: ["アタック", "ブロック", "ダメージ判定"] },
  end: { front: "end.png", back: "draw.png", names: ["エンド", "チャージ", "ドロー"] },
};
/** 基礎アクションカードの絵の部分だけを切り出す範囲（印刷用の画像の座標）。
 * @type {Record<string, { file: string, box: string } | undefined>} */
export const ICONS = {
  アタック: { file: "attack.png", box: "122 100 222 222" },
  ダメージ判定: { file: "attack.png", box: "122 388 222 222" },
  ブロック: { file: "block.png", box: "85 152 297 297" },
  エンド: { file: "end.png", box: "85 152 297 297" },
  チャージ: { file: "draw.png", box: "118 100 222 222" },
  ドロー: { file: "draw.png", box: "118 389 222 222" },
};
export const paperOf = (name) => Object.keys(PAPERS).find((id) => PAPERS[id].names.includes(name));

/** 紙を使う手順を、名前・置き場所・使う人で返す。使わない手順は undefined。 */
function paperUse(step, names) {
  const slot = step.stage.findIndex((name) => names.includes(name));
  if (slot >= 0) {
    return { name: step.stage[slot], at: "stage", slot: step.stage.length - 1 - slot, by: step.stagePlayers[slot] };
  }
  if (names.includes(step.instant)) return { name: step.instant, at: "side", slot: 0, by: step.turn };
}

/** ステージの札ごとの段（0が最上段）。同じアクションが重なっても、積んだ順で見分ける。pile は下から順の札。 */
function rowsOf(stage, pile) {
  const rows = stage.map((_, row) => row).filter((row) => !paperOf(stage[row])).reverse();
  return new Map(pile.map((id, i) => [id, rows[i] ?? -1]));
}

/** 手札と墓地の、ずらす幅。手札は、何枚でも少し重ね、3枚からは同じ幅に収める。墓地は、上の3枚だけをずらす。 */
const spread = (place, i, n) => place === "手札" && n > 1 ? ";--f:" + ((i / (n - 1) * (n > 2 ? 1 : .74)).toFixed(2)) : place === "墓地" && n > 3 ? ";--f:" + Math.max(0, i - n + 3) : "";

/** 札の動きに付ける吹き出し。n は一緒に動く枚数、pay はコストとして動くとき。 */
const MOVE_NOTES = {
  "チャージ>ドライブ": ({ pay, kind }) => pay ? `コスト：${kind}を横向きに` : "横向きにする＝使った",
  "ドライブ>チャージ": () => "縦向きに戻す＝また使える",
  "ライフ>墓地": ({ n, pay, life }) => `${pay ? "コスト：" : ""}${n}点ダメージ${life}`,
  "ライフ>手札": ({ n, life }) => `${n}枚引く${life}`,
  "手札>墓地": ({ n, pay }) => `${pay ? "コスト：" : ""}${n}枚捨てる`,
  "手札>ステージ": ({ over }) => over ? "上（右）に重ねる＝割り込み" : "ステージで待つ",
  "これから>ステージ": (move) => MOVE_NOTES["手札>ステージ"](move),
  "ステージ>実行済み": () => "現実に起こり、リクエストは消える",
  "手札>チャージ": () => "場に置く",
  "ステージ>チャージ": ({ kind }) => `解決：${kind}になる`,
};

/**
 * 手順ごとの盤面。board・cards・papers は HTML の属性、text は文字、beats は手順の中で動く順番をそのまま持つ。
 * @param {Pick<import("./catalog").Case, "table" | "steps" | "battle">} c 教材
 * @returns {import("./catalog").Frame[]}
 */
export function frames(c) {
  const { life, cards } = c.table;
  const ids = Object.keys(cards), at = {}, count = {};
  // 手札、墓地、2人で使うステージは、入った順に並べる。
  const ステージ = [];
  const piles = { A: { 手札: [], 墓地: [], ステージ }, B: { 手札: [], 墓地: [], ステージ } };
  /** 始めの盤面に並べる。scene は、table の at と違う場所に置く札。 */
  const lay = (scene = {}) => {
    for (const pile of Object.values(piles).flatMap(Object.values)) pile.length = 0;
    Object.assign(count, life);
    for (const id of ids) {
      at[id] = scene[id] ?? cards[id].at;
      piles[cards[id].owner][at[id]]?.push(id);
    }
  };
  lay();
  /** 今の、ライフと手札の枚数。 */
  const heldNow = () => Object.fromEntries(["A", "B"].flatMap((owner) => [["ライフ" + owner, count[owner]], ["手札" + owner, piles[owner].手札.length]]));
  const papers = Object.keys(PAPERS).filter((id) => c.steps.some((s) => paperUse(s, PAPERS[id].names)));
  let last;

  return c.steps.map((step, n) => {
    const before = c.steps[n - 1];
    if (step.scene) lay(step.scene);
    const held = heldNow(), was = { ...at }, wasRows = rowsOf(before?.stage ?? [], ステージ);
    const moves = Object.entries(step.moves ?? {}), moved = new Set(moves.map(([id]) => id));
    for (const [id, to] of moves) {
      const own = piles[cards[id].owner], from = own[at[id]];
      if (from) from.splice(from.indexOf(id), 1);
      own[to]?.push(id);
      if (at[id] === "ライフ") count[cards[id].owner]--;
      if (to === "ライフ") count[cards[id].owner]++;
      at[id] = to;
    }
    const rows = rowsOf(step.stage, ステージ);
    const pairs = step.combatPhase === "blockers" || step.combatPhase === "result" ? c.battle : [];
    const role = (id) => {
      if (!step.combatPhase || step.combatPhase === "ready") return;
      const pair = c.battle.find((p) => p.attacker === id || p.blocker === id);
      if (!pair) return;
      if (step.combatPhase === "result") return "場に残る";
      if (pair.attacker === id) return "アタッカー";
      if (step.combatPhase === "blockers") return "ブロッカー";
    };
    // 誘発を確かめている間は、残りのリクエストは、まだ解決しない。
    const resolving = step.chance === "ルールシステム" && step.stage.length > 0 && !step.checking;
    const text = { speech: step.say?.text ?? (step.passBy ? "パス" : ""), reply: step.say?.reply ?? "" };
    for (const owner of ["A", "B"]) {
      text["ライフ" + owner] = lifeTag(owner, count[owner]);
      text["手札" + owner] = "手札 " + piles[owner].手札.length;
      // 墓地は、この教材で動いた札だけを見せるので、枚数は書かない。
      text["墓地" + owner] = "墓地";
    }
    const frame = {
      board: {
        "data-turn": step.turn, "data-chance": step.chance, "data-focus": step.focus,
        "data-speaker": step.passBy ?? step.say?.by ?? "", "data-empty": step.empty ? "1" : "",
        "data-pairs": pairs.length ? step.combatPhase : "",
        "data-talk": step.talk ? "1" : "", "data-mood-a": step.mood?.A ?? "", "data-mood-b": step.mood?.B ?? "",
      },
      cards: Object.fromEntries(ids.map((id) => {
        const { owner, kind, request, virtual, talk } = cards[id];
        const place = at[id];
        const i = place === "ステージ" ? step.stage.length - 1 - rows.get(id) : piles[owner][place]?.indexOf(id) ?? 0;
        // 見えるのは、ステージ、墓地、場の兵士、手前の人の手札と、誘発で山札をめくって手札に入れるカード。
        const up = virtual || (step.checking && moved.has(id)) || talk || place === "ステージ" || place === "墓地" || (onField(place) && kind !== "防壁") || (place === "手札" && owner === "A");
        text["tag-" + id] = talk && kind ? owner + "の" + kind : onField(place) ? role(id) ?? kind : place === "ステージ" || early(cards[id]) ? owner + "の\n" + request : "";
        return [id, { "data-place": place, "data-up": up ? "1" : "", "data-resolving": resolving && rows.get(id) === 0 ? "1" : "", "data-role": onField(place) && role(id) ? "1" : "",
          // 実行した札と、打ち消された札は、その場で消える。
          style: ["実行済み", "打ち消し"].includes(place) ? last.cards[id].style : "--i:" + i + spread(place, i, piles[owner][place]?.length) }];
      })),
      papers: Object.fromEntries(papers.map((id) => {
        const { names } = PAPERS[id];
        const now = paperUse(step, names);
        // ステージから取ったあとも使う紙は、次に使う面にして、ステージの外で待つ。まだ使っていない紙は見せない。
        const next = now ?? (c.steps.slice(n + 1).map((s) => paperUse(s, names)).find(Boolean));
        const used = c.steps.slice(0, n).map((s) => paperUse(s, names)).findLast(Boolean);
        const face = next ?? used;
        text["paper-" + id] = now?.at === "stage" ? now.by + "の\n" + now.name : "";
        return [id, {
          "data-name": face.name, "data-by": face.by, "data-place": now ? now.at : next && used ? "side" : "away",
          "data-instant": step.instant === face.name ? "1" : "",
          "data-resolving": resolving && now?.name === step.stage[0] ? "1" : "",
          style: "--i:" + face.slot,
        }];
      })),
      text,
      beats: [],
      ...(step.scene && { scene: true }),
    };
    // 新しい場面では、前の盤面から動かさずに、並べ直した盤面を指して説明する。
    frame.beats = last && !step.scene ? beatsOf({ c, step, before, held, was, wasRows, moves, resolving, rows, frame, last }) : pointing(step.notes);
    last = frame;
    return frame;
  });
}

/** 動かさずに、指して説明する吹き出し。 */
const pointing = (notes = {}) => Object.entries(notes).flatMap(([at, list]) => [list].flat().map((note) => ({ at, note, set: {}, text: {} })));

/** 1手順の中で動く順番。set は変える物と属性の名前（空なら全部）、text は変える文字、note は at の物に付けて一緒に動かす吹き出し。 */
function beatsOf({ c, step, before, held, was, wasRows, moves, resolving, rows, frame, last }) {
  const { cards } = c.table, beats = [], notes = { ...step.notes };
  // 教材の notes に同じ名前があれば、その文を使う。
  const words = (...names) => Object.fromEntries(names.map((name) => [name, frame.text[name]]));
  const beat = (key, note, set, text = {}, at = key) => {
    // 2つ以上書いたときは、1つ目を動くときに、残りを最後に出す。
    const [first = note, ...more] = [notes[key] ?? []].flat();
    beats.push({ at, note: first, set, text });
    if (more.length) notes[key] = more;
    else delete notes[key];
  };
  const quiet = (name, ...gone) => {
    if (frame.board[name] !== last.board[name]) beats.push({ set: { board: [name], ...Object.fromEntries(gone.map((id) => ["paper-" + id, []])) }, text: words(...gone.map((id) => "paper-" + id)) });
  };
  // 始めのやり取りでは、ステージも3つの札も見せないので、だまって変える。
  const talk = step.talk || before.talk;
  if (before.talk && !step.talk) beats.push({ set: { board: ["data-talk", "data-empty", "data-turn", "data-chance", "data-focus", "data-mood-a", "data-mood-b"] }, text: {} });
  quiet("data-empty");

  const paper = Object.keys(frame.papers).find((id) => frame.papers[id]["data-place"] !== "away" &&
    ["data-name", "data-place", "data-instant"].some((k) => frame.papers[id][k] !== last.papers[id][k]));
  const instant = paper && frame.papers[paper]["data-instant"];
  const showPaper = () => {
    const now = frame.papers[paper], from = last.papers[paper]["data-place"], key = "paper-" + paper;
    beat(key, instant ? "即時：すぐに解決" : now["data-place"] === "stage" && from !== "stage" ? "ステージで待つ" : now["data-name"] === "ダメージ判定" ? "裏返して、数字を比べる面に" : `裏返して「${now["data-name"]}」`, { [key]: [] }, words(key));
  };
  if (instant) showPaper();

  // 使い終わった紙を片付け、数字を見比べてから、札を動かす。防壁は、先に表にする。
  if (step.combatPhase === "result") {
    for (const { blocker: id } of c.battle) if (cards[id].kind === "防壁") beat("open-" + id, "表にする", { [id]: ["data-up"] }, {}, id);
  }
  quiet("data-pairs", ...(step.combatPhase === "result" ? Object.keys(frame.papers) : []));
  if (step.combatPhase === "blockers" && before.combatPhase !== "blockers") {
    for (const { attacker, blocker } of c.battle) beat(blocker, cards[attacker].face + "をブロック", { [blocker]: ["data-role"] }, words("tag-" + blocker));
  }

  // 誘発でめくって手札に入れたカードは、次の手順で、だまって伏せる。
  for (const [id, { "data-place": place, "data-up": up }] of Object.entries(frame.cards)) {
    if (place === "手札" && !up && last.cards[id]["data-up"]) beats.push({ set: { [id]: ["data-up"] }, text: {} });
  }

  // 同じ人の同じ動きが続くときは、一緒に動かす。
  const pay = step.say && !step.combatPhase, groups = [];
  for (const [id, to] of moves) {
    const way = was[id] + ">" + to, { owner } = cards[id], group = groups.at(-1);
    if (group?.way === way && group.owner === owner && was[id] !== "ステージ" && !notes[id]) group.ids.push(id);
    else groups.push({ way, owner, ids: [id] });
  }
  const count = { ...held };
  for (const { way, owner, ids } of groups) {
    const [first] = ids, counts = {}, before = count["ライフ" + owner];
    way.split(">").forEach((place, to) => {
      const zone = place + owner;
      if (!(zone in count)) return;
      count[zone] += to ? ids.length : -ids.length;
      counts[zone] = place === "ライフ" ? lifeTag(owner, count[zone]) : `${place} ${count[zone]}`;
    });
    const note = way === "ステージ>墓地" ? (wasRows.get(first) === 0 ? "使い終わって墓地へ" : "無効になって墓地へ")
      : way === "手札>チャージ" && step.instant ? "即時：すぐ場に出る"
      : way === "チャージ>ドライブ" && step.combatPhase ? "横向きにして攻撃"
      : MOVE_NOTES[way]?.({ n: ids.length, pay, kind: cards[first].kind, over: wasRows.size > 0, life: `（ライフ${lifeOf(owner, before)}→${lifeOf(owner, count["ライフ" + owner])}）` }) ?? "墓地へ";
    beat(first, note, Object.fromEntries(ids.map((id) => [id, []])), { ...words(...ids.map((id) => "tag-" + id)), ...counts });
  }

  // ステージで使い終わった紙は、札を合わせる前に片付ける。
  for (const id of Object.keys(frame.papers)) {
    if (step.combatPhase !== "result" && last.papers[id]["data-place"] === "stage" && frame.papers[id]["data-place"] === "away") {
      beat("paper-" + id, "使い終わって片付ける", { ["paper-" + id]: [] }, words("paper-" + id), "mat");
    }
  }

  const label = { turn: "ターン", chance: "チャンス", focus: "フォーカス" };
  const moved = talk ? [] : Object.keys(label).filter((k) => step[k] !== before[k]);
  // 3つの札だけを動かす場面では、ルールシステムから戻るときも、先に、ターンを指して理由を見せる。
  const shown = step.empty && !step.talk && before.chance === "ルールシステム" && moved.includes("chance") && !moved.includes("turn");
  const piece = (key) => {
    const who = step[key];
    beat(key, who === "ルールシステム" ? "だから、チャンスはルールシステムへ"
      : key === "turn" ? `ターンは${who}へ`
      : before.chance === "ルールシステム" ? (key === "focus" && moved.includes("chance") ? `フォーカスも、${who}へ` : shown ? `だから、チャンスは${who}に戻る` : `ターンを持つ${who}へ`)
      : step.passBy ? `${who}が動ける`
      : key === "focus" ? `重ねた${who}から、1周を数え直す`
      : `${label[key]}は${who}へ`, { board: ["data-" + key] });
  };
  if (moved.includes("turn")) piece("turn");
  // チャンスが、フォーカスの指す人に戻る所で、ルールシステムに移る。先に、フォーカスを指して理由を見せる。
  if (moved.includes("chance") && step.chance === "ルールシステム") beat("focus", `次は${step.focus}。フォーカスも${step.focus}＝全員パス`, {});
  if (shown) beat("turn", `ターンを持つのは${step.turn}`, {});
  if (paper && !instant) showPaper();
  for (const k of ["chance", "focus"]) if (moved.includes(k)) piece(k);

  if (resolving) {
    const top = [...rows].find(([, row]) => row === 0)?.[0] ?? "paper-" + paperOf(step.stage[0]);
    beat("top", step.stage.length > 1 ? "一番上（右端）だけ解決" : "これを解決", { [top]: ["data-resolving"] }, {}, top);
  }
  return [...beats, ...pointing(notes)];
}

/** 盤面のデータの食い違いを、{手順, 内容} で返す。なければ空。 */
export function tableErrors(c) {
  const errors = [], cards = c.table?.cards ?? {};
  const bad = (message, n) => errors.push((n === undefined ? "" : `手順${n + 1} `) + message);
  if (![c.table?.life?.A, c.table?.life?.B].every((n) => Number.isInteger(n) && n > 0)) return ["開始時のライフ"];
  for (const [id, card] of Object.entries(cards)) {
    if (!["A", "B"].includes(card.owner) || !(card.virtual ? ["これから"] : card.talk ? ["これから", "チャージ"] : PLACES).includes(card.at)) bad(id + " の持ち主か場所");
  }
  // 防壁は、ライフ側から詰めて置く。ライフは、Aでは右、Bでは左にある。
  for (const owner of ["A", "B"]) {
    const walls = Object.values(cards).filter((card) => card.owner === owner && card.kind === "防壁").map((card) => owner === "A" ? 2 - card.slot : card.slot);
    if (walls.some((far) => far >= walls.length)) bad(owner + " の防壁が、ライフ側から詰まっていません");
  }
  if (c.steps[0].moves) bad("最初の手順では札を動かせません。table の at に書いてください", 0);
  c.steps.forEach(({ scene, moves }, n) => {
    if (scene && c.steps.some((s) => Object.values(PAPERS).some(({ names }) => paperUse(s, names)))) bad("アタックとエンドの紙を使う図では、scene はまだ使えません", n);
    if (scene && moves) bad("新しい場面では札を動かせません。scene に書いてください", n);
    for (const [id, to] of Object.entries(scene ?? {})) if (!cards[id] || early(cards[id]) || !PLACES.includes(to)) bad(`場面の、知らない札か場所 ${id}: ${to}`, n);
  });
  const parts = ["ライフ", "墓地", "手札"].flatMap((zone) => [zone + "A", zone + "B"]);
  c.steps.forEach((s, n) => {
    for (const [id, to] of Object.entries(s.moves ?? {})) {
      if (!cards[id] || !(early(cards[id]) ? ["ステージ", ...UNSEEN] : PLACES).includes(to)) bad(`知らない札か場所 ${id}: ${to}`, n);
    }
    if (s.stage.length !== (s.stagePlayers?.length ?? 0)) bad("ステージのプレイヤー", n);
    if (s.instant !== undefined && (!c.actions.includes(s.instant) || s.stage.includes(s.instant))) bad("即時アクション", n);
    if (s.say !== undefined && (!["A", "B"].includes(s.say.by) || !s.say.text?.trim())) bad("宣言", n);
    if (s.passBy) {
      const next = s.passBy === "A" ? "B" : "A";
      if (s.chance !== (next === s.focus ? "ルールシステム" : next)) bad("パスの後のチャンス", n);
    }
    if (s.checking && s.chance !== "ルールシステム") bad("誘発を確かめている間のチャンス", n);
    if (s.talk && !s.empty) bad("始めのやり取りは、カードを配る前だけ", n);
    if (s.combatPhase && !c.battle) bad("戦闘の組", n);
    for (const [at, note] of Object.entries(s.notes ?? {})) {
      // 空の文は、吹き出しを付けずに動かす。
      if (![note].flat().every((text) => text === "" || text?.trim()) || !(at in cards || parts.includes(at) || ["mat", "lane-main", "lane-quick", "lane-over", "lane-no", "system", "turn", "chance", "focus", "top"].includes(at) || /^paper-(attack|end)$/.test(at) || cards[at.replace(/^open-/, "")]) || (at === "system" && !s.empty)) bad("吹き出し " + at, n);
    }
  });
  for (const pair of c.battle ?? []) if (!cards[pair.attacker] || !cards[pair.blocker]) bad("戦闘の組の札");
  if (errors.length) return errors;

  const at = Object.fromEntries(Object.entries(cards).map(([id, card]) => [id, card.at]));
  const left = { ...c.table.life };
  const pile = Object.keys(at).filter((id) => at[id] === "ステージ");
  c.steps.forEach((s, n) => {
    if (s.scene) {
      for (const id of Object.keys(at)) at[id] = s.scene[id] ?? cards[id].at;
      Object.assign(left, c.table.life);
      pile.splice(0, pile.length, ...Object.keys(at).filter((id) => at[id] === "ステージ"));
    }
    for (const [id, to] of Object.entries(s.moves ?? {})) {
      if (at[id] === to) bad(`${id} は、もう${to}にあります`, n);
      if (at[id] === "ライフ") left[cards[id].owner]--;
      if (to === "ライフ") left[cards[id].owner]++;
      if (at[id] === "ステージ") pile.splice(pile.indexOf(id), 1);
      if (to === "ステージ") pile.push(id);
      at[id] = to;
    }
    const rows = rowsOf(s.stage, pile);
    for (const [row, name] of s.stage.entries()) {
      if (!paperOf(name) && ![...rows.values()].includes(row)) bad(`ステージの${name}の札`, n);
    }
    if (left.A < 0 || left.B < 0) bad("ライフの枚数", n);
    const slots = new Set();
    for (const [id, card] of Object.entries(cards)) {
      const place = at[id];
      if (onField(place)) {
        const key = card.owner + card.kind + card.slot;
        if (!["兵士", "防壁"].includes(card.kind) || ![0, 1, 2].includes(card.slot) || slots.has(key)) bad(id + " の場での種類か位置", n);
        slots.add(key);
      }
      const shown = place === "ステージ" || place === "墓地" || (onField(place) && card.kind === "兵士") || (place === "手札" && card.owner === "A");
      if (place === "ステージ" && early(card) !== Boolean(s.empty)) bad(id + " は、カードを配る前だけ仮想の札にします", n);
      if (shown && !card.virtual && !/^Joker$|^[♠♥♦♣](10|[2-9AJQK])$/.test(card.face ?? "")) bad(id + " の表", n);
      const row = rows.get(id);
      if (place === "ステージ" && (s.stage[row] !== card.request || s.stagePlayers[row] !== card.owner)) bad(`${id} とステージ`, n);
    }
  });
  return errors;
}
