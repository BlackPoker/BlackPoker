// 教材のデータから、手順ごとの盤面を作る。ビルド時の表示、再生、検査が、同じ結果を使う。

/** 札を置ける場所。チャージとドライブは、場での状態。 */
export const PLACES = ["ライフ", "手札", "ステージ", "チャージ", "ドライブ", "墓地"];
const onField = (place) => place === "チャージ" || place === "ドライブ";

/** 基礎アクションカード。1枚の紙の表と裏。 */
export const PAPERS = {
  attack: { front: "attack.png", back: "block.png", names: ["アタック", "ブロック", "ダメージ判定"] },
  end: { front: "end.png", back: "draw.png", names: ["エンド", "チャージ", "ドロー"] },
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

/**
 * 手順ごとの盤面。board・cards・papers は HTML の属性、text は文字をそのまま持つ。
 * @param {any} c 教材
 * @returns {import("./catalog").Frame[]}
 */
export function frames(c) {
  const { life, cards } = c.table;
  const ids = Object.keys(cards);
  const at = Object.fromEntries(ids.map((id) => [id, cards[id].at]));
  // 手札、墓地、2人で使うステージは、入った順に並べる。
  const ステージ = [];
  const piles = { A: { 手札: [], 墓地: [], ステージ }, B: { 手札: [], 墓地: [], ステージ } };
  for (const id of ids) piles[cards[id].owner][at[id]]?.push(id);
  const count = { A: life.A, B: life.B };
  const papers = Object.keys(PAPERS).filter((id) => c.steps.some((s) => paperUse(s, PAPERS[id].names)));

  return c.steps.map((step, n) => {
    const before = c.steps[n - 1];
    const was = { ...at };
    const moves = Object.entries(step.moves ?? {});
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
    const speaker = step.passBy ?? step.say?.by ?? "";
    const grown = step.stage.length - (before?.stage.length ?? 0);
    const added = step.stage.length > 0 && (grown > 0 || (grown === 0 && before.stage[0] !== step.stage[0]));
    const resolving = step.chance === "ルールシステム" && step.stage.length > 0;
    const [chip, chipText] = resolving ? ["解決", step.stage[0]]
      : step.instant ? ["即時", "ステージに置かない"]
      : added ? ["通常", "ステージで待つ"] : ["", ""];
    const text = { speech: step.passBy ? "パス" : step.say?.text ?? "", chip, chipText };
    for (const owner of ["A", "B"]) {
      text["ライフ" + owner] = `ライフ\n${count[owner]}枚`;
      text["手札" + owner] = `手札\n${piles[owner].手札.length}枚`;
      // 墓地は、この教材で動いた札だけを見せるので、枚数は書かない。
      text["墓地" + owner] = "墓地";
    }
    return {
      board: {
        "data-turn": step.turn, "data-chance": step.chance, "data-focus": step.focus,
        "data-moved": before ? ["turn", "chance", "focus"].filter((k) => step[k] !== before[k]).join(" ") : "",
        "data-speaker": speaker, "data-pass": step.passBy ? "1" : "", "data-chip": chip,
        "data-bare": "", "data-full": step.stage.length > 2 ? "1" : "", "data-pairs": pairs.length ? step.combatPhase : "",
        style: "--moves:" + moves.length,
      },
      cards: Object.fromEntries(ids.map((id) => {
        const { owner, kind, request } = cards[id];
        const place = at[id];
        const order = moves.findIndex(([moved]) => moved === id);
        const i = place === "ステージ" ? step.stage.length - 1 - rows.get(id)
          : piles[owner][place]?.indexOf(id) ?? 0;
        // 見えるのは、ステージ、墓地、場の兵士、手前の人の手札。
        const up = place === "ステージ" || place === "墓地" || (onField(place) && kind !== "防壁") || (place === "手札" && owner === "A");
        text["tag-" + id] = onField(place) ? kind + "\n" + (role(id) ?? place) : place === "ステージ" ? owner + " " + request : "";
        return [id, {
          "data-place": place, "data-up": up ? "1" : "", "data-moved": order >= 0 ? "1" : "",
          "data-resolving": resolving && rows.get(id) === 0 ? "1" : "",
          "data-fell": place === "墓地" && onField(was[id]) ? "1" : "",
          style: `--i:${i};--order:${Math.max(order, 0)}`,
        }];
      })),
      papers: Object.fromEntries(papers.map((id) => {
        const { names } = PAPERS[id];
        const now = paperUse(step, names);
        // ステージから取ったあとも使う紙は、次に使う面にして、ステージの外で待つ。
        const next = now ?? (c.steps.slice(n + 1).map((s) => paperUse(s, names)).find(Boolean));
        const last = next ?? c.steps.slice(0, n).map((s) => paperUse(s, names)).findLast(Boolean);
        text["paper-" + id] = now?.at === "stage" ? now.by : "";
        return [id, {
          "data-name": last.name, "data-by": last.by, "data-place": now ? now.at : next ? "side" : "away",
          "data-instant": step.instant === last.name ? "1" : "",
          "data-resolving": resolving && now?.name === step.stage[0] ? "1" : "",
          style: "--i:" + last.slot,
        }];
      })),
      text,
    };
  });
}

/** 札を配る前の場面。ステージマットと3つの目印だけを見せる。 */
export function bare(frame) {
  const board = { ...frame.board, "data-bare": "1", "data-turn": "", "data-chance": "", "data-focus": "", "data-moved": "", "data-speaker": "", "data-chip": "通常" };
  return { ...frame, board, text: { ...frame.text, chip: "中央に", chipText: "ステージマット" } };
}

/** 盤面のデータの食い違いを、{手順, 内容} で返す。なければ空。 */
export function tableErrors(c) {
  const errors = [], cards = c.table?.cards ?? {};
  const bad = (message, n) => errors.push((n === undefined ? "" : `手順${n + 1} `) + message);
  if (![c.table?.life?.A, c.table?.life?.B].every((n) => Number.isInteger(n) && n > 0)) return ["開始時のライフ"];
  for (const [id, card] of Object.entries(cards)) {
    if (!["A", "B"].includes(card.owner) || !PLACES.includes(card.at)) bad(id + " の持ち主か場所");
  }
  // 防壁は、ライフ側から詰めて置く。ライフは、Aでは右、Bでは左にある。
  for (const owner of ["A", "B"]) {
    const walls = Object.values(cards).filter((card) => card.owner === owner && card.kind === "防壁").map((card) => owner === "A" ? 2 - card.slot : card.slot);
    if (walls.some((far) => far >= walls.length)) bad(owner + " の防壁が、ライフ側から詰まっていません");
  }
  if (c.steps[0].moves) bad("最初の手順では札を動かせません。table の at に書いてください", 0);
  c.steps.forEach((s, n) => {
    for (const [id, to] of Object.entries(s.moves ?? {})) {
      if (!cards[id] || !PLACES.includes(to)) bad(`知らない札か場所 ${id}: ${to}`, n);
    }
    if (s.stage.length !== (s.stagePlayers?.length ?? 0)) bad("ステージのプレイヤー", n);
    if (s.instant !== undefined && (!c.actions.includes(s.instant) || s.stage.includes(s.instant))) bad("即時アクション", n);
    if (s.say !== undefined && (!["A", "B"].includes(s.say.by) || !s.say.text?.trim())) bad("宣言", n);
    if (s.passBy) {
      const next = s.passBy === "A" ? "B" : "A";
      if (s.chance !== (next === s.focus ? "ルールシステム" : next)) bad("パスの後のチャンス", n);
    }
    if (s.combatPhase && !c.battle) bad("戦闘の組", n);
  });
  for (const pair of c.battle ?? []) if (!cards[pair.attacker] || !cards[pair.blocker]) bad("戦闘の組の札");
  if (errors.length) return errors;

  const at = Object.fromEntries(Object.entries(cards).map(([id, card]) => [id, card.at]));
  const left = { ...c.table.life };
  const pile = Object.keys(at).filter((id) => at[id] === "ステージ");
  c.steps.forEach((s, n) => {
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
      if (shown && !/^Joker$|^[♠♥♦♣](10|[2-9AJQK])$/.test(card.face ?? "")) bad(id + " の表", n);
      const row = rows.get(id);
      if (place === "ステージ" && (s.stage[row] !== card.request || s.stagePlayers[row] !== card.owner)) bad(`${id} とステージ`, n);
    }
  });
  return errors;
}
