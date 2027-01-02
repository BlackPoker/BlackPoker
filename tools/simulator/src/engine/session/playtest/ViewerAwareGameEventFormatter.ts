import { CombatResult } from "../../../domain/rules/DamageJudgeResult";
import { findPlayerZone } from "../../../domain/rules/PlayerZones";
import { getCharacterType, getUnitDisplayName } from "../../rules/characterUtils";
import { formatSuitSymbol } from "../../rules/cardUtils";
import { LifePosition, PlayerKey } from "../../../domain/decision/DecisionSource";
import {
  CanonicalGameEvent,
  CardRevealedEvent,
  LoggedTargetUnit,
  RequestResolvedEvent,
  ZoneShuffledEvent,
} from "../../../domain/log/CanonicalMatchLog";
import {
  PlaytestPresentationEvent,
  PlaytestPresentationEventKind,
  createDeterministicPresentationEventId,
} from "./PlaytestPresentationEvent";
import { effectStepsOf, getPresentationRules } from "./PresentationRules";
import { findLifeLosses, LifeLoss } from "./LifeLog";
import { actionNameOf, describeTargetChange, effectEvents, noEffectReason, targetSparedReason } from "./ResolutionLog";
import { describeSearchedZone } from "./SearchedZone";
import { describeJudgeRule, describePreventedDamage, describePreventedStateChange, findTrumpChanges, trumpActionName } from "./TrumpLog";

function formatCardCodeDisplay(code?: string): string {
  if (!code) return "";
  // 2枚の兵士は「S6+JJoker」のように、つなげて届く
  if (code.includes("+")) return code.split("+").map(formatCardCodeDisplay).join("+");
  if (/joker$/i.test(code)) return "★Joker";
  return code
    .replace(/S/gi, "♠")
    .replace(/H/gi, "♡")
    .replace(/D/gi, "♢")
    .replace(/C/gi, "♣");
}

/** ライフの枚数の文。10枚以上は、持ち主のほかには「10枚以上」とだけ答える（common-etc.rst）。viewer がないときは、2人で見る記録 */
function formatLifeCount(count: number, owner: string, viewer: string | undefined): string {
  return count >= 10 && viewer !== owner ? "10枚以上" : `${count}枚`;
}

/**
 * ダメージ判定の行に書く、兵士の名前（英雄、エースなど）。場にいなければ、墓地に行ったユニットから引く
 * （2枚以上が墓地に行くと、一番上を選んでから判定の記録が出るので、もう場にいない）。
 */
function soldierName(unitId: string, ...states: any[]): string {
  for (const state of states) {
    for (const player of Object.values<any>(state?.players ?? {})) {
      const unit = [...(player?.field ?? []), ...(player?.grave ?? [])].find((u: any) => u?.unitId === unitId);
      if (unit?.kind) return getUnitDisplayName(unit, player.field);
    }
  }
  return "兵士";
}

/** 記録と知らせに書く、ユニットの名前。表の兵士には札を添える（例: 一般兵 ♡6）。伏せた防壁は番号だけで、札は書かない */
function unitName(unit: any, field: readonly any[] = []): string {
  const cards = getCharacterType(unit, getPresentationRules().components) === "soldier" && unit.face !== "down" ? (unit.cards ?? []).map((c: any) => formatCardCodeDisplay(`${c.suit}${c.rank}`)) : [];
  return [getUnitDisplayName(unit, field), cards.join("+")].filter(Boolean).join(" ");
}

/** コストで墓地へ移したユニットの名前。コストで誘発したものが先に解決すると、この遷移の前から墓地にいる */
function sacrificedName(unitId: string, playerKey: string, prevState: any, nextState: any): string {
  const [before, after] = [prevState, nextState].map((state) => state.players?.[playerKey]);
  const unit = [...(before?.field ?? []), ...(before?.grave ?? []), ...(after?.grave ?? [])].find((u: any) => u?.unitId === unitId);
  return unitName(unit, before?.field);
}

/**
 * 解決が終わったリクエストの、対象の名前（例: Player B の 一般兵 ♢3）。効果が起きる前の名前か、もう対象を失っていれば、失う直前の名前（すぐ上の、場を離れた行と同じ）。
 * 対象がプレイヤーのときは書かない（だれに何が起きたかは、ダメージや手札の行に出る）。
 */
function targetName(request: any, states: readonly any[], matchEvents: readonly CanonicalGameEvent[], playerName: (key: string) => string): string | undefined {
  const [target] = request.targets ?? [];
  if (target?.type === "request") {
    const found = states.flatMap((s) => [...(s.stage?.requests ?? []), ...(s.stage?.history ?? [])]).find((r) => r.id === target.requestId);
    return found && `${playerName(found.controller)} の「${actionNameOf(found.actionId)}」`;
  }

  let named: LoggedTargetUnit | undefined;
  for (const e of matchEvents) {
    if (e.type === "request.created" && e.requestId === request.id) named = e.targetUnit;
    if (e.type === "decision.responded") named = e.targetUnits?.[request.id] ?? named;
  }
  return named && `${playerName(named.playerId)} の ${named.name}${named.cardCode ? ` ${formatCardCodeDisplay(named.cardCode)}` : ""}`;
}

/** ライフの札が、引いたのでもダメージでもなく動いたときの文 */
const LIFE_MOVED: Record<Exclude<LifeLoss["kind"], "draw" | "damage">, string> = { toGrave: "墓地へ送られました", toField: "場に出ました" };

/** 場を離れたユニットの行き先（墓地のほか）と、知らせに書く言葉 */
const RETURNED: Record<string, string> = { life: "ライフへ", hand: "手札へ" };

/** 場からライフへ戻ったユニットの、置いた所。次に引くカードが変わる */
const LIFE_POSITION: Record<LifePosition, string> = { top: "ライフの一番上へ", bottom: "ライフの一番下へ" };

/**
 * 閲覧プレイヤー（viewerPlayerId）の視点に応じた構造化ゲームログを生成します。
 * Human vs AI において、相手（AI）の非公開情報（手札カード名、10枚以上のライフ正確数等）が
 * 通常ログに漏洩することを防止します。
 *
 * 戻り値は PlaytestPresentationEvent[] であり、FormattedLogEntry[] と完全な後方互換性を持ちます。
 */
export class ViewerAwareGameEventFormatter {
  /**
   * 前後の State と解決アクション情報から、閲覧者視点に合わせたプレゼンテーションイベント配列を生成します。
   * viewerPlayerId が undefined の場合は、2人で1つの記録を見る対戦（Pass-and-Play）用です。2人とも見てよいものだけを出力します。
   * canonicalEvents は、この遷移の間の記録。matchEvents は、対戦の初めからの記録（判断をまたぐ解決の、始まりを見るため）です。
   */
  static formatStateTransition(
    prevState: any,
    nextState: any,
    viewerPlayerId?: PlayerKey,
    canonicalEvents?: readonly CanonicalGameEvent[],
    matchEvents: readonly CanonicalGameEvent[] = canonicalEvents ?? []
  ): PlaytestPresentationEvent[] {
    if (!prevState || !nextState) return [];

    const stateVersion = nextState.stateVersion ?? nextState.version ?? 1;

    // 行は種類ごとに作り、最後に、起きた順（対戦の記録の何番目か）に並べる。行を作る前に、その位置を at に入れる。
    // 同じ位置の行は、作った順のまま。この遷移より前に始まっていたことは -1（一番前）になる
    const events: Omit<PlaytestPresentationEvent, "id">[] = [];
    const positions = new Map<Omit<PlaytestPresentationEvent, "id">, number>();
    let at = 0;
    const indexOf = (test: (e: CanonicalGameEvent, index: number) => boolean) => (canonicalEvents ?? []).findIndex(test);

    const createEvent = (
      kind: PlaytestPresentationEventKind,
      message: string,
      level: "info" | "action" | "event" | "system",
      extra: Partial<PlaytestPresentationEvent> = {}
    ): Omit<PlaytestPresentationEvent, "id"> => {
      const event = { stateVersion, kind, message, level, ...extra };
      positions.set(event, at);
      return event;
    };

    const getPlayerName = (pKey: string) => {
      return nextState.players?.[pKey]?.name || (pKey === "p1" ? "Player A" : "Player B");
    };

    /** 効果のもとのアクションの名前。演出の見出しにする */
    const sourceActionName = (requestId: string | undefined): string | undefined => {
      const started = matchEvents.find((e) => e.type === "request.resolve.started" && e.requestId === requestId);
      return started?.type === "request.resolve.started" ? actionNameOf(started.actionRef) : undefined;
    };

    // 1. ターン交代の検知
    const turnChangedAt = indexOf((e) => e.type === "turn.changed");
    if (prevState.turnPlayer !== nextState.turnPlayer) {
      at = turnChangedAt;
      const nextTPName = getPlayerName(nextState.turnPlayer);
      events.push(
        createEvent(
          "TURN_CHANGED",
          `[TURN] ターン交代: ${nextTPName} (${nextState.turnPlayer}) の手番になりました (Turn ${nextState.turnCount})`,
          "info",
          {
            actorPlayerId: nextState.turnPlayer,
            actorName: nextTPName,
          }
        )
      );
    }

    // 1.5. 新規 Stage リクエスト積載 & コスト支払いの検知
    let paidLifePlayerKey: string | null = null;
    let paidLifeCount = 0;
    /** コストで drive にした防壁と、その位置。向きが変わったことは、対戦の記録に残らない */
    const drivenAt = new Map<string, number>();

    /** コストを払った位置。札を動かして払うと、リクエストの記録より前になる */
    const paidAt = (requestId: string) => {
      const created = indexOf((e) => e.type === "request.created" && e.requestId === requestId);
      const firstPaid = indexOf((e) => e.type === "card.moved" && e.cause?.type === "cost");
      return firstPaid >= 0 && firstPaid < created ? firstPaid : created;
    };

    /** 捨てた手札の、見る人に見える名前。見えなければ空 */
    const nameDiscards = (playerKey: string, cardIds: readonly string[], lifeCount = 0): string => {
      const nameOf = (cardId: string) => {
        const card = (prevState.players?.[playerKey]?.hand || []).find((c: any) => c.id === cardId);
        return formatCardCodeDisplay(card?.code || (card?.suit && card?.rank ? `${card.suit}${card.rank}` : cardId));
      };
      const isShared = viewerPlayerId === undefined;
      if (viewerPlayerId === playerKey || (isShared && cardIds.length === 1 && lifeCount === 0)) return cardIds.map(nameOf).join(", ");
      // 2枚以上をまとめて捨てるか、ライフも一緒に払うと、相手に見えるのは、払った人が選んだ墓地の一番上の1枚だけ（公開レベル：墓地の一番上のカード）。選ぶ前は、どれも見えない
      const top = isShared ? cardIds.find((id) => id === nextState.players?.[playerKey]?.graveTopCardId) : undefined;
      return top ? `一番上は ${nameOf(top)}` : "";
    };
    const describeDiscards = (playerKey: string, cardIds: readonly string[], lifeCount = 0): string => {
      const names = nameDiscards(playerKey, cardIds, lifeCount);
      const isAll = names !== "" && !names.startsWith("一番上は");
      return `手札破棄: ${isAll ? names : `${cardIds.length}枚`} → 墓地${names && !isAll ? `（${names}）` : ""}`;
    };

    // コストの行は、払ったとき（リクエストしたとき）の遷移に書く。
    // 即時のアクションはステージに積まれず、通常のアクションも、コストで何かが誘発すると、それが終わってからステージに積まれる。
    // この遷移の終わりにステージにないものは、対戦の記録から書く
    const prevStageReqIds = new Set(prevState.stage?.requests?.map((r: any) => r.id) || []);
    const nextStageReqs = nextState.stage?.requests || [];
    const createdIds = new Set((canonicalEvents ?? []).flatMap((e) => (e.type === "request.created" ? [e.requestId] : [])));
    for (const created of canonicalEvents ?? []) {
      if (created.type !== "request.created" || nextStageReqs.some((r: any) => r.id === created.requestId)) continue;
      const cost = getPresentationRules().actions.find((a) => a.id === created.actionRef)?.cost;
      if (!cost) continue;
      const payer = created.controller;
      at = paidAt(created.requestId);
      const paid = (zone: string): string[] => (canonicalEvents ?? []).flatMap((e) =>
        e.type === "card.moved" && e.cause?.type === "cost" && e.from.kind === "zone" && e.from.playerId === payer && e.from.zone === zone ? [e.cardId] : []
      );
      const discards = paid("hand");
      const lifeCount = paid("life").length;
      const prevField = prevState.players?.[payer]?.field || [];
      const sacrificedCardIds = paid("field");
      const sacrificed = prevField.filter((u: any) => u.cards?.some((c: any) => sacrificedCardIds.includes(c.id)));
      // 効果でドライブしたユニット（交渉）を、コストと数えない
      const driven = !cost.includes("B") ? [] : (nextState.players?.[payer]?.field || []).filter((u: any) =>
        u.state === "drive" && prevField.some((p: any) => p.unitId === u.unitId && p.state === "charge")
      );
      const keyUnit = created.keyUnitId && prevField.find((u: any) => u.unitId === created.keyUnitId);
      for (const u of keyUnit ? [...driven, keyUnit] : driven) drivenAt.set(u.unitId, at);
      const parts = [
        keyUnit && `キーユニット ${unitName(keyUnit, prevField)} をdrive`,
        discards.length > 0 && describeDiscards(payer, discards, lifeCount),
        driven.length > 0 && `防壁 ${driven.length}枚をdrive`,
        lifeCount > 0 && `${lifeCount}点ダメージ`,
        sacrificed.length > 0 && `ユニット ${sacrificed.length}体破壊 (${sacrificed.map((u: any) => unitName(u, prevField)).join(", ")})`,
      ].filter(Boolean);
      if (parts.length === 0) continue;
      if (lifeCount > 0) {
        paidLifePlayerKey = payer;
        paidLifeCount += lifeCount;
      }
      events.push(createEvent("COST_PAID", `[COST] ${getPlayerName(payer)} がコストを支払いました: ${parts.join(" / ")}`, "action", {
        actorPlayerId: payer as PlayerKey, actorName: getPlayerName(payer), requestId: created.requestId, sourceRequestId: created.requestId,
      }));
    }

    for (const req of nextStageReqs) {
      // 前の遷移で払ったコストは、もう書いた
      const isPaidBefore = canonicalEvents !== undefined && !createdIds.has(req.id);
      if (!prevStageReqIds.has(req.id) && !isPaidBefore) {
        const costPayment = req.selectedCostPayment;
        if (costPayment) {
          const cName = getPlayerName(req.controller);
          const parts: string[] = [];
          at = paidAt(req.id);

          if (costPayment.drivenKeyUnitId) {
            const field = prevState.players?.[req.controller]?.field || [];
            const keyUnit = field.find((u: any) => u.unitId === costPayment.drivenKeyUnitId);
            if (keyUnit) parts.push(`キーユニット ${unitName(keyUnit, field)} をdrive`);
            drivenAt.set(costPayment.drivenKeyUnitId, at);
          }

          if (costPayment.discardedCardIds && costPayment.discardedCardIds.length > 0) {
            parts.push(describeDiscards(req.controller, costPayment.discardedCardIds, costPayment.lifeCount));
          }

          if (costPayment.drivenBulwarkUnitIds && costPayment.drivenBulwarkUnitIds.length > 0) {
            parts.push(`防壁 ${costPayment.drivenBulwarkUnitIds.length}枚をdrive`);
            for (const id of costPayment.drivenBulwarkUnitIds) drivenAt.set(id, at);
          }

          if (costPayment.lifeCount && costPayment.lifeCount > 0) {
            parts.push(`${costPayment.lifeCount}点ダメージ`);
            paidLifePlayerKey = req.controller;
            paidLifeCount += costPayment.lifeCount;
          }

          if (costPayment.sacrificedUnitIds && costPayment.sacrificedUnitIds.length > 0) {
            const names = costPayment.sacrificedUnitIds.map((id: string) => sacrificedName(id, req.controller, prevState, nextState));
            parts.push(`ユニット ${names.length}体破壊 (${names.join(", ")})`);
          }

          if (parts.length > 0) {
            events.push(
              createEvent(
                "COST_PAID",
                `[COST] ${cName} がコストを支払いました: ${parts.join(" / ")}`,
                "action",
                {
                  actorPlayerId: req.controller,
                  actorName: cName,
                  requestId: req.id,
                  sourceRequestId: req.id,
                }
              )
            );
          }
        }
      }
    }

    // 2. Stage リクエスト解決の検知
    const calculatedDamageByPlayer: Record<string, number> = {};
    const prevStageHistory = prevState.stage?.history || [];
    const nextStageHistory = nextState.stage?.history || [];
    let newlyResolved: any[] = [];
    /**
     * 解決の行を置く位置。解決の始まりに置いて、見出しにする（解決 → その中で起きたこと）。
     * 切札で使えるアクションは、終わりに置く（反撃のダメージ → 反撃が解決）
     */
    const resolvedAt = (res: any) => {
      const type = res.status === "cancelled" ? "request.cancelled" : trumpActionName(res.actionId) ? "request.resolved" : "request.resolve.started";
      return indexOf((e) => e.type === type && e.requestId === (res.id || res.requestId));
    };
    if (nextStageHistory.length > prevStageHistory.length) {
      newlyResolved = nextStageHistory.slice(prevStageHistory.length);
      for (const res of newlyResolved) {
        at = resolvedAt(res);
        const actName = res.action?.name || res.actionId;
        const cName = getPlayerName(res.controller);

        const reqTarget = Array.isArray(res.targets)
          ? res.targets.find((t: any) => t?.type === "request" || t?.selector === "request")
          : undefined;
        const targetRequestId = reqTarget
          ? (reqTarget.requestId || reqTarget.targetRequestId || reqTarget.id)
          : (res as any).targetRequestId;

        const unitTarget = Array.isArray(res.targets)
          ? res.targets.find((t: any) => t?.type === "unit" || t?.selector === "unit")
          : undefined;
        const targetUnitId = unitTarget
          ? (unitTarget.unitId || unitTarget.targetUnitId || unitTarget.id)
          : (res as any).targetUnitId;

        // E-1: キャンセル済みリクエストの正確な表示 ([RESOLVE] ではなく [CANCELLED])
        if (res.status === "cancelled") {
          events.push(
            createEvent(
              "REQUEST_CANCELLED",
              `[CANCELLED] ${cName} の「${actName}」が無効化されました`,
              "event",
              {
                actorPlayerId: res.controller,
                actorName: cName,
                actionId: res.actionId,
                actionName: actName,
                requestId: res.id || res.requestId,
                sourceRequestId: res.id || res.requestId,
                targetRequestId: targetRequestId,
                targetUnitId: targetUnitId,
              }
            )
          );
          // キャンセルされたリクエストは効果・戦闘判定を実行していないため後続スキップ
          continue;
        }

        const resolvedEvent = canonicalEvents?.find((e): e is RequestResolvedEvent => e.type === "request.resolved" && e.requestId === (res.id || res.requestId));
        const noEffect = resolvedEvent && noEffectReason(resolvedEvent, matchEvents, res, nextState);
        const spared = noEffect ? undefined : targetSparedReason(res, nextState);
        const failure = noEffect ? `${noEffect}、効果を発揮せずに` : spared ? `${spared}、対象を墓地へ移せずに` : "";
        const resolvedText = `${failure}解決されました`;
        const target = targetName(res, [prevState, nextState], matchEvents, getPlayerName);
        events.push(
          createEvent(
            "ACTION_RESOLVED",
            `[RESOLVE] 「${actName}」${failure ? "は" : "が"}${resolvedText} (発動者: ${cName}${target ? `、対象: ${target}` : ""})`,
            "event",
            {
              ...(failure && { flash: { badge: "不発", text: resolvedText } }),
              actorPlayerId: res.controller,
              actorName: cName,
              actionId: res.actionId,
              actionName: actName,
              requestId: res.id || res.requestId,
              sourceRequestId: res.id || res.requestId,
              targetRequestId: targetRequestId,
              targetUnitId: targetUnitId,
            }
          )
        );

        const effect = effectEvents(matchEvents, res.id || res.requestId) ?? [];
        for (const text of noEffect ? [] : [...describePreventedDamage(res, prevState, effect, getPlayerName), ...describePreventedStateChange(res, prevState, nextState, getPlayerName)]) {
          events.push(createEvent("TRUMP_EFFECT", `[切札] ${text}`, "event", { sourceRequestId: res.id || res.requestId, flash: { badge: "切札", text } }));
        }

        const remainingCount = nextState.stage?.requests?.length || 0;
        // 即時のアクションはステージに積まれないので、除いたとは書かない
        const isImmediate = (res.action ?? getPresentationRules().actions.find((a) => a.id === res.actionId))?.request?.speed === "immediate";
        if (!isImmediate && remainingCount > 0) {
          const topRemaining = nextState.stage.requests[nextState.stage.requests.length - 1];
          const topRemainingName = topRemaining.action?.name || topRemaining.actionId;
          events.push(
            createEvent(
              "STAGE_REMOVED",
              `[STAGE] Stage TOP から「${actName}」を除去 (残りStage: ${remainingCount}件 - 「${topRemainingName}」)`,
              "info",
              {
                sourceRequestId: res.id || res.requestId,
              }
            )
          );
        }

        // ダメージ判定の詳細ログを出力 (Action ID依存を撤廃し、result.damageJudge.combats の存在で判定)
        if (res.result?.damageJudge?.combats) {
          const combats: CombatResult[] = res.result.damageJudge.combats;
          let combatIdx = 1;
          for (const combat of combats) {
            const atkPlayerName = getPlayerName(combat.attackerPlayerKey);
            const atkCard = formatCardCodeDisplay(combat.attackerCardCode);
            const atkLabel = `${atkPlayerName} の${soldierName(combat.attackerUnitId, prevState, nextState)} [${atkCard}]`;

            if (combat.combatType === "unblocked") {
              const dmg = combat.directDamageAmount ?? combat.attackerInitialSize;
              if (combat.targetPlayerKey && dmg > 0) {
                calculatedDamageByPlayer[combat.targetPlayerKey] =
                  (calculatedDamageByPlayer[combat.targetPlayerKey] || 0) + dmg;
              }
              // E-2: 未ブロック攻撃サイズを明記し、ここでの重複 [DAMAGE] イベントは発行しない (ライフ差分検出側で単一発行)
              events.push(
                createEvent(
                  "DAMAGE_JUDGE",
                  `[DAMAGE_JUDGE] ${combats.length > 1 ? `(${combatIdx}) ` : ""}${atkLabel} は未ブロック (攻撃サイズ: ${dmg})`,
                  "action",
                  {
                    actorPlayerId: combat.attackerPlayerKey as PlayerKey,
                    actorName: atkPlayerName,
                    targetLabel: getPlayerName(combat.targetPlayerKey || ""),
                    calculatedDamage: dmg,
                  }
                )
              );
            } else if (combat.combatType === "soldierVsSoldiers") {
              const blkPlayerName = getPlayerName(combat.blockerPlayerKey || "");
              const blkLabels = (combat.blockerCardCodes || []).map(
                (code, i) => `${blkPlayerName} の${soldierName(combat.blockerUnitIds[i], prevState, nextState)} [${formatCardCodeDisplay(code)}]`
              );
              events.push(
                createEvent(
                  "DAMAGE_JUDGE",
                  `[DAMAGE_JUDGE] ${combats.length > 1 ? `(${combatIdx}) ` : ""}${atkLabel} vs ${blkLabels.join(" + ")}`,
                  "action",
                  {
                    actorPlayerId: combat.attackerPlayerKey as PlayerKey,
                    actorName: atkPlayerName,
                  }
                )
              );
              events.push(
                createEvent(
                  "GENERIC",
                  `[JUDGE_DETAIL] サイズ比較: attacker ${combat.attackerInitialSize} vs blockers ${combat.blockerInitialTotalSize ?? 0}`,
                  "info"
                )
              );
              const judgeRule = describeJudgeRule(combat, prevState, getPlayerName);
              if (judgeRule) {
                events.push(createEvent("TRUMP_EFFECT", `[切札] ${judgeRule}`, "event", { sourceRequestId: res.id || res.requestId, flash: { badge: "切札", text: judgeRule } }));
              }
              if (combat.differenceDamage) {
                const { targetPlayerKey, amount } = combat.differenceDamage;
                calculatedDamageByPlayer[targetPlayerKey] = (calculatedDamageByPlayer[targetPlayerKey] || 0) + amount;
              }

              if (combat.attackerMovedToGrave && combat.blockersMovedToGrave.length > 0) {
                events.push(
                  createEvent(
                    "UNIT_DEFEATED",
                    `[DEFEATED] 結果: 両者死亡 (相打ち)`,
                    "event",
                    {
                      sourceRequestId: res.id || res.requestId,
                    }
                  )
                );
              } else if (combat.attackerMovedToGrave) {
                events.push(
                  createEvent(
                    "UNIT_DEFEATED",
                    `[DEFEATED] 結果: アタッカー死亡 / ブロッカー生存`,
                    "event",
                    {
                      sourceRequestId: res.id || res.requestId,
                    }
                  )
                );
              } else if (combat.blockersMovedToGrave.length > 0) {
                events.push(
                  createEvent(
                    "UNIT_DEFEATED",
                    `[DEFEATED] 結果: ブロッカー死亡 / アタッカー生存`,
                    "event",
                    {
                      sourceRequestId: res.id || res.requestId,
                    }
                  )
                );
              }
            } else if (combat.combatType === "soldierVsBulwark") {
              const blkPlayerName = getPlayerName(combat.blockerPlayerKey || "");
              const bulwarkCode = formatCardCodeDisplay(combat.blockerCardCodes?.[0]);
              events.push(
                createEvent(
                  "DAMAGE_JUDGE",
                  `[DAMAGE_JUDGE] ${combats.length > 1 ? `(${combatIdx}) ` : ""}${atkLabel} vs ${blkPlayerName} の防壁 [${bulwarkCode}]`,
                  "action",
                  {
                    actorPlayerId: combat.attackerPlayerKey as PlayerKey,
                    actorName: atkPlayerName,
                  }
                )
              );
              events.push(
                createEvent(
                  "BULWARK_JUDGE",
                  `[BULWARK_JUDGE] 防壁判定: 防壁数字 ${combat.bulwarkRank || "?"} ${combat.bulwarkMatched ? "一致" : "不一致"}`,
                  "info"
                )
              );

              if (combat.attackerMovedToGrave) {
                events.push(
                  createEvent(
                    "UNIT_DEFEATED",
                    `[DEFEATED] 結果: アタッカー死亡 / 防壁死亡`,
                    "event",
                    {
                      sourceRequestId: res.id || res.requestId,
                    }
                  )
                );
              } else {
                events.push(
                  createEvent(
                    "UNIT_DEFEATED",
                    `[DEFEATED] 結果: 防壁死亡 / アタッカー生存`,
                    "event",
                    {
                      sourceRequestId: res.id || res.requestId,
                    }
                  )
                );
              }
            }
            combatIdx++;
          }
        }
      }
    }

    // 3. ユニット状態トグル (ツイスト等) の検知 (同ターン内)
    // E-4: #eset 等の末尾 slice を廃止し、getUnitDisplayName とプレイヤー名を正規利用
    if (prevState.turnPlayer === nextState.turnPlayer) {
      // コストでなければ、効果で変わっている。効果は、遷移の中で最初に解決しているリクエストのもの
      const resolvingAt = indexOf((e) => e.type === "request.resolve.started" || e.type === "request.resolved");
      // 向きが変わったことは、対戦の記録に残らない。向きを変える命令より前に、リクエストを無効にする命令か、切札の向きを変える命令があれば、
      // その出来事の後に書く（休戦は、無効 → 裏 → チャージ。追撃は、チャージが先）
      const resolving = canonicalEvents?.[resolvingAt] as { actionRef?: string } | undefined;
      const steps = effectStepsOf(resolving?.actionRef).map(([name]) => name);
      const earlier = steps.slice(0, Math.max(0, steps.findIndex((name) => /^set(All)?UnitState$/.test(name))));
      const isTrump = (unitId: string) => ["p1", "p2"].some((key) => (nextState.players?.[key]?.trumps ?? []).some((t: any) => t.unitId === unitId));
      const isEarlier = (e: CanonicalGameEvent) =>
        e.type === "request.cancelled" ? earlier.includes("cancelRequest") : e.type === "unit.transformed" && isTrump(e.sourceUnitId) && earlier.some((name) => /TrumpFace$/.test(name));
      const before = (canonicalEvents ?? []).map(isEarlier).lastIndexOf(true);
      const effectAt = before < 0 ? resolvingAt : before + 0.5;
      /** 兵士や防壁に変わったユニットの向きは、変わったこと（5.4）のすぐ後に書く */
      const transformedAt = new Map((canonicalEvents ?? []).flatMap((e, i) => (e.type === "unit.transformed" ? [[e.sourceUnitId, i + 0.5] as const] : [])));
      for (const pKey of ["p1", "p2"]) {
        const prevUnits = prevState.players?.[pKey]?.field || [];
        const nextUnits = nextState.players?.[pKey]?.field || [];
        const pName = getPlayerName(pKey);

        for (const nu of nextUnits) {
          const pu = prevUnits.find((u: any) => u.unitId === nu.unitId);
          if (pu && pu.state !== nu.state) {
            at = drivenAt.get(nu.unitId) ?? transformedAt.get(nu.unitId) ?? effectAt;
            const fullUnitName = `${pName} の ${unitName(nu, nextUnits)}`;

            // 因果関係の明示 (A. Causality fallbackの一意性)
            // newlyResolved の中でこの unitId を対象とする解決リクエストが「ちょうど1件」の場合のみ紐付け
            let sourceReqId: string | undefined;
            if (newlyResolved && newlyResolved.length > 0) {
              const matchingReqs = newlyResolved.filter((r: any) => {
                const uTarget = Array.isArray(r.targets)
                  ? r.targets.find((t: any) => t?.type === "unit" || t?.selector === "unit")
                  : undefined;
                return uTarget && (uTarget.unitId || uTarget.targetUnitId || uTarget.id) === nu.unitId;
              });
              if (matchingReqs.length === 1) {
                sourceReqId = matchingReqs[0].id || matchingReqs[0].requestId;
              }
              // 複数件または0件の場合は推測禁止 (sourceReqId は undefined)
            }

            events.push(
              createEvent(
                "UNIT_STATE_CHANGED",
                `[STATE] ${fullUnitName} が ${pu.state} → ${nu.state} に切り替わりました`,
                "event",
                {
                  actorPlayerId: pKey as PlayerKey,
                  actorName: pName,
                  unitId: nu.unitId,
                  unitLabel: fullUnitName,
                  fromState: pu.state,
                  toState: nu.state,
                  sourceRequestId: sourceReqId,
                }
              )
            );
          }
        }
      }
    }

    // 3.5. 切札が表・裏・墓地になった
    for (const change of findTrumpChanges(prevState, nextState, viewerPlayerId, getPlayerName, canonicalEvents)) {
      at = change.at;
      events.push(createEvent("TRUMP_CHANGED", `[切札] ${change.text}`, "event", {
        actorPlayerId: change.playerKey as PlayerKey, actorName: getPlayerName(change.playerKey),
        unitId: change.unitId, unitLabel: change.label, toState: change.to, sourceRequestId: change.requestId, actionName: sourceActionName(change.requestId), flash: { badge: "切札", text: change.text },
      }));
    }

    // 3.6. リクエストの対象が変わった
    for (const [index, changed] of (canonicalEvents ?? []).entries()) {
      if (changed.type !== "request.target.changed") continue;
      at = index;
      const { actionName, change } = describeTargetChange(changed, prevState, viewerPlayerId);
      events.push(createEvent("TARGET_CHANGED", `[対象変更] ${getPlayerName(changed.controller)} の「${actionName}」の対象が変わりました: ${change}`, "event", {
        requestId: changed.requestId, sourceRequestId: changed.cause?.requestId, flash: { badge: "対象変更", text: `「${actionName}」の対象: ${change}` },
      }));
    }

    // 3.7. 効果の中で、別のアクションをリクエストした（修繕の「装備」）。だれも選んでいないのにステージに積まれるので、記録に書く
    for (const [index, created] of (canonicalEvents ?? []).entries()) {
      if (created.type !== "request.created" || !created.requestedBy) continue;
      at = index;
      const actorName = getPlayerName(created.controller);
      const request = nextState.stage?.requests?.find((r: any) => r.id === created.requestId);
      const keys = (request?.keyCards ?? []).map((c: any) => formatCardCodeDisplay(`${c.suit}${c.rank}`)).join(", ");
      const text = `「${actionNameOf(created.requestedBy.actionId)}」で ${actorName} が「${actionNameOf(created.actionRef)}」をリクエストしました${keys && ` (キーカード: ${keys})`}`;
      events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", {
        actorPlayerId: created.controller as PlayerKey, actorName, requestId: created.requestId, actionName: actionNameOf(created.requestedBy.actionId), flash: { badge: "リクエスト", text },
      }));
    }

    /** 今、場に出たユニットか。前から場にいたユニットに重ねた札（装備）は、場に出たユニットではない */
    const isNewUnit = (unit: any, playerId: string): boolean => !prevState.players?.[playerId]?.field?.some((u: any) => u.unitId === unit.unitId);

    // 4. ライフ変化 (ダメージ / ドロー / 効果で動いた札) の検知。コストの分は 1.5 に書いた
    // E-2: 算出ダメージと実適用ダメージを明瞭に汎用表示
    for (const pKey of ["p1", "p2"]) {
      const prevLife = Array.isArray(prevState.players?.[pKey]?.life) ? prevState.players[pKey].life.length : 0;
      const nextLife = Array.isArray(nextState.players?.[pKey]?.life) ? nextState.players[pKey].life.length : 0;
      const pName = getPlayerName(pKey);

      const displayLife = (count: number) => formatLifeCount(count, pKey, viewerPlayerId);
      const source = (actionName?: string) => (actionName ? `「${actionName}」で ` : "");

      const pushDraw = (drawCount: number, remaining: number, actionName?: string) => {
        const remainingLifeDisplay = displayLife(remaining);
        events.push(
          createEvent(
            "DRAW",
            `[DRAW] ${source(actionName)}${pName} がライフから ${drawCount}枚 ドローしました (残りライフ: ${remainingLifeDisplay})`,
            "event",
            {
              actorPlayerId: pKey as PlayerKey,
              actorName: pName,
              drawCount,
              remainingLifeDisplay,
            }
          )
        );
      };

      const pushDamage = (diff: number, remaining: number, calc?: number, actionName?: string) => {
        const remainingLifeDisplay = displayLife(remaining);
        events.push(
          createEvent(
            "DAMAGE",
            calc !== undefined && calc !== diff
              ? `[DAMAGE] ${pName} にダメージ適用 (算出ダメージ: ${calc} / 実適用: ${diff}) (残りライフ: ${remainingLifeDisplay})`
              : `[DAMAGE] ${source(actionName)}${pName} に ${diff} ダメージ！ (残りライフ: ${remainingLifeDisplay})`,
            "event",
            {
              actorPlayerId: pKey as PlayerKey,
              actorName: pName,
              damageAmount: diff,
              calculatedDamage: calc ?? diff,
              remainingLifeDisplay,
            }
          )
        );
      };

      const pushMoved = (kind: keyof typeof LIFE_MOVED, cardIds: readonly string[], remaining: number, actionName?: string) => {
        const count = cardIds.length;
        const field: readonly any[] = nextState.players?.[pKey]?.field ?? [];
        const remainingLifeDisplay = displayLife(remaining);
        const placed = kind === "toField" ? field.filter((u) => u.face !== "down" && u.cards?.some((c: any) => cardIds.includes(c.id))) : [];
        // ほかの所の札と合わせて1体になったとき（魔王召喚など）、場に出たことは 5.5 に1回だけ書く。ここは、ライフから減った札だけ
        const combined = placed.flatMap((u) => (isNewUnit(u, pKey) && u.cards.some((c: any) => !cardIds.includes(c.id)) ? u.cards.filter((c: any) => cardIds.includes(c.id)) : []));
        if (combined.length === count) {
          const names = combined.map((c: any) => formatCardCodeDisplay(`${c.suit}${c.rank}`)).join(", ");
          events.push(createEvent("LIFE_MOVED", `[LIFE] ${source(actionName)}${pName} のライフから ${count}枚 (${names}) を使いました (残りライフ: ${remainingLifeDisplay})`, "event", {
            actorPlayerId: pKey as PlayerKey, actorName: pName, remainingLifeDisplay,
          }));
          return;
        }
        const names = placed.map((u) => unitName(u, field));
        const text = `${pName} のライフから ${count}枚${names.length > 0 ? ` (${names.join(", ")}) ` : ""}が${LIFE_MOVED[kind]}`;
        events.push(createEvent("LIFE_MOVED", `[LIFE] ${source(actionName)}${text} (残りライフ: ${remainingLifeDisplay})`, "event", {
          actorPlayerId: pKey as PlayerKey, actorName: pName, remainingLifeDisplay, flash: { badge: `-${count} LIFE`, text },
        }));
      };

      // 対戦の記録から、理由ごとに書く。枚数の差では、理由が分からない。同じ解決でライフに戻った札の分だけ、少なくもなる（死の槍）
      const losses = findLifeLosses(canonicalEvents ?? [], pKey, nextState.players?.[pKey]?.life ?? [], matchEvents);
      for (const { kind, cardIds, remaining, actionName, at: lostAt } of losses) {
        at = lostAt;
        if (kind === "draw") pushDraw(cardIds.length, remaining, actionName);
        else if (kind === "damage") pushDamage(cardIds.length, remaining, actionName ? undefined : calculatedDamageByPlayer[pKey], actionName);
        else pushMoved(kind, cardIds, remaining, actionName);
      }

      // 記録がないときは、枚数の差から書く。始めるときに先攻が引く1枚は、対戦の記録に残らない
      if (losses.length === 0 && prevLife > nextLife) {
        let diff = prevLife - nextLife;
        if (paidLifePlayerKey === pKey) {
          diff = Math.max(0, diff - paidLifeCount);
        }
        if (diff > 0) {
          at = canonicalEvents?.length ?? 0;
          const prevHand = Array.isArray(prevState.players?.[pKey]?.hand) ? prevState.players[pKey].hand.length : 0;
          const nextHand = Array.isArray(nextState.players?.[pKey]?.hand) ? nextState.players[pKey].hand.length : 0;
          if (nextHand > prevHand) pushDraw(nextHand - prevHand, nextLife);
          else if (!canonicalEvents) pushDamage(diff, nextLife, calculatedDamageByPlayer[pKey]);
        }
      }
    }

    // 5. 場を離れたユニットの検知 (ユニット破壊/相打ち、ライフへ戻る)
    // E-4: #eset 等の末尾 slice を廃止
    for (const pKey of ["p1", "p2"]) {
      const prevGrave = Array.isArray(prevState.players?.[pKey]?.grave) ? prevState.players[pKey].grave.length : 0;
      const nextGrave = Array.isArray(nextState.players?.[pKey]?.grave) ? nextState.players[pKey].grave.length : 0;
      const pName = getPlayerName(pKey);
      const nextFieldIds = new Set(nextState.players?.[pKey]?.field?.map((u: any) => u.unitId) || []);

      for (const u of prevState.players?.[pKey]?.field || []) {
        if (nextFieldIds.has(u.unitId)) continue;
        const fullUnitName = `${pName} の ${unitName(u, prevState.players?.[pKey]?.field)}`;
        const unit = { actorPlayerId: pKey as PlayerKey, actorName: pName, unitId: u.unitId, unitLabel: fullUnitName };
        // その札が場から最初に動いた先で決める。戻った札は、続くダメージで墓地へ行くことがあるので、終わった後の置き場では決められない（死の槍）。
        // 裏返って別のユニットになったときは、札が場から動かないので、何も書かない（リバース）
        at = indexOf((e) => e.type === "card.moved" && e.from.kind === "zone" && e.from.zone === "field" && u.cards?.some((c: any) => c.id === e.cardId));
        const left = canonicalEvents?.[at];
        const move = left?.type === "card.moved" ? left : undefined;
        const to = move?.to.kind === "zone" ? move.to.zone : undefined;
        const returned = RETURNED[to ?? ""];
        if (returned) {
          const text = `${fullUnitName} が${move?.lifePosition ? LIFE_POSITION[move.lifePosition] : returned}戻りました`;
          events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", { ...unit, flash: { badge: returned, text } }));
        } else if (canonicalEvents ? to === "grave" : nextGrave > prevGrave) {
          events.push(createEvent("UNIT_DEFEATED", `[DEFEATED] ${fullUnitName} が墓地へ送られました`, "event", unit));
        }
      }
    }

    // 5.3. 効果で捨てた手札（ハンデス、エンドの7枚への調整など）。続けて動いた札を、1回に捨てた分とみる。コストで捨てた分は、[COST] に書いた
    const discards: { playerId: string; cardIds: string[]; from: number; to: number }[] = [];
    for (const [index, moved] of (canonicalEvents ?? []).entries()) {
      if (moved.type !== "card.moved" || moved.cause?.type === "cost" || moved.from.kind !== "zone" || moved.from.zone !== "hand") continue;
      if (moved.to.kind !== "zone" || moved.to.zone !== "grave") continue;
      const { playerId } = moved.from;
      const last = discards[discards.length - 1];
      if (last?.playerId === playerId && last.to === index - 1) {
        last.cardIds.push(moved.cardId);
        last.to = index;
      } else discards.push({ playerId, cardIds: [moved.cardId], from: index, to: index });
    }
    for (const { playerId, cardIds, from } of discards) {
      at = from;
      const names = nameDiscards(playerId, cardIds);
      const text = `${getPlayerName(playerId)} が手札を${cardIds.length}枚捨てました${names ? `（${names}）` : ""}`;
      events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", {
        actorPlayerId: playerId as PlayerKey, actorName: getPlayerName(playerId), flash: { badge: "手札を捨てた", text },
      }));
    }

    // 5.35. 手札から、ライフの一番上か一番下を選んで置いた札（先読み）と、ライフの上から見て、一番下に移した札（援軍）。札の名前は、本人だけが見る
    for (const [index, moved] of (canonicalEvents ?? []).entries()) {
      if (moved.type !== "card.moved" || !moved.lifePosition || moved.from.kind !== "zone" || !["hand", "life"].includes(moved.from.zone)) continue;
      at = index;
      const { playerId } = moved.from;
      const card = viewerPlayerId === playerId ? nextState.players?.[playerId]?.life?.find((c: any) => c.id === moved.cardId) : undefined;
      const [from, verb] = moved.from.zone === "hand" ? ["手札", "置き"] : ["ライフの上から見た", "移し"];
      const text = `${getPlayerName(playerId)} が${from}1枚${card ? `（${formatCardCodeDisplay(`${card.suit}${card.rank}`)}）` : ""}をライフの${moved.lifePosition === "top" ? "一番上" : "一番下"}に${verb}ました`;
      events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", {
        actorPlayerId: playerId as PlayerKey, actorName: getPlayerName(playerId), sourceRequestId: moved.cause?.requestId, flash: { badge: "ライフへ", text },
      }));
    }

    // 5.4. 対象でないユニットが、兵士や防壁に変わった（幻影、ファントムリバース）。対象が変わったこと（リバース）は、リクエストの行で分かる
    const allRequests: any[] = [...nextStageHistory, ...(nextState.stage?.requests ?? []), ...(prevState.stage?.requests ?? [])];
    for (const [index, changed] of (canonicalEvents ?? []).entries()) {
      if (changed.type !== "unit.transformed" || changed.sourceCharacterType === "") continue;
      const unit = prevState.players?.[changed.playerId]?.field?.find((u: any) => u.unitId === changed.sourceUnitId);
      const request = allRequests.find((r) => (r.id || r.requestId) === changed.cause?.requestId);
      if (!unit || request?.targets?.some((t: any) => t.unitId === changed.sourceUnitId)) continue;
      at = index;
      const pName = getPlayerName(changed.playerId);
      const unitLabel = `${pName} の ${unitName(unit, prevState.players[changed.playerId].field)}`;
      const field: readonly any[] = nextState.players?.[changed.playerId]?.field ?? [];
      const [result] = changed.results;
      // 伏せて防壁になった札は、この後で並びが変わることがある。どの防壁になったかは書かない
      const after = result.face === "down" ? "防壁" : unitName(field.find((u) => u.unitId === result.unitId), field);
      const text = `${unitLabel} が ${after}${changed.results.length > 1 ? ` ${changed.results.length}体` : ""} になりました`;
      events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", {
        actorPlayerId: changed.playerId as PlayerKey, actorName: pName, unitId: unit.unitId, unitLabel, sourceRequestId: changed.cause?.requestId, flash: { badge: after === "防壁" ? "防壁へ" : "兵士へ", text },
      }));
    }

    // 5.5. 効果で、表になって場に出たユニット。伏せて出た防壁は、札を書けないので、解決の行だけにする。ライフから出た分は、4 の行に書いた
    /** 何枚かのカードで1体のユニット（2枚組の兵士）は、1行にまとめる */
    const entered = new Set<string>();
    for (const [index, moved] of (canonicalEvents ?? []).entries()) {
      if (moved.type !== "card.moved" || moved.to.kind !== "zone" || moved.to.zone !== "field") continue;
      const from = moved.from.kind === "zone" ? moved.from.zone : undefined;
      const { playerId } = moved.to;
      const field: readonly any[] = nextState.players?.[playerId]?.field ?? [];
      const unit = field.find((u) => u.cards?.some((c: any) => c.id === moved.cardId));
      if (from === "life" || !unit || !isNewUnit(unit, playerId) || unit.face === "down" || entered.has(unit.unitId)) continue;
      entered.add(unit.unitId);
      const origins = new Set((canonicalEvents ?? []).flatMap((e) =>
        e.type === "card.moved" && e.to.kind === "zone" && e.to.zone === "field" && unit.cards.some((c: any) => c.id === e.cardId)
          ? [e.from.kind !== "zone" ? "キーカード" : e.from.zone === "trump" ? "切札" : findPlayerZone(e.from.zone)?.label ?? e.from.zone]
          : []
      ));
      at = index;
      const pName = getPlayerName(playerId);
      const unitLabel = `${pName} の ${unitName(unit, field)}`;
      const text = `${unitLabel} が${origins.size > 1 ? `、${[...origins].join("と")}を合わせて` : from ? `${findPlayerZone(from)?.label ?? from}から` : ""}場に出ました`;
      events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", {
        actorPlayerId: playerId as PlayerKey, actorName: pName, unitId: unit.unitId, unitLabel, sourceRequestId: moved.cause?.requestId, actionName: sourceActionName(moved.cause?.requestId), flash: { badge: "場へ", text, isMain: true },
      }));
    }

    // 6. チャージ状態への復帰検知 (ターン開始時)。ターンが変わって最初に解決するのは、チャージ
    at = indexOf((e, index) => index > turnChangedAt && e.type === "request.resolve.started");
    for (const pKey of ["p1", "p2"]) {
      const prevUnits = prevState.players?.[pKey]?.field || [];
      const nextUnits = nextState.players?.[pKey]?.field || [];
      const pName = getPlayerName(pKey);

      const chargedCount = nextUnits.filter((nu: any) => {
        const pu = prevUnits.find((u: any) => u.unitId === nu.unitId);
        return pu && pu.state === "drive" && nu.state === "charge";
      }).length;

      if (chargedCount > 0 && prevState.turnPlayer !== nextState.turnPlayer) {
        events.push(
          createEvent(
            "CHARGE_RESTORED",
            `[CHARGE] ${pName} のユニット ${chargedCount}体が CHARGE (縦向き) に復帰しました`,
            "info",
            {
              actorPlayerId: pKey as PlayerKey,
              actorName: pName,
            }
          )
        );
      }
    }

    // 7. Canonical Game Event（一過性公開カードなど）の汎用統合
    for (const [index, event] of (canonicalEvents ?? []).entries()) {
      for (const formatted of this.formatCanonicalEvents([event], nextState, viewerPlayerId)) {
        const viewer = event.type === "zone.searched" && (viewerPlayerId ?? event.playerId) === event.playerId ? (event.playerId as PlayerKey) : undefined;
        const text = viewer && describeSearchedZone(canonicalEvents ?? [], index, prevState);
        const shown = viewer && text ? { ...formatted, privateDetail: { viewer, text } } : formatted;
        events.push(shown);
        positions.set(shown, index);
      }
    }

    // 記録がないとき（前後の盤面だけを渡したとき）は、起きた順が分からないので、作った順のまま
    if (canonicalEvents) events.sort((a, b) => positions.get(a)! - positions.get(b)!);
    return events.map((event, index) => ({ ...event, id: createDeterministicPresentationEventId(stateVersion, index, event.kind) }));
  }

  /**
   * Canonical Game Event 配列から、閲覧者視点に合わせたプレゼンテーションイベント配列を生成します。
   * 現在は card.revealed（一過性カード公開イベント）に対応し、将来的にサーチや再会などの公開効果にも共通利用されます。
   */
  static formatCanonicalEvents(
    canonicalEvents: readonly CanonicalGameEvent[],
    state?: any,
    viewerPlayerId?: PlayerKey
  ): PlaytestPresentationEvent[] {
    const events: PlaytestPresentationEvent[] = [];
    if (!canonicalEvents || canonicalEvents.length === 0) return events;

    const stateVersion = state?.stateVersion ?? state?.version ?? 1;
    let localIndex = 0;

    const createEvent = (
      kind: PlaytestPresentationEventKind,
      message: string,
      level: "info" | "action" | "event" | "system",
      extra: Partial<PlaytestPresentationEvent> = {}
    ): PlaytestPresentationEvent => {
      return {
        id: createDeterministicPresentationEventId(stateVersion, localIndex++, kind),
        stateVersion,
        kind,
        message,
        level,
        ...extra,
      };
    };

    const getPlayerName = (pKey: string) => {
      return state?.players?.[pKey]?.name || (pKey === "p1" ? "Player A" : "Player B");
    };

    for (const cev of canonicalEvents) {
      if (cev.type === "card.revealed") {
        const rev = cev as CardRevealedEvent;
        // 切札が表になったことは、[切札] の行に書いてある
        if (findPlayerZone(rev.fromZone)?.key === "trumps") continue;
        const actorName = getPlayerName(rev.revealedBy);
        const suitSymbol = formatSuitSymbol(rev.suit);
        const cardDisplay = `${suitSymbol}${rev.rank}`;

        const zoneDisplay = findPlayerZone(rev.fromZone)?.label ?? rev.fromZone;

        events.push(
          createEvent(
            "GENERIC",
            `[カード公開] ${actorName} が${zoneDisplay}から ${cardDisplay} を公開しました`,
            "action",
            {
              actorPlayerId: rev.revealedBy,
              actorName,
              flash: { badge: "公開", text: `${actorName} が${zoneDisplay}から ${cardDisplay} を公開しました` },
            }
          )
        );
      } else if (cev.type === "units.reordered") {
        const actorName = getPlayerName(cev.playerId);
        const text = `${actorName} が、場の${cev.characterType === "bulwark" ? "防壁" : "キャラクター"}${cev.unitCount}体を並べ替えました`;
        events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", { actorPlayerId: cev.playerId as PlayerKey, actorName, flash: { badge: "並べ替え", text } }));
      } else if (cev.type === "zone.searched") {
        // 探している札は、アクションの文に書いてあるので、相手にも見せる。見た領域のほかの札は、記録にもない
        const actorName = getPlayerName(cev.playerId);
        const [zone, card] = [findPlayerZone(cev.zone)?.label ?? cev.zone, `${formatSuitSymbol(cev.card.suit)}${cev.card.rank}`];
        const text = cev.found ? `${actorName} が${zone}から ${card} を見つけました` : `${actorName} が${zone}を見ましたが、${card} はありませんでした`;
        events.push(createEvent("GENERIC", `[STATE] ${text}`, "event", { actorPlayerId: cev.playerId as PlayerKey, actorName, flash: { badge: "探す", text } }));
      } else if (cev.type === "zone.shuffled") {
        const shuf = cev as ZoneShuffledEvent;
        const actorName = getPlayerName(shuf.playerId);
        const zoneDisplay = findPlayerZone(shuf.zone)?.label ?? shuf.zone;
        const count = shuf.zone === "life" ? formatLifeCount(shuf.cardCount, shuf.playerId, viewerPlayerId) : `${shuf.cardCount}枚`;
        events.push(
          createEvent(
            "GENERIC",
            `[シャッフル] ${actorName} が${zoneDisplay} (${count}) をシャッフルしました`,
            "action",
            {
              actorPlayerId: shuf.playerId,
              actorName,
              flash: { badge: "シャッフル", text: `${actorName} が${zoneDisplay} (${count}) をシャッフルしました` },
            }
          )
        );
      }
    }

    return events;
  }
}

