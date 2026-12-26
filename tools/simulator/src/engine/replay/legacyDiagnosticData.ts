/**
 * #719 より前のシミュレーターで保存した診断データを、今の盤面やログと比べられる形に読み替えます。
 * 比べる前にだけ使い、保存してあるデータそのものは変えません。
 *
 * - 切札の置き場の名前が `trump` だった（今は `trumps`）
 * - 即時の誘発の解決には、効果を行ったかどうかが書かれていなかった（前は、必ず効果を行っていた）
 *
 * 選んだ手の番号（selectedPatternRef）は読み替えません。#718 で選択肢の並び順とユニットの ID が変わったので、
 * それより前のデータの再生は、「記録と違う」と報告されて終わります（別の手を、黙って再生することはありません）。
 */
export function upgradeDiagnosticData(data: any): any {
  if (Array.isArray(data)) return data.map(upgradeDiagnosticData);
  if (!data || typeof data !== "object") return data;

  const copy: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) copy[key] = upgradeDiagnosticData(value);

  if (Array.isArray(copy.trump) && copy.trumps === undefined) {
    copy.trumps = copy.trump;
    delete copy.trump;
  }
  if (copy.type === "actionResolved" && copy.payload && copy.payload.effectExecuted === undefined) {
    copy.payload = { ...copy.payload, effectExecuted: true, effectSkipped: false };
  }
  if (copy.type === "request.resolved" && copy.effectSkipped === undefined) {
    copy.effectSkipped = false;
  }
  return copy;
}
