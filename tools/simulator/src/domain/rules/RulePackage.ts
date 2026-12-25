import type { CostPayment } from "../decision/DecisionCatalog";

export type RulePackage = {
  id: string;
  version: string;
  description?: string;
  actions: ActionDefinition[];
  components: ComponentDefinition[];
};

/** 指定した切札などが置いてあること。起動条件と誘発条件の両方で使う */
export interface ActiveComponentCondition {
  readonly relation?: "self" | "opponent";
  readonly zone?: string;
  readonly component?: string;
  readonly componentId?: string;
  readonly face?: "up" | "down";
}

export interface ActionActivationCondition {
  readonly all?: readonly ActionActivationCondition[];
  readonly any?: readonly ActionActivationCondition[];
  readonly turnRelation?: {
    readonly player?: "controller" | "self";
    readonly relation: "turnPlayer" | "nonTurnPlayer";
  };
  readonly zoneState?: {
    readonly player?: "controller" | "opponent" | "turnPlayer" | "self" | string;
    readonly zone: string;
    readonly property: string;
    readonly equals?: any;
    readonly notEquals?: any;
  };
  readonly zoneCount?: {
    readonly player?: "controller" | "opponent" | "turnPlayer" | "self" | string;
    readonly zone: string;
    readonly atMost?: number;
    readonly atLeast?: number;
    readonly equals?: number;
    readonly notEquals?: number;
  };
  readonly activeComponent?: ActiveComponentCondition;
}

export interface ActionTargetCondition {
  readonly relation?: "self" | "opponent" | string;
  readonly owner?: "self" | "opponent" | string;
  readonly component?: string;
  readonly componentType?: "character" | "fog" | "trump" | string;
  readonly characterType?: string;
  readonly state?: "charge" | "drive" | string | string[];
  readonly face?: "up" | "down" | string;
  readonly matchSuitWithKey?: boolean;
  readonly [key: string]: any;
}

/** キーユニット条件（公式の actUnit）。いつも自分の場から1体を選ぶ。label は、与えられたラベル（<…> を持つ） */
export interface KeyUnitCondition {
  readonly characterType?: "soldier" | "bulwark" | string;
  readonly component?: string;
  readonly label?: string;
}

/** 能力 grantLabel：自分の場の、当てはまるユニットがラベルを持つ */
export interface GrantLabelAbility {
  readonly target: { readonly relation: "self"; readonly characterType: "soldier" | "bulwark" | string; readonly suit?: string | readonly string[] };
  readonly label: string;
}

export type ActionDefinition = {
  id: string;
  name: string;
  ruby?: string;
  type: string;
  uncounterable?: boolean;
  request: {
    trigger: "direct" | "triggered" | string;
    speed: "normal" | "immediate" | string;
    timing: "main" | "quick" | "block" | "damageJudge" | string;
    usageLimit?: {
      scope?: "turn" | "match" | string;
      max?: number;
      /** direct なら、直接のリクエストだけを数える。書かなければ、効果の中ではリクエストできない（isRequestableFromEffect） */
      counts?: "direct";
    };
  };
  cost?: string;
  key?: {
    id: string;
    condition?: Record<string, any>;
    conditions?: Array<Record<string, any>>;
    count?: number;
    sameSuit?: boolean;
    sameRank?: boolean;
    visibilityOnRequest?: "public" | "hidden" | string;
  };
  keyUnit?: KeyUnitCondition;
  targets?: Array<{
    id: string;
    type?: string;
    condition?: ActionTargetCondition;
    [key: string]: any;
  }>;
  activationCondition?: ActionActivationCondition;
  text?: {
    /** 誘発条件の文（公式の actTriggerCond） */
    trigger?: string;
    effect?: string;
    ability?: string;
  };
  triggerCondition?: TriggerCondition;
  effect?: EffectCommand[];
};

export type ComponentDefinition = {
  id: string;
  name: string;
  ruby?: string;
  type: "character" | "fog" | "trump" | string;
  zone: string;
  display?: {
    kind?: string;
    [key: string]: any;
  };
  unitCondition?: Record<string, any>;
  properties?: Record<string, any>;
  abilities?: Array<Record<string, any>>;
  /** 切札だけ：この切札を持つプレイヤーの一覧に入れるアクション */
  actions?: readonly string[];
  text?: Record<string, string>;
};

export type EffectCommand =
  | { createFog: Record<string, any> }
  | { summonUnit: Record<string, any> }
  | { selectOption: Record<string, any> }
  | { ifSelection: Record<string, any> }
  | { deployTopCardsAsUnits: Record<string, any> }
  | { [commandName: string]: Record<string, any> };

export type ActionRequestTarget =
  | {
      type: "unit";
      unitId: string;
      kind: string;
      componentId: string;
      targetDefinitionId?: string;
      id?: string;
    }
  | {
      type: "request";
      requestId: string;
      actionId: string;
      targetDefinitionId?: string;
      id?: string;
    }
  | {
      type: "player";
      targetPlayerKey: string;
      name?: string;
      targetDefinitionId?: string;
      id?: string;
    };

import type { DamageJudgeResult } from "./DamageJudgeResult";

export type ActionResolutionResult = {
  damageJudge?: DamageJudgeResult;
  [key: string]: unknown;
};

export type ActionRequest = {
  id: string;
  actionId: string;
  controller: string; // "p1" | "p2"
  keyCards: any[];
  /** キーユニット。場を離れることがあるので、使うときに今の盤面から引く */
  keyUnitId?: string;
  targets?: ActionRequestTarget[];
  cost?: string;
  status: "pending" | "resolving" | "resolved" | "cancelled";
  sequence: number;
  uncounterable?: boolean;
  action?: ActionDefinition;
  triggered?: boolean;
  source?: "requestBuffer";
  sourceEvent?: unknown;
  definitionOwner?: string;
  selectedCostPayment?: CostPayment;
  paidCostSummary?: string;
  /** 効果を発揮する直前に決めた、この効果のダメージを受けないプレイヤー（要塞）。いなければ書かない */
  damagePreventedFor?: readonly string[];
  sourcePatternId?: string;
  /** ほかのアクションの効果の中でリクエストされたときの、そのアクションとリクエスト（修繕の「装備」） */
  requestedBy?: { readonly actionId: string; readonly requestId: string };
  result?: ActionResolutionResult;
  triggerBindings?: Record<string, any>;
};

export type Stage = {
  requests: ActionRequest[];
  history?: ActionRequest[];
};

export type TriggerCondition = {
  event: string;
  condition?: {
    /** コントローラーが、ターンプレイヤーか */
    turnRelation?: {
      relation: "turnPlayer" | "nonTurnPlayer";
    };
    fromZone?: string;
    toZone?: string;
    actionId?: string;
    hasAttacker?: boolean;
    hasAttackerAndBlocker?: boolean;
    characterType?: string;
    /** 出来事 unitMoved の、移ったユニットの種類と持ち主 */
    component?: string;
    owner?: "self" | "opponent";
    cause?: {
      actionId?: string;
      command?: string;
      [key: string]: any;
    };
    combat?: {
      role?: string;
      [key: string]: any;
    };
    activeComponent?: ActiveComponentCondition;
    card?: {
      rank?: string | string[];
      owner?: "self" | "opponent";
    };
    forEach?: {
      path: string;
      as?: string;
      where?: Record<string, any>;
    };
  };
};

export type TriggerMatch = {
  action: ActionDefinition;
  bindings?: Record<string, any>;
};

export type TriggeredActionRequest = {
  id: string;
  actionId: string;
  controller: string;
  keyCards: unknown[]; // anyを徹底排除
  status: "pending" | "resolving" | "resolved" | "cancelled";
  sequence: number;
  action: ActionDefinition;
  sourceEvent?: unknown; // anyを徹底排除
  definitionOwner?: string;
  triggerBindings?: Record<string, any>;
  /**
   * まだ誘発したと決まっていない。「自分の表切札に「内乱」があり」のような、今の置き場の条件（activeComponent）は、
   * 出来事が起きたときのほかに、次の誘発チェックの始めにも見る（TriggerResolver.confirmHeld）
   */
  held?: true;
};

export type TriggerHistory = {
  actionId: string;
  status: "triggered" | "discarded" | "movedToStage" | "resolvedImmediately";
  reason?: string;
  sourceEvent?: unknown; // anyを徹底排除
};

/** 誘発チェックで、まとめて処理する組：だれの、どのスピード・タイミングの分か */
export interface TriggerGroup {
  readonly speed: "immediate" | "normal";
  readonly controller: string;
  readonly timing: "main" | "quick";
}

export type RequestBuffer = {
  requests: TriggeredActionRequest[];
  history: TriggerHistory[];
  /** 誘発チェックの途中のとき、今処理している組。選択で止まっても、ここから続ける */
  current?: TriggerGroup;
};
