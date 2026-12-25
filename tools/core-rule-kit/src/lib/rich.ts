/** 文の中のカード（♦4 など）を、Simulator と同じ赤と字体で見せる HTML にする。 */
export const rich = (text: string) => text
  .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
  .replace(/([♠♥♦♣])(10|[2-9AJQK])?/g, (_, suit: string, rank = "") => `<span class="pip${"♥♦".includes(suit) ? " red" : ""}"><i>${suit}</i>${rank}</span>`);
