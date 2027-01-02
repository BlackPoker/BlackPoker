import { spawnSync } from "child_process";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runPlayableMatch } from "../../cli/support/playableMatch";
import { GameSession, GameSessionStep } from "../../engine/session/GameSession";
import { MatchSetupCoordinator } from "../../engine/session/setup/MatchSetupCoordinator";

/** 決まった手順の対戦を1回、最後まで進める検査（npm run playable:check）のふるまい */

const SIMULATOR_DIR = path.resolve(__dirname, "../../..");
/** 対戦が止まる2つの形：決着した、進まなくなった */
const STOPS: GameSessionStep[] = [
  { type: "FINISHED", result: { winner: "p1", reason: "試験で終わらせた" } },
  { type: "PROGRESSED" },
];

/** 検査を、別のプロセスで動かす。終了コードと、画面に出た文を返す */
function runCheck(command: string) {
  const { status, stdout, stderr } = spawnSync(command, { cwd: SIMULATOR_DIR, shell: true, encoding: "utf-8" });
  return { status, output: stdout + stderr };
}

/** 検査が答える判断を、答えた順に「Turn 1：Player A がアタックをリクエスト」の形で控える（null は、なくても進む判断）。after 回答えた後は、stop で止める */
function watchDecisions(after?: number, stop?: GameSessionStep): (string | null)[] {
  const answered: (string | null)[] = [];
  const submitDecision = GameSession.prototype.submitDecision;
  vi.spyOn(GameSession.prototype, "submitDecision").mockImplementation(function (this: GameSession, response) {
    const { playerId, source, catalog, patterns } = this.pendingDecision!;
    const pattern = patterns[response.selectedPatternRef];
    const requested = catalog.actions[pattern.actionSelectionRef!]?.actionId;
    const actionId = requested ?? this.state.stage.requests.at(-1)?.actionId;
    const name = this.rulePackage.actions.find((action) => action.id === actionId)?.name;
    const how = requested ? "をリクエスト" : pattern.kind === "PASS" ? "にパス" : "の";
    answered.push(
      source.type === "ZONE_TOP_SELECTION"
        ? null
        : `Turn ${this.state.turnCount}：${this.state.players[playerId].name} が${name}${how}`
    );
    const step = submitDecision.call(this, response);
    return answered.length === after ? stop! : step;
  });
  if (after === 0) vi.spyOn(GameSession.prototype, "advance").mockReturnValueOnce(stop!);
  return answered;
}

/** 始まったときの盤面を変えて、検査の対戦を動かす */
function startWith(change: (players: any) => void) {
  const setupMatch = MatchSetupCoordinator.setupMatch;
  vi.spyOn(MatchSetupCoordinator, "setupMatch").mockImplementation((initialState) => {
    const result = setupMatch(initialState);
    change(result.state.players);
    return result;
  });
  return runPlayableMatch();
}

describe("playable:check は、対戦が最後まで進んだときだけ合格になる", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("いつもの対戦を動かすと、3ターン目に Player A が勝って、合格になる", () => {
    const { status, output } = runCheck("npm run playable:check");
    expect(output).toMatch(/Turn 1: [^]*Turn 2: [^]*Turn 3: [^]*対戦結果[^]*勝者: Player A \(p1\)[^]*\[SUCCESS\]/);
    expect(status).toBe(0);
  }, 60000);

  it("1ターン目で決着する対戦を動かすと、止まった所を出して、不合格になる", () => {
    const { status, output } = runCheck("npx vite-node src/tests/fixtures/playableCheck/endsInFirstTurn.ts");
    expect(output).toContain("対戦が途中で止まりました。止まった所：「Turn 1：Player A がエンドをリクエスト」の前");
    expect(output).toContain("対戦の状態：FINISHED（勝者 p1、Player B のライフが0になりました）");
    expect(output).not.toContain("[SUCCESS]");
    expect(status).toBe(1);
  }, 60000);

  it("どの手の前で対戦が決着しても、進まなくなっても、その手を出して、不合格になる", async () => {
    const decisions = watchDecisions();
    await runPlayableMatch();
    vi.restoreAllMocks();
    expect(decisions.length).toBeGreaterThan(30);

    for (let after = 0; after < decisions.length; after++) {
      const next = decisions.slice(after).find((decision) => decision !== null);
      for (const stop of STOPS) {
        watchDecisions(after, stop);
        const stopped = expect(runPlayableMatch(), `${after}回答えた後に ${stop.type} で止まった対戦`);
        await stopped.rejects.toThrow(new RegExp(`止まった所：「${next}.*」の前。対戦の状態：${stop.type}`));
        vi.restoreAllMocks();
      }
    }
  }, 60000);

  it("Player B がツイストのキーカードを持っていないと、選ぶ手がないので、不合格になる", async () => {
    const withoutTwist = startWith(({ p2 }) => (p2.hand = p2.hand.filter((card: any) => card.suit !== "D")));
    await expect(withoutTwist).rejects.toThrow("インデックス: -1");
  });

  it("最後の手順の後も対戦が続いていると、不合格になる", async () => {
    const longer = startWith(({ p2 }) => p2.life.push(...p2.life.slice(1).map((card: any) => ({ ...card, id: `${card.id}-2` }))));
    await expect(longer).rejects.toThrow("FINISHED に到達しませんでした");
  });
});
