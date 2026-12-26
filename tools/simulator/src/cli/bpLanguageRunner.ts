import { lintSchema } from "./bpLanguage/schema";
import { readRuleFiles, validateRuleFiles } from "./bpLanguage/files";
import { readDocs, renderDocs, writeDocs } from "./bpLanguage/docs";

/**
 * BP言語の検査と、仕様書の作り直し。
 *
 *   npm run rules:check   YAML の書き方と、仕様書が最新かを調べる（ファイルは変えない）
 *   npm run rules:docs    仕様書 docs/bp-language.md の表を作り直す
 */
const files = readRuleFiles();
const problems = [...lintSchema(), ...validateRuleFiles(files)];

const current = readDocs();
const latest = renderDocs(current);
if (process.argv.includes("--write")) {
  writeDocs(latest);
  console.log(current === latest ? "仕様書は最新だった" : "仕様書を作り直した：docs/bp-language.md");
} else if (current !== latest) {
  problems.push("docs/bp-language.md が古い。`npm run rules:docs` で作り直す");
}

problems.forEach((problem) => console.error(problem));
console.log(`調べたファイル：${files.length}、間違い：${problems.length}`);
process.exitCode = problems.length > 0 ? 1 : 0;
