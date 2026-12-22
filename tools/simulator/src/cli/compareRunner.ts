/**
 * `npm run compare:rules-vnext`
 * 公式の定義と Simulator の定義を比べ、違いがあれば1行ずつ出して終了コード1で終わる。
 */
import {
  compareWithOfficial,
  loadOfficialDefinitions,
  loadSimulatorDefinitions,
  PARITY_EXCEPTIONS,
  PARITY_UNSUPPORTED,
} from "./support/officialYamlParity";

async function main() {
  const lines = compareWithOfficial(loadOfficialDefinitions(), await loadSimulatorDefinitions());

  for (const e of PARITY_EXCEPTIONS) {
    console.log(`例外: ${e.target} の ${e.item}（公式=${e.official} / シミュレーター=${e.simulator}）理由: ${e.reason}`);
  }
  const { frames, actions, characters, fogs, trumps } = PARITY_UNSUPPORTED;
  console.log(
    `未対応: フレーム ${frames.join(", ")}（アクション ${actions.length}、キャラクター ${characters.length}、` +
      `フォグ ${fogs.length}、切札 ${trumps.length}）`
  );

  if (lines.length > 0) {
    console.error(`公式の定義との違いが ${lines.length} 件あります。`);
    for (const line of lines) console.error(line);
    process.exit(1);
  }
  console.log("公式の定義との違いはありません。");
}

main().catch((err) => {
  console.error("エラーが発生しました:", err);
  process.exit(1);
});
