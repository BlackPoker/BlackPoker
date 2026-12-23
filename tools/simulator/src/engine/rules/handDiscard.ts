import type { CommandContext } from "./CommandRegistry";
import type { EffectInterpreter } from "./EffectInterpreter";

/**
 * 「手札を捨てた」出来事を起こす。1回に捨てた分で1つ（内乱の暴動が、枚数×2点のダメージを与える）。
 * 呼ぶのは、公式の文が「捨てる」と書く所だけ：コスト D（CostResolver）と、命令 discardCards。
 * キーカードとして出す、場やライフへ移す、解決したキーカードが墓地へ行く、は「捨てる」ではない。
 * 出来事は記録に残るので、捨てた札の名前は入れない。
 */
export function announceHandDiscard(
  effectInterpreter: Pick<EffectInterpreter, "dispatchEvent">,
  context: CommandContext,
  playerKey: string,
  count: number,
  cause: { readonly type: "cost" | "effect"; readonly actionId?: string }
): void {
  effectInterpreter.dispatchEvent({ type: "handDiscarded", payload: { playerKey, count, cause } }, context);
}
