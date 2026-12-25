import * as fs from "fs";
import * as path from "path";
import { Document, isNode, LineCounter, parseDocument } from "yaml";
import { collectNames, LanguageIssue, RulePath, validateRuleDocument } from "./validator";

export const SIMULATOR_DIR = path.resolve(__dirname, "../../..");
export const RULES_DIR = path.join(SIMULATOR_DIR, "src/data/rules-vnext");

export interface RuleFile {
  /** rules-vnext からのパス */
  readonly name: string;
  readonly text: string;
}

export function readRuleFiles(dir: string = RULES_DIR): RuleFile[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf-8" })
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => ({
      name: name.replace(/\\/g, "/"),
      text: fs.readFileSync(path.join(dir, name), "utf-8"),
    }));
}

/** YAML の中の場所を、行の番号にする。その場所がなければ、1つ外側を使う */
function findLine(doc: Document, lines: LineCounter, at: RulePath): number {
  for (let length = at.length; length > 0; length--) {
    const parent: any = doc.getIn(at.slice(0, length - 1), true);
    const pair = parent?.items?.find?.((item: any) => item?.key?.value === at[length - 1]);
    const node: any = pair?.key ?? doc.getIn(at.slice(0, length), true);
    if (isNode(node) && node.range) return lines.linePos(node.range[0]).line;
  }
  return 1;
}

function describePath(at: RulePath): string {
  return at.map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? p : `.${p}`)).join("");
}

/** 全部のファイルを調べ、「ファイル:行 場所 説明」の形で返す */
export function validateRuleFiles(files: readonly RuleFile[]): string[] {
  const parsed = files.map((file) => {
    const lines = new LineCounter();
    return { file, lines, doc: parseDocument(file.text, { lineCounter: lines }) };
  });
  const names = collectNames(parsed.map((p) => p.doc.toJS()));
  const firstFile = new Map<string, string>();

  return parsed.flatMap(({ file, lines, doc }) => {
    if (doc.errors.length > 0) {
      return doc.errors.map((e) => `${file.name}:${lines.linePos(e.pos[0]).line} YAML として読めない：${e.message}`);
    }
    const content = doc.toJS();
    const issues = validateRuleDocument(content, names);
    for (const key of ["actions", "components"]) {
      (Array.isArray(content?.[key]) ? content[key] : []).forEach((item: any, i: number) => {
        if (typeof item?.id !== "string") return;
        const other = firstFile.get(item.id);
        if (other) issues.push({ path: [key, i, "id"], message: `「${item.id}」は ${other} にもある` });
        else firstFile.set(item.id, file.name);
      });
    }
    return issues.map(
      (issue: LanguageIssue) =>
        `${file.name}:${findLine(doc, lines, issue.path)} ${describePath(issue.path)}：${issue.message}`
    );
  });
}
