import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import ts from "typescript";
import { CommandRegistry } from "../../engine/rules/CommandRegistry";
import { getConditionTokens, getStepSchemas, languageSchema, resolveSchema, SchemaNode } from "../../cli/bpLanguage/schema";
import { FOG_GROUP_TARGETS } from "../../domain/rules/FogTargets";

/**
 * BP言語の仕様書と、コードのずれを見張る試験（#730）。
 *
 * コード（src/engine/rules）から、命令の名前・引数・言葉を取り出し、
 * スキーマ（src/data/rules-vnext-spec/bp-language.schema.json）と比べる。
 * 命令や引数を足して、スキーマに説明を書かないと、ここで失敗する。
 */
const RULES_DIR = path.resolve(__dirname, "../../engine/rules");

const sources = fs
  .readdirSync(RULES_DIR)
  .filter((name) => name.endsWith(".ts"))
  .map((name) => ts.createSourceFile(name, fs.readFileSync(path.join(RULES_DIR, name), "utf-8"), ts.ScriptTarget.ES2020, true));

const isNamed = (node: ts.Node, name: string) => ts.isIdentifier(node) && node.text === name;
const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isAsExpression(node) || ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;

/** step を渡すと、`name === "ほかの命令"` の中には入らない */
const walk = (node: ts.Node, visit: (n: ts.Node) => void, step?: string) => {
  if (step && ts.isIfStatement(node)) {
    const names = comparedWords(node.expression, "name");
    if (names.length > 0 && !names.includes(step)) {
      if (node.elseStatement) walk(node.elseStatement, visit, step);
      return;
    }
  }
  visit(node);
  node.forEachChild((child) => walk(child, visit, step));
};

/** `変数 === "言葉"` の言葉を集める */
function comparedWords(node: ts.Node, variable: string): string[] {
  const words: string[] = [];
  walk(node, (n) => {
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
      isNamed(n.left, variable) &&
      ts.isStringLiteral(n.right)
    ) {
      words.push(n.right.text);
    }
  });
  return words;
}

const functions = new Map<string, ts.FunctionDeclaration | ts.MethodDeclaration>();
for (const source of sources) {
  walk(source, (node) => {
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name && node.body) {
      functions.set(node.name.getText(), node);
    }
  });
}

/** node の中で、変数 variable から読む項目の名前を集める。variable を渡した先の関数も見る */
function readFields(node: ts.Node, variable: string, step?: string, seen = new Set<string>()): Set<string> {
  const fields = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && isNamed(unwrap(n.expression), variable)) fields.add(n.name.text);
    if (ts.isElementAccessExpression(n) && isNamed(unwrap(n.expression), variable) && ts.isStringLiteral(n.argumentExpression)) {
      fields.add(n.argumentExpression.text);
    }
    if (ts.isVariableDeclaration(n) && n.initializer && isNamed(unwrap(n.initializer), variable) && ts.isObjectBindingPattern(n.name)) {
      for (const element of n.name.elements) fields.add((element.propertyName ?? element.name).getText());
    }
    if (ts.isCallExpression(n)) {
      const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : n.expression.getText();
      n.arguments.forEach((argument, i) => {
        if (!isNamed(unwrap(argument), variable)) return;
        const called = functions.get(callee);
        const parameter = called?.parameters[i]?.name;
        if (!called?.body || !parameter || seen.has(callee)) return;
        for (const field of readFields(called.body, parameter.getText(), step, new Set([...seen, callee]))) fields.add(field);
      });
    }
  };
  walk(node, visit, step);
  return fields;
}

const registryFile = sources.find((s) => s.fileName === "CommandRegistry.ts")!;
const interpreterFile = sources.find((s) => s.fileName === "EffectInterpreter.ts")!;
const evaluatorFile = sources.find((s) => s.fileName === "ExpressionEvaluator.ts")!;

/** 登録してある命令 → 引数を読む関数 */
const registeredHandlers = new Map<string, string>();
walk(registryFile, (n) => {
  if (!ts.isCallExpression(n) || n.expression.getText() !== "this.register") return;
  const [name, handler] = n.arguments;
  if (ts.isStringLiteral(name) && ts.isCallExpression(handler)) registeredHandlers.set(name.text, handler.expression.getText());
});

/** EffectInterpreter が自分で行う命令 → 読む引数 */
const interpretedSteps = new Map<string, Set<string>>();
walk(interpreterFile, (n) => {
  if (!ts.isIfStatement(n)) return;
  for (const name of comparedWords(n.expression, "name")) {
    const fields = interpretedSteps.get(name) ?? new Set<string>();
    for (const field of readFields(n.thenStatement, "args", name)) fields.add(field);
    interpretedSteps.set(name, fields);
  }
});

const sorted = (values: Iterable<string>) => [...new Set(values)].sort();

describe("BP言語の仕様書とコードのずれ", () => {
  it("命令の名前が、コードと同じ", () => {
    const registered = new CommandRegistry().getCommandNames();
    expect(sorted(registeredHandlers.keys())).toEqual(sorted(registered));
    expect(interpretedSteps.size).toBeGreaterThan(10);
    expect(sorted(Object.keys(getStepSchemas()))).toEqual(sorted([...registered, ...interpretedSteps.keys()]));
  });

  it.each(Object.keys(getStepSchemas()))("%s の引数が、コードの読む引数と同じ", (name) => {
    const handler = registeredHandlers.get(name);
    const inCode = handler ? readFields(functions.get(handler)!.body!, "args") : interpretedSteps.get(name)!;
    const properties: Record<string, SchemaNode> = resolveSchema(getStepSchemas()[name]).properties;
    const inSchema = Object.keys(properties).filter((key) => !resolveSchema(properties[key])["x-unread"]);
    const unread = Object.keys(properties).filter((key) => resolveSchema(properties[key])["x-unread"]);

    expect(sorted(inSchema), "コードが読む引数は、全部スキーマに書く").toEqual(sorted(inCode));
    expect(unread.filter((key) => inCode.has(key)), "読まれないと書いた引数を、コードが読んでいる").toEqual([]);
  });

  it("条件の式の言葉が、コードと同じ", () => {
    expect(sorted(getConditionTokens())).toEqual(sorted(comparedWords(evaluatorFile, "token")));
  });

  it("数の言葉が、コードと同じ", () => {
    const amountWords: string[] = languageSchema.definitions.amount.anyOf[1].enum;
    // 数ではない言葉（対象とキーユニットを指す言葉。target・targetOwner・targetRequest・keyUnit）を除く
    const inCode = comparedWords(evaluatorFile, "value").filter((w) => !/^(target\w*|keyUnit)$/.test(w));
    expect(sorted(amountWords)).toEqual(sorted(inCode));
  });

  it("プレイヤーを指す言葉が、コードと同じ", () => {
    const inCode = comparedWords(functions.get("resolveEffectPlayerKey")!, "spec");
    expect(sorted(languageSchema.definitions.playerRef.enum)).toEqual(sorted(inCode));
  });

  it("フォグの対象に書ける言葉のうち、ユニットの ID に置き換わらないものは、全部 FOG_GROUP_TARGETS にある（ないと、観測で隠れてしまう。#718）", () => {
    const words = getStepSchemas().createFog.properties!.bindings.properties!.target.enum as string[];
    expect([...FOG_GROUP_TARGETS.keys()]).toEqual(words.filter((word) => word !== "target"));
  });

  it("カードが動いた原因として記録する命令が、コードと同じ", () => {
    const inCode = new Set<string>();
    for (const source of sources) {
      walk(source, (node) => {
        if (!ts.isObjectLiteralExpression(node)) return;
        const text = (name: string) => node.properties.find((p) => p.name?.getText() === name)?.getText() ?? "";
        // 出来事そのものと、moveUnitToGraveyard に渡す記録（combatSnapshot が目印）
        const recorded = text("type") === 'type: "cardMoved"' ? text("payload") : text("combatSnapshot") && text("cause");
        const command = recorded && /cause: \{[^}]*command: "(\w+)"/.exec(recorded)?.[1];
        if (command) inCode.add(command);
      });
    }
    const event = languageSchema.definitions.triggerCondition.oneOf.find((o: any) => o.properties.event.const === "cardMoved");
    expect(sorted(event.properties.condition.properties.cause.properties.command.enum)).toEqual(sorted(inCode));
  });
});
