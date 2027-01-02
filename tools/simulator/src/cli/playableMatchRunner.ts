/**
 * `npm run playable:check`
 * 決まった手順の対戦を1回、最後まで進める。途中で止まったら、止まった所を出して終了コード1で終わる。
 */
import { runPlayableMatch } from "./support/playableMatch";

runPlayableMatch().catch((err) => {
  console.error("Playable match check failed:", err);
  process.exit(1);
});
