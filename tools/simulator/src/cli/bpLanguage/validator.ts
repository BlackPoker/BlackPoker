import { findKeyConditionProblem } from "../../engine/rules/ActionRequestValidator";
import { formatCardDisplay, rankToValue } from "../../engine/rules/cardUtils";
import { isRequestableFromEffect, PRINTED_CARDS } from "../../engine/rules/effectRequestHandlers";
import { getConditionTokens, languageSchema, resolveSchema, SchemaNode } from "./schema";

/**
 * BP言語の検査。
 *
 * 1. 形：スキーマに書いてある項目と値だけを使っているか
 * 2. つながり：指している名前（コンポーネント、アクション、前に選んだもの、対象など）があるか
 */
export type RulePath = (string | number)[];

export interface LanguageIssue {
  readonly path: RulePath;
  readonly message: string;
}

interface Visit {
  readonly path: RulePath;
  readonly schema: SchemaNode;
  readonly value: any;
}

interface CheckResult {
  readonly issues: LanguageIssue[];
  readonly visits: Visit[];
}

const quote = (value: any) => `「${typeof value === "string" ? value : JSON.stringify(value)}」`;

const TYPE_NAMES: Record<string, string> = {
  string: "文字",
  number: "数",
  integer: "整数",
  boolean: "true か false",
  array: "並び（- で並べたもの）",
  object: "項目の集まり",
};

function matchesType(type: string, value: any): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    default:
      throw new Error(`検査が知らない type: ${type}`);
  }
}

/** 2つの言葉が、何文字違うか */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

function listCandidates(value: any, candidates: readonly any[]): string {
  const near =
    typeof value === "string"
      ? candidates.find((c) => typeof c === "string" && editDistance(value.toLowerCase(), c.toLowerCase()) <= 2)
      : undefined;
  if (near !== undefined) return `${quote(near)}の間違い？`;
  return `書けるのは ${candidates.map((c) => String(c)).join("、")}`;
}

/** oneOf の書き方を見分ける項目（例：triggerCondition の event）。どの書き方でも、その項目は const で決まっている */
function findDiscriminator(branches: SchemaNode[]): string | undefined {
  return Object.keys(branches[0].properties ?? {}).find((key) => branches.every((b) => b.properties?.[key]?.const !== undefined));
}

/** 形を調べる。visits には、値と、その値に当てはまったスキーマを、書いてある順に入れる */
export function checkShape(node: SchemaNode, value: any, path: RulePath = []): CheckResult {
  const schema = resolveSchema(node);
  const issues: LanguageIssue[] = [];
  const visits: Visit[] = [{ path, schema, value }];
  const add = (message: string, at: RulePath = path) => issues.push({ path: at, message });

  if (schema.oneOf) {
    const forms: SchemaNode[] = schema.oneOf.map((branch: SchemaNode) => resolveSchema(branch));
    const key = findDiscriminator(forms);
    if (!key) throw new Error("スキーマの oneOf には、書き方を見分ける項目（const）が要る");
    const form = forms.find((f) => f.properties[key].const === value?.[key]);
    if (!form) {
      const words = forms.map((f) => f.properties[key].const);
      if (value?.[key] === undefined) add(`「${key}」がない（必ず書く）`);
      else add(`${quote(value[key])}は書けない。${listCandidates(value[key], words)}`, [...path, key]);
      return { issues, visits };
    }
    const chosen = checkShape(form, value, path);
    return { issues: chosen.issues, visits: [...visits, ...chosen.visits] };
  }

  const branches: SchemaNode[] | undefined = schema.anyOf;
  if (branches) {
    const results = branches.map((branch) => checkShape(branch, value, path));
    const passed = results.filter((r) => r.issues.length === 0);
    if (passed.length > 0) {
      visits.push(...passed[0].visits);
    } else {
      // 値の種類（文字・並び）は合っていて、中身だけが違う書き方が1つなら、その説明を出す
      const closest = results.filter((r) => r.issues.every((issue) => issue.path.length > path.length));
      if (closest.length === 1) {
        issues.push(...closest[0].issues);
      } else {
        const values = branches.flatMap((b) => resolveSchema(b).enum ?? []);
        const hint = values.length > 0 ? `。${listCandidates(value, values)}` : `。${results[0].issues[0].message}`;
        const quoted = typeof value === "number" && branches.some((b) => resolveSchema(b).enum?.includes(String(value)));
        add(quoted ? `数ではなく、引用符を付けて "${value}" と書く` : `${quote(value)}は書けない${hint}`);
      }
    }
    return { issues, visits };
  }

  if (schema.const !== undefined && value !== schema.const) {
    add(`${quote(value)}は書けない。「${schema.const}」と書く`);
    return { issues, visits };
  }
  if (schema.enum && !schema.enum.includes(value)) {
    add(
      typeof value === "number" && schema.enum.includes(String(value))
        ? `数ではなく、引用符を付けて "${value}" と書く`
        : `${quote(value)}は書けない。${listCandidates(value, schema.enum)}`
    );
    return { issues, visits };
  }
  if (schema.type && !matchesType(schema.type, value)) {
    add(`${quote(value)}は書けない。${TYPE_NAMES[schema.type]}を書く`);
    return { issues, visits };
  }
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
    add(`${quote(value)}は、決まった書き方（${schema.pattern}）に合わない`);
  }
  if (schema.minimum !== undefined && value < schema.minimum) add(`${schema.minimum} 以上の数を書く`);

  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) add(`${schema.minItems} つ以上並べる`);
    if (schema.items) {
      value.forEach((item, i) => {
        const child = checkShape(schema.items, item, [...path, i]);
        issues.push(...child.issues);
        visits.push(...child.visits);
      });
    }
  } else if (value !== null && typeof value === "object") {
    const properties: Record<string, SchemaNode> = schema.properties ?? {};
    const names = Object.keys(value);
    for (const name of schema.required ?? []) {
      if (value[name] === undefined || value[name] === null) add(`「${name}」がない（必ず書く）`);
    }
    const needed: string[] = schema["x-needsOne"] ?? [];
    if (needed.length > 0 && !needed.some((name) => value[name] !== undefined && value[name] !== null)) {
      add(`${needed.map(quote).join("")}のどれかを書く`);
    }
    if (names.length < (schema.minProperties ?? 0)) add(`項目を ${schema.minProperties} つ以上書く`);
    if (names.length > (schema.maxProperties ?? Infinity)) {
      add(`1つの項目に、${schema.maxProperties} つだけ書く（${names.join("、")} が一緒になっている）`);
    }
    for (const name of names) {
      const at = [...path, name];
      if (!Object.prototype.hasOwnProperty.call(properties, name)) {
        if (schema.additionalProperties === false) {
          add(`「${name}」という項目はない。${listCandidates(name, Object.keys(properties))}`, at);
        }
        continue;
      }
      if (value[name] === null && schema.required?.includes(name)) continue;
      const child = checkShape(properties[name], value[name], at);
      issues.push(...child.issues);
      visits.push(...child.visits);
    }
  }
  return { issues, visits };
}

/** 条件の式を調べる。分け方は ExpressionEvaluator.evaluateCondition と同じ */
export function checkCondition(expression: string): string[] {
  const tokens = getConditionTokens();
  const problems: string[] = [];
  if (/%\s*0+(?!\d)/.test(expression)) problems.push("「%」の右に 0 は書けない");
  for (const part of expression.split("||").flatMap((s) => s.split("&&"))) {
    const sides = part.split(/>=|<=|==|!=|>|</);
    if (sides.length !== 2) {
      problems.push(`${quote(part.trim())}は、2つの数を比べる式になっていない`);
      continue;
    }
    for (const side of sides) {
      for (const token of side.split(/[+\-%]/).map((s) => s.trim())) {
        if (token === "") {
          problems.push(`${quote(part.trim())}に、数か言葉が足りない所がある`);
        } else if (!/^\d+$/.test(token) && !tokens.includes(token)) {
          problems.push(`${quote(token)}という言葉はない。${listCandidates(token, tokens)}`);
        }
      }
    }
  }
  return problems;
}

/** ほかのファイルにある名前 */
export interface KnownNames {
  readonly actionIds: ReadonlySet<string>;
  /** 効果の中でリクエストできるアクション */
  readonly requestableActions: ReadonlyMap<string, any>;
  readonly componentIds: ReadonlySet<string>;
  /** 能力 grantLabel が与えるラベル */
  readonly grantedLabels: ReadonlySet<string>;
}

export function collectNames(docs: readonly any[]): KnownNames {
  const listOf = (key: string): any[] => docs.flatMap((doc) => (Array.isArray(doc?.[key]) ? doc[key] : []));
  const idsOf = (key: string) => new Set<string>(listOf(key).map((item) => item?.id));
  const abilities = listOf("components").flatMap((c) => (Array.isArray(c?.abilities) ? c.abilities : []));
  const grantedLabels = new Set<string>(abilities.flatMap((a) => a?.grantLabel?.label ?? []));
  const requestableActions = new Map<string, any>(listOf("actions").filter(isRequestableFromEffect).map((action) => [action.id, action]));
  return { actionIds: idsOf("actions"), requestableActions, componentIds: idsOf("components"), grantedLabels };
}

/**
 * 2つの場所の、両方が行われることはないか。
 * 同じ if の then と else か、同じ答えを違う値と比べた ifSelection の then どうし。
 */
function areExclusive(action: any, a: RulePath, b: RulePath): boolean {
  const i = a.findIndex((part, index) => part !== b[index]);
  if (i < 0) return false;
  if ([a[i], b[i]].sort().join() === "else,then") return true;

  const list = a.slice(0, i).reduce((node, part) => node?.[part], action);
  const [x, y] = [a, b].map((path) => (path[i + 1] === "ifSelection" && path[i + 2] === "then" ? list?.[path[i]]?.ifSelection : undefined));
  return x !== undefined && y !== undefined && x.selection === y.selection && x.equals !== y.equals;
}

/** 対象の種類（ActionTargetService と同じ決め方） */
function targetTypeOf(target: any): string | undefined {
  if (target?.type) return target.type;
  if (target?.condition?.type) return target.condition.type;
  return target?.condition?.component || target?.condition?.componentType ? "unit" : undefined;
}

/** 2つの対象の条件の、両方に当てはまるユニットがないか。効果の途中で変わらないもの（場か切札か、だれのものか）だけを比べる */
function areDisjointTargets(a: any = {}, b: any = {}): boolean {
  const [ownerA, ownerB] = [a, b].map((condition) => condition.relation ?? condition.owner);
  return (a.componentType === "trump") !== (b.componentType === "trump") || Boolean(ownerA && ownerB && ownerA !== ownerB);
}

/**
 * requestAction の key を選んだ命令の引数 args が、キーカードにできるカードを1枚だけ選ぶようになっているか。
 * 違っていると、選んだカードによって、対戦がエラーで止まる。zone: grave と書けるのは、カードを選ぶ命令（selectCards）だけ。
 */
function findKeySelectionProblem(args: any, requested: any): string | undefined {
  const owner = args?.candidatePlayer ?? args?.sourcePlayer ?? args?.player ?? args?.chooser ?? "self";
  const isOwnGrave = [args?.zone].flat().join() === "grave" && ["self", "controller"].includes(owner);
  if (!isOwnGrave) return "キーカードにできるのは、selectCards（zone: grave）で、自分の墓地から選んだカードだけ";
  if ((args.count ?? 1) !== 1) return "キーカードは1枚だけ。selectCards の count を 1 にする";

  const condition = args.condition ?? {};
  if (requested.targets[0].condition?.matchSuitWithKey && !condition.sameSuitAsTarget) {
    return `「${requested.id}」は、対象とキーカードのスートが等しいことがいる。selectCards の condition に「sameSuitAsTarget: true」がいる`;
  }
  // component はほかのファイルを見ないと分からないので、ここでは調べない（合わなければ、対戦のときに止まる）
  if (condition.component) return undefined;
  const isSelectable = (card: any) => [condition.card, condition].every((c) => !findKeyConditionProblem({ condition: { card: c } }, [card]));
  // 同じスートに限るときは、スートのない魔術士は数えない（対象が魔術士のときだけ選べる。checkActionTarget で分ける）
  const wrong = PRINTED_CARDS.find((card) => isSelectable(card) && !(condition.sameSuitAsTarget && card.suit === "J") && findKeyConditionProblem(requested.key, [card]));
  return wrong && `「${requested.id}」のキーカードにできないカード（${formatCardDisplay(wrong)} など）も選べる。selectCards の condition を、キーカードの条件に合わせる`;
}

/** アクション1つの中のつながりを調べる */
function checkActionLinks(action: any, visits: readonly Visit[], { requestableActions }: KnownNames): LanguageIssue[] {
  const issues: LanguageIssue[] = [];
  const base = visits[0].path;
  const add = (path: RulePath, message: string) => issues.push({ path, message });

  const targets: any[] = Array.isArray(action.targets) ? action.targets : [];
  const targetTypes = targets.map(targetTypeOf);
  const targetIds = new Set(targets.map((t) => t?.id));
  const isTriggered = action.type === "triggered" || action.request?.trigger === "triggered";

  targetTypes.forEach((type, i) => {
    const at = [...base, "targets", i];
    if (!type) add(at, "対象の種類（type）が決まらない");
  });
  if (targets.length > 1) add([...base, "targets"], "対象は1つだけ書ける。2つ書いても、選べるのは1つ");
  if (isTriggered && !action.triggerCondition) add(base, "誘発するアクションに triggerCondition がない");
  if (!isTriggered && action.triggerCondition) {
    add([...base, "triggerCondition"], "直接のアクションには書けない。request.trigger を triggered にする");
  }
  if (isTriggered) {
    for (const name of ["key", "keyUnit", "targets", "activationCondition"]) {
      if (action[name]) add([...base, name], `誘発するアクションに「${name}」は書けない`);
    }
  }

  const key = action.key;
  if (key?.conditions) {
    if (key.condition) add([...base, "key"], "condition と conditions の両方は書けない");
    if (key.conditions.length !== (key.count ?? 1)) add([...base, "key", "conditions"], "count と数が違う");
    const zones = new Set(key.conditions.map((c: any) => c?.card?.zone ?? "hand"));
    if (zones.size > 1) add([...base, "key", "conditions"], "zone は、全部同じにする");
  }

  // 画面と AI は、コスト C の支払い方で、どのキーユニットかを見分ける
  const paysWithKeyUnit = String(action.cost ?? "").includes("C");
  if (action.keyUnit && !paysWithKeyUnit) add([...base, "keyUnit"], "keyUnit があるのに、cost に C がない");
  if (!action.keyUnit && paysWithKeyUnit) add([...base, "cost"], "cost に C があるのに、keyUnit がない");

  // 書いてある順に見て、「前の命令で決めた名前」を増やしながら調べる
  const selections = new Map<string, RulePath[]>();
  const declareSelection = (id: string, path: RulePath) => {
    const before = selections.get(id) ?? [];
    const inAction = (p: RulePath) => p.slice(base.length);
    if (before.some((other) => !areExclusive(action, inAction(other), inAction(path)))) {
      add(path, `「${id}」は、前の命令でもう選んでいる。別の id を付ける（同じ id だと、聞かずに前の答えを使う）`);
    }
    selections.set(id, [...before, path]);
  };
  const optionValues = new Map<string, Set<string>>();
  const results = new Set<string>();

  const checkWord = (path: RulePath, word: string) => {
    // selectRequest の条件の式では、targetRequest は、対象でなく、調べているリクエストを指す
    const isCandidate = path[path.length - 2] === "selectRequest";
    const has = (...types: string[]) => targetTypes.some((t) => types.includes(t as string));
    if (/^-?key\./.test(word) && (key?.count ?? 1) > 1) {
      add(path, `キーカードが2枚以上のときは、「${word}」ではなく keyCards. で始まる言葉を使う`);
      return;
    }
    if (word.startsWith("sourceEvent.")) {
      if (!isTriggered) add(path, "sourceEvent は、誘発するアクションでだけ使える");
      else if (word === "sourceEvent.payload.count" && action.triggerCondition.event !== "handDiscarded") {
        add(path, `「${word}」は、event: handDiscarded でだけ使える`);
      }
      return;
    }
    const head = word.split(".")[0];
    const problem =
      ((head === "target" || word === "keyCards.sameAsTarget.count") && !has("unit") && "ユニット") ||
      (head === "targetRequest" && !isCandidate && !has("request") && "リクエスト") ||
      ((head === "targetPlayer" || head === "targetOwner") && !has("unit", "player") && "ユニットかプレイヤー");
    if (problem) add(path, `「${word}」があるのに、${problem}の対象（targets）がない`);
    const missing =
      (["key", "-key", "keyCards"].includes(head) && !key && "key") || (head === "keyUnit" && !action.keyUnit && "keyUnit");
    if (missing) add(path, `「${word}」があるのに、${missing} がない`);
    if (head === "movedUnits" && !hasMovedUnits) add(path, `「${word}」があるのに、moveSelectedUnitsToGraveyard が、前にない`);
  };
  let hasMovedUnits = false;

  for (const { path, schema, value } of visits) {
    if (path[path.length - 1] === "moveSelectedUnitsToGraveyard") hasMovedUnits = true;
    // id を省略すると、決まった名前になる命令
    if (value && typeof value === "object" && !Array.isArray(value) && value.id === undefined) {
      const id = schema.properties?.id;
      if (id?.["x-ref"] === "selectionDecl" && id.default) declareSelection(id.default, path);
    }
    if (path[path.length - 1] === "selectUnits" && value.max < (value.min ?? 0)) add([...path, "max"], "max は、min 以上の数を書く");
    if (path[path.length - 1] === "selectCards" && value.top !== undefined && value.zone !== "life") add([...path, "top"], "top は、zone: life のときだけ書ける");
    if (path[path.length - 1] === "moveCard" && value.fromPosition !== undefined && (value.from !== "life" || value.card !== undefined || value.target !== undefined)) {
      add([...path, "fromPosition"], "fromPosition は、from: life で、card も target も書かないときだけ書ける");
    }
    if (path[path.length - 1] === "sameSuitAsTarget" && !targetTypes.includes("unit")) add(path, "「sameSuitAsTarget」があるのに、ユニットの対象（targets）がない");
    if (schema["x-expression"] === "condition" && typeof value === "string") {
      for (const problem of checkCondition(value)) add(path, problem);
      for (const token of value.split(/\|\||&&|>=|<=|==|!=|[<>+\-%]/).map((s) => s.trim())) {
        if (getConditionTokens().includes(token)) checkWord(path, token);
      }
    }
    if (path[path.length - 1] === "requestAction") {
      const requested = requestableActions.get(value.action);
      const parts = [["target", "対象", requested.targets?.length > 0], ["key", "キーカード", requested.key !== undefined]] as const;
      for (const [part, label, isNeeded] of parts) {
        if (isNeeded && value[part] === undefined) add(path, `「${part}」がない。「${value.action}」には${label}が要る`);
        if (!isNeeded && value[part] !== undefined) add([...path, part], `「${value.action}」に${label}はないので、「${part}」は書けない`);
      }
      for (const at of (requested.key && value.key && selections.get(value.key.replace(/^selection\./, ""))) ?? []) {
        const step = at[at.length - 1] === "id" ? at.slice(0, -1) : at;
        const args = step.slice(base.length).reduce((node, part) => node?.[part], action);
        const problem = findKeySelectionProblem(args, requested);
        if (problem) add([...path, "key"], problem);
      }
    }
    if (typeof value !== "string") continue;

    switch (schema["x-ref"]) {
      case "requestableAction": {
        const [requestedTarget] = requestableActions.get(value).targets ?? [];
        if (!requestedTarget) {
          if (path[path.length - 2] === "checkActionTarget") add(path, `「${value}」に対象はないので、対象にできるかは調べられない`);
        } else if (areDisjointTargets(targets[0]?.condition, requestedTarget.condition)) {
          add(path, `このアクションの対象の条件と、「${value}」の対象の条件の、両方に当てはまるユニットがない`);
        }
        break;
      }
      case "selectionDecl":
        declareSelection(value, path);
        break;
      case "optionDecl": {
        // …, "selectOption", "options", 番号, "value"。いちばん外側のものだけを、実行側が見つける
        const isOutermost = path.length === base.length + 6;
        const step = visits.find((v) => v.path.length === path.length - 3 && v.path.every((p, i) => p === path[i]));
        if (isOutermost && step?.value?.id) {
          const values = optionValues.get(step.value.id) ?? new Set<string>();
          optionValues.set(step.value.id, values.add(value));
        }
        break;
      }
      case "resultDecl":
        results.add(value);
        break;
      case "selection":
      case "selectionOrTarget": {
        const id = value.replace(/^selection\./, "");
        const isTarget = schema["x-ref"] === "selectionOrTarget" && targetIds.has(id);
        if (!selections.has(id) && !isTarget) add(path, `「${id}」を選ぶ命令が、前にない`);
        break;
      }
      case "selectionId":
        if (!selections.has(value)) add(path, `「${value}」を選ぶ命令が、前にない`);
        break;
      case "result":
        if (!results.has(value)) add(path, `「${value}」を resultId に書いた命令が、前にない`);
        break;
      case "optionValue": {
        const parent = visits.find((v) => v.path.length === path.length - 1 && v.path.every((p, i) => p === path[i]));
        const allowed = parent?.value?.validValues ?? [...(optionValues.get(parent?.value?.selection) ?? [])];
        if (allowed.length === 0) add(path, "選択肢（selectOption の options）が、effect のいちばん外側にない");
        else if (!allowed.includes(value)) add(path, `「${value}」という選択肢はない。${listCandidates(value, allowed)}`);
        break;
      }
      case "word":
        checkWord(path, value);
        break;
    }
  }
  return issues;
}

/** YAML 1ファイル分を調べる */
export function validateRuleDocument(doc: any, names: KnownNames): LanguageIssue[] {
  const { issues, visits } = checkShape(languageSchema, doc ?? {});

  for (const { path, schema, value } of visits) {
    if (typeof value !== "string") continue;
    if (schema["x-ref"] === "rankRange") {
      const [low, high] = value.split("..").map(rankToValue);
      if (low > high) issues.push({ path, message: `「${value}」に当てはまるカードはない。小さいほうを先に書く` });
    }
    const known: Record<string, Iterable<string>> = {
      component: names.componentIds,
      action: names.actionIds,
      requestableAction: names.actionIds,
      grantedLabel: names.grantedLabels,
    };
    const candidates = known[schema["x-ref"]];
    if (candidates && ![...candidates].includes(value)) {
      issues.push({ path, message: `「${value}」がない。${listCandidates(value, [...candidates])}` });
    } else if (schema["x-ref"] === "requestableAction" && !names.requestableActions.has(value)) {
      issues.push({ path, message: `「${value}」は、効果の中でリクエストできない。できるのは、直接・通常で、キーユニットのないアクションのうち、ユニットを対象に取りキーカードが1枚のものか、対象もキーカードもないもの。使える回数が決まっているものは、usageLimit に counts: direct があるときだけ` });
    }
  }

  // 能力の文がなくても対戦は動くので、書き忘れると、画面の切札の詳細に何も出ないまま気づけない
  (Array.isArray(doc?.components) ? doc.components : []).forEach((component: any, i: number) => {
    if (component?.type !== "trump" || component.unitCondition?.face !== "up" || component.text?.ability) return;
    issues.push({ path: ["components", i], message: "表切札には、text.ability に公式の能力の文を書く（能力がない切札は「なし」）" });
  });

  // 形が違うアクションは、つながりを調べても意味がないので、先に形を直してもらう
  (Array.isArray(doc?.actions) ? doc.actions : []).forEach((action: any, i: number) => {
    const isInside = (path: RulePath) => path[0] === "actions" && path[1] === i;
    if (issues.some((issue) => isInside(issue.path))) return;
    issues.push(...checkActionLinks(action, visits.filter((v) => isInside(v.path)), names));
  });
  return issues;
}
