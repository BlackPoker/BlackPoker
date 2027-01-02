/**
 * `npm run playable:check` の入口を、Player B のライフ5枚で動かす。
 * 1ターン目の5ダメージで決着するので、検査は手順の途中で止まる。
 */
import { MatchSetupCoordinator } from "../../../engine/session/setup/MatchSetupCoordinator";

const setupMatch = MatchSetupCoordinator.setupMatch;
MatchSetupCoordinator.setupMatch = (initialState) => {
  const result = setupMatch(initialState);
  result.state.players.p2.life.splice(5);
  return result;
};

await import("../../../cli/playableMatchRunner");
