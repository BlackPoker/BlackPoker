import schemaJson from "../../data/rules-vnext-spec/bp-language.schema.json";

/**
 * BP言語（rules-vnext の YAML）のスキーマの読み取り。
 *
 * 依存パッケージを増やさないため、JSON Schema のうち、ここに並べた言葉だけを使う。
 * それ以外の言葉をスキーマに書くと、検査されないまま通ってしまうので、lintSchema で止める。
 */
export type SchemaNode = Record<string, any>;

export const languageSchema: SchemaNode = schemaJson as SchemaNode;

/** 値を調べる言葉 */
const CHECK_KEYWORDS = new Set([
  "type",
  "enum",
  "const",
  "pattern",
  "minimum",
  "minItems",
  "minProperties",
  "maxProperties",
  "required",
  "properties",
  "additionalProperties",
  "items",
  "anyOf",
  "oneOf",
  "$ref",
  "x-needsOne", // 並べた項目のうち、1つ以上を必ず書く
]);

/** 説明のための言葉（値は調べない）。$ref の隣に書いてよいのは、これだけ */
const NOTE_KEYWORDS = new Set([
  "$schema",
  "definitions",
  "title",
  "description",
  "default",
  "enumDescriptions", // enum の値ごとの説明（エディターも読む）
  "x-omit", // 省略したときの動き
  "x-notes", // 注意
  "x-unread", // 書いても、コードが読まない
  "x-for", // 使える対象の種類
  "x-ref", // 何を指す名前か（validator.ts が、あるかどうかを調べる）
  "x-expression", // 条件の式か、数の言葉か
  "x-tokens", // 条件の式で使える言葉
  "x-group", // 仕様書のどの章に載せるか
  "x-aliasOf", // 別名
]);

/** `$ref` をたどる。`$ref` の隣に書いた説明を優先する */
export function resolveSchema(node: SchemaNode, root: SchemaNode = languageSchema): SchemaNode {
  let current = node;
  while (current.$ref) {
    const { $ref, ...own } = current;
    if (typeof $ref !== "string" || !$ref.startsWith("#/")) {
      throw new Error(`スキーマの $ref は「#/」で始める: ${$ref}`);
    }
    let found: any = root;
    for (const segment of $ref.slice(2).split("/")) found = found?.[segment];
    if (!found) throw new Error(`スキーマの $ref の先がない: ${$ref}`);
    current = { ...found, ...own };
  }
  return current;
}

/** 命令の一覧（名前 → スキーマ） */
export function getStepSchemas(root: SchemaNode = languageSchema): Record<string, SchemaNode> {
  return root.definitions.step.properties;
}

/** 条件の式で使える言葉 */
export function getConditionTokens(root: SchemaNode = languageSchema): string[] {
  return Object.keys(root.definitions.condition["x-tokens"]);
}

/** スキーマ自身の書き間違いを探す */
export function lintSchema(root: SchemaNode = languageSchema): string[] {
  const problems: string[] = [];

  const visit = (node: SchemaNode, where: string, needsDescription: boolean) => {
    for (const key of Object.keys(node)) {
      if (!CHECK_KEYWORDS.has(key) && !NOTE_KEYWORDS.has(key)) {
        problems.push(`${where}: 検査が知らない言葉「${key}」`);
      }
      if (node.$ref && key !== "$ref" && !NOTE_KEYWORDS.has(key)) {
        problems.push(`${where}: $ref の隣に「${key}」は書けない（$ref の先だけが効く）`);
      }
    }

    let resolved: SchemaNode;
    try {
      resolved = resolveSchema(node, root);
    } catch (e: any) {
      problems.push(`${where}: ${e.message}`);
      return;
    }
    if (needsDescription && !resolved.description) problems.push(`${where}: 説明（description）がない`);
    if (node.enumDescriptions && node.enumDescriptions.length !== node.enum?.length) {
      problems.push(`${where}: enum と enumDescriptions の数が違う`);
    }
    if (node["x-unread"] && node["x-omit"]) problems.push(`${where}: 読まれない項目に x-omit は要らない`);

    for (const [name, child] of Object.entries<SchemaNode>(node.properties ?? {})) {
      visit(child, `${where}/${name}`, true);
    }
    for (const name of node.required ?? []) {
      if (!node.properties?.[name]) problems.push(`${where}: required の「${name}」が properties にない`);
    }
    for (const name of node["x-needsOne"] ?? []) {
      if (!node.properties?.[name]) problems.push(`${where}: x-needsOne の「${name}」が properties にない`);
    }
    if (node.items) visit(node.items, `${where}/items`, false);
    for (const key of ["anyOf", "oneOf"]) {
      (node[key] ?? []).forEach((child: SchemaNode, i: number) => visit(child, `${where}/${key}[${i}]`, false));
    }
  };

  visit(root, "#", true);
  for (const [name, node] of Object.entries<SchemaNode>(root.definitions)) {
    visit(node, `#/definitions/${name}`, true);
  }
  return problems;
}
