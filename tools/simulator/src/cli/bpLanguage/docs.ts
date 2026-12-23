import * as fs from "fs";
import * as path from "path";
import { parse } from "yaml";
import { SIMULATOR_DIR, readRuleFiles, RuleFile } from "./files";
import { getStepSchemas, languageSchema, resolveSchema, SchemaNode } from "./schema";

/**
 * 仕様書 docs/bp-language.md の、項目の表を作る。
 *
 * `<!-- generated:start 名前 -->` から `<!-- generated:end 名前 -->` の間だけを書き換える。
 * 外側は手書き。
 */
export const DOCS_PATH = path.join(SIMULATOR_DIR, "docs/bp-language.md");

const definitions: Record<string, SchemaNode> = languageSchema.definitions;

/** 仕様書のどの場所に、どの定義を、どの順で載せるか */
export const SECTIONS: Record<string, string[]> = {
  action: [
    "action",
    "request",
    "usageLimit",
    "key",
    "keyCondition",
    "keyUnit",
    "suitCondition",
    "rankCondition",
    "target",
    "targetCondition",
    "activationCondition",
    "triggerCondition",
    "activeComponent",
    "triggerForEach",
    "actionText",
  ],
  words: ["playerRef", "selectionRef", "amount", "condition", "eventPath", "unitFilter", "cardFilter"],
  component: ["component", "componentDisplay", "unitCondition", "componentProperties", "ability"],
};

/** 読み方の例に使うファイル */
const EXAMPLE_FILE = "examples/counter.yaml";

const GROUPS = ["flow", "select", "card", "unit", "state", "request", "battle"];

const hasSection = (name: string) => Object.values(SECTIONS).some((names) => names.includes(name));
const cell = (text: string) => text.replace(/\n+/g, "<br>").replace(/\|/g, "\\|");
const code = (value: any) => `\`${typeof value === "string" ? value : JSON.stringify(value)}\``;

/** 「書く値」の文 */
function describeValue(node: SchemaNode): string {
  const name = node.$ref?.replace("#/definitions/", "");
  if (name === "effect") return "[命令の並び](#effect)";
  if (name && hasSection(name)) return `[${definitions[name].title}](#${name})`;

  const schema = resolveSchema(node);
  if (schema.const !== undefined) return code(schema.const);
  if (schema.enum) {
    const notes: string[] | undefined = schema.enumDescriptions;
    if (!notes) return schema.enum.map(code).join("・");
    return schema.enum.map((value: any, i: number) => `${code(value)}：${notes[i]}`).join("<br>");
  }
  if (schema.anyOf) {
    const [first, ...rest] = schema.anyOf as SchemaNode[];
    // 「1つ、またはその並び」は、並びの中身が同じなので短く書く
    if (rest.length === 1 && rest[0].type === "array") return `${describeValue(first)}<br>または、その並び`;
    return schema.anyOf.map(describeValue).join("<br>または ");
  }
  if (schema.pattern?.startsWith("^selection")) return `[${definitions.selectionRef.title}](#selectionRef)`;
  switch (schema.type) {
    case "boolean":
      return "`true`・`false`";
    case "integer":
      return "整数";
    case "number":
      return "数";
    case "array":
      return `${describeValue(schema.items)} の並び`;
    case "object":
      return "項目の集まり";
    default:
      return "文字";
  }
}

function describeOmission(schema: SchemaNode, required: boolean): string {
  if (required) return "**必ず書く**";
  if (schema["x-unread"]) return "";
  if (schema["x-omit"]) return schema["x-omit"];
  return schema.default !== undefined ? code(schema.default) : "";
}

/** 表の行。中に項目を持つものは「親.子」の行にして続ける */
function renderRows(schema: SchemaNode, prefix = ""): string[] {
  return Object.entries<SchemaNode>(schema.properties ?? {}).flatMap(([name, node]) => {
    const own = resolveSchema(node);
    const target = node.$ref?.replace("#/definitions/", "");
    const kinds = own["x-for"] ? `（${own["x-for"].split(" ").map(code).join("・")}）` : "";
    const unread = own["x-unread"] ? "**書いても読まれない。** " : "";
    // 参照先に見出しがあれば、参照先の注意はそこに載る。ここに書いた注意は、ここに載せる
    const notes = node["x-notes"] ?? (target && hasSection(target) ? [] : own["x-notes"] ?? []);
    const text = [`${unread}${kinds}${own.description}`, ...notes].join("\n");
    const row = `| \`${prefix}${name}\` | ${[describeValue(node), describeOmission(own, schema.required?.includes(name)), text]
      .map(cell)
      .join(" | ")} |`;

    const isLinked = target && (hasSection(target) || target === "effect");
    const inner = own.type === "array" ? resolveSchema(own.items ?? {}) : own;
    const innerIsLinked = own.type === "array" && hasSection(own.items?.$ref?.replace("#/definitions/", "") ?? "");
    if (isLinked || innerIsLinked || own["x-unread"] || !inner.properties) return [row];
    return [row, ...renderRows(inner, `${prefix}${name}${own.type === "array" ? "[]" : ""}.`)];
  });
}

function renderTable(schema: SchemaNode): string {
  const rows = renderRows(schema);
  if (rows.length === 0) return "項目はない（`{}` と書く）。";
  return ["| 項目 | 書く値 | 省略すると | 説明 |", "|---|---|---|---|", ...rows].join("\n");
}

const renderNotes = (schema: SchemaNode) => (schema["x-notes"] ?? []).map((note: string) => `- ${note}`).join("\n");

/** 値だけの定義（言葉の一覧など） */
function renderWords(schema: SchemaNode): string {
  const list = (values: any[], notes: string[] = []) =>
    ["| 書き方 | 意味 |", "|---|---|", ...values.map((v, i) => `| ${code(v)} | ${cell(notes[i] ?? "")} |`)].join("\n");
  if (schema["x-tokens"]) return list(Object.keys(schema["x-tokens"]), Object.values(schema["x-tokens"]));
  if (schema.enum) return list(schema.enum, schema.enumDescriptions);
  const described = (schema.anyOf ?? []).find((branch: SchemaNode) => branch.enumDescriptions);
  return described ? list(described.enum, described.enumDescriptions) : "";
}

function renderDefinition(name: string): string {
  const schema = definitions[name];
  const parts = [`<a id="${name}"></a>`, `### ${schema.title}`, schema.description];
  if (schema.oneOf) {
    for (const form of schema.oneOf) parts.push(`**${form.title}**`, renderTable(form));
  } else {
    parts.push(schema.properties ? renderTable(schema) : renderWords(schema));
  }
  parts.push(renderNotes(schema));
  return parts.filter(Boolean).join("\n\n");
}

/** 命令 → 使っているアクションの名前 */
function collectUsage(files: readonly RuleFile[]): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  const names = new Set(Object.keys(getStepSchemas()));
  const visit = (value: any, action: string) => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (names.has(key)) usage.set(key, [...new Set([...(usage.get(key) ?? []), action])]);
      visit(child, action);
    }
  };
  for (const action of files.flatMap((file) => parse(file.text)?.actions ?? [])) visit(action.effect, action.name);
  return usage;
}

function renderSteps(group: string, usage: Map<string, string[]>): string {
  const steps = Object.entries(getStepSchemas());
  return steps
    .filter(([, schema]) => schema["x-group"] === group && !schema["x-aliasOf"])
    .map(([name, schema]) => {
      const aliases = steps.filter(([, other]) => other["x-aliasOf"] === name).map(([alias]) => alias);
      const users = [name, ...aliases].flatMap((n) => usage.get(n) ?? []);
      return [
        `<a id="${name}"></a>`,
        `#### \`${name}\`：${schema.title}`,
        schema.description,
        renderTable(schema),
        renderNotes(schema),
        aliases.length > 0 && `別名：${aliases.map(code).join("、")}（同じ動き）`,
        `使っているアクション：${users.length > 0 ? users.join("、") : "なし"}`,
      ]
        .filter(Boolean)
        .join("\n\n");
    })
    .join("\n\n");
}

/** 命令の早見表 */
function renderStepIndex(): string {
  const rows = Object.entries(getStepSchemas())
    .filter(([, schema]) => !schema["x-aliasOf"])
    .map(([name, schema]) => `| [\`${name}\`](#${name}) | ${schema.title} |`);
  return ["| 命令 | すること |", "|---|---|", ...rows].join("\n");
}

/** 書いてあるのに、コードが読まない項目の一覧 */
function renderUnread(): string {
  const found: string[] = [];
  const visit = (node: SchemaNode, where: string) => {
    for (const [name, child] of Object.entries<SchemaNode>(node.properties ?? {})) {
      const own = resolveSchema(child);
      if (own["x-unread"]) found.push(`- ${where}の \`${name}\``);
      else if (!child.$ref && !own.items?.$ref) visit(own.items ?? own, where);
    }
  };
  for (const [name, schema] of Object.entries(definitions)) {
    if (name !== "step" && !schema["x-unread"] && name !== "actionText") visit(schema, schema.title ?? name);
  }
  for (const [name, schema] of Object.entries(getStepSchemas())) {
    if (!schema["x-aliasOf"]) visit(schema, `\`${name}\` `);
  }
  return found.join("\n");
}

export function renderBlocks(files: readonly RuleFile[] = readRuleFiles()): Record<string, string> {
  const usage = collectUsage(files);
  const blocks: Record<string, string> = {};
  for (const [name, list] of Object.entries(SECTIONS)) blocks[name] = list.map(renderDefinition).join("\n\n");
  blocks["steps-index"] = renderStepIndex();
  for (const group of GROUPS) blocks[`steps-${group}`] = renderSteps(group, usage);
  blocks.unread = renderUnread();
  blocks.example = `\`\`\`yaml\n${files.find((file) => file.name === EXAMPLE_FILE)!.text.trim()}\n\`\`\``;
  return blocks;
}

/** 手書きの部分を残したまま、表を作り直した仕様書を返す */
export function renderDocs(current: string, blocks = renderBlocks()): string {
  const used = new Set<string>();
  const next = current.replace(
    /(<!-- generated:start (\S+) -->\n)[\s\S]*?(<!-- generated:end \2 -->)/g,
    (_all, start: string, name: string, end: string) => {
      if (blocks[name] === undefined) throw new Error(`仕様書の「${name}」という印は、作り方が決まっていない`);
      used.add(name);
      return `${start}\n${blocks[name]}\n\n${end}`;
    }
  );
  const missing = Object.keys(blocks).filter((name) => !used.has(name));
  if (missing.length > 0) throw new Error(`仕様書に印がない：${missing.join("、")}`);
  return next;
}

export const readDocs = () => fs.readFileSync(DOCS_PATH, "utf-8");
export const writeDocs = (text: string) => fs.writeFileSync(DOCS_PATH, text);
