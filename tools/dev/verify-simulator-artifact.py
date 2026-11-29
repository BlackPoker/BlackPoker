"""Simulator 検証結果・ビルド成果物の整合性マニフェストを生成・検証する。"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
import urllib.parse


ALLOWED_SKIPS = {
    (
        "/src/tests/ai/stage3HoldoutRunner.test.ts",
        "実原本が存在する場合: Gen 7 & Gen 5 Champion の固定 Digest と完全一致する",
    )
}
ALLOWED_PUBLISH_EVENTS = {"push", "workflow_dispatch"}
REQUIRED_CHECKS = (
    "test",
    "playableCheck",
    "compareRulesVnext",
    "scenarioRulesVnext",
    "build",
)
MANIFEST_FILENAME = "verification-manifest.json"
SHA40_RE = re.compile(r"^[0-9a-f]{40}$")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_bool(value: str) -> bool:
    lowered = value.strip().lower()
    if lowered == "true":
        return True
    if lowered == "false":
        return False
    raise argparse.ArgumentTypeError(f"真偽値 (true/false) を指定してください: {value}")


def write_github_output(output_path: str | None, pairs: dict[str, str | int]) -> None:
    if not output_path:
        return
    with Path(output_path).open("a", encoding="utf-8", newline="\n") as handle:
        for key, value in pairs.items():
            text = str(value).replace("\r", " ").replace("\n", " ")
            handle.write(f"{key}={text}\n")


def load_manifest(output_dir: Path) -> tuple[dict | None, str | None]:
    manifest_path = output_dir / MANIFEST_FILENAME
    if not manifest_path.is_file():
        return None, f"検証マニフェストが見つかりません: {manifest_path}"
    try:
        return json.loads(manifest_path.read_text(encoding="utf-8")), None
    except (OSError, json.JSONDecodeError) as exc:
        return None, f"検証マニフェストの読み込みに失敗しました: {exc}"


def validate_checks_and_files(
    output_dir: Path,
    manifest: dict,
    expected_commit_sha: str,
    errors: list[str],
) -> None:
    """テスト結果メタデータと実ファイルの SHA-256・build-sha.txt 一致を検証する。"""
    checks = manifest.get("checks")
    if not isinstance(checks, dict):
        errors.append("checks 情報が欠落しています。")
    else:
        for key in REQUIRED_CHECKS:
            if checks.get(key) != "passed":
                errors.append(f"必須チェック {key} が passed ではありません: {checks.get(key)}")
        stats = checks.get("testStats")
        if not isinstance(stats, dict) or int(stats.get("failed", -1)) != 0 or int(stats.get("passed", 0)) <= 0:
            errors.append(f"testStats が不正です: {stats}")

    declared_files = manifest.get("files")
    if not isinstance(declared_files, dict) or len(declared_files) == 0:
        errors.append("files ダイジェスト一覧が空または不正です。")
    else:
        for required_name in ("index.html", "build-sha.txt"):
            if required_name not in declared_files:
                errors.append(f"files 一覧に {required_name} が含まれていません。")

        actual_files: dict[str, Path] = {}
        for file_path in sorted(output_dir.rglob("*")):
            if not file_path.is_file():
                continue
            rel = file_path.relative_to(output_dir).as_posix()
            if rel == MANIFEST_FILENAME:
                continue
            actual_files[rel] = file_path

        missing_files = sorted(set(declared_files.keys()) - set(actual_files.keys()))
        extra_files = sorted(set(actual_files.keys()) - set(declared_files.keys()))
        if missing_files:
            errors.append(f"マニフェスト記載ファイルが欠落しています: {', '.join(missing_files)}")
        if extra_files:
            errors.append(f"マニフェスト未記載ファイルが混入しています: {', '.join(extra_files)}")

        for rel, expected_digest in sorted(declared_files.items()):
            file_path = actual_files.get(rel)
            if file_path is None:
                continue
            actual_digest = sha256_file(file_path)
            if actual_digest != expected_digest:
                errors.append(
                    f"ファイル SHA-256 が一致しません ({rel}): actual={actual_digest} expected={expected_digest}"
                )

    index_path = output_dir / "index.html"
    if not index_path.is_file() or index_path.stat().st_size == 0:
        errors.append("index.html が存在しないか空です。")
    sha_path = output_dir / "build-sha.txt"
    if not sha_path.is_file() or sha_path.read_text(encoding="utf-8").strip() != expected_commit_sha:
        errors.append("build-sha.txt が期待 Commit SHA と一致しません。")


def cmd_check_vitest_report(args: argparse.Namespace) -> int:
    report_path = Path(args.report)
    if not report_path.is_file():
        print(f"Vitest レポートが見つかりません: {report_path}", file=sys.stderr)
        return 1

    try:
        report = json.loads(report_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"Vitest レポートの読み込みに失敗しました: {exc}", file=sys.stderr)
        return 1

    if report.get("success") is not True:
        print("Vitest レポートが success=true ではありません。", file=sys.stderr)
        return 1

    failed_suites = int(report.get("numFailedTestSuites", -1))
    failed_tests = int(report.get("numFailedTests", -1))
    todo_tests = int(report.get("numTodoTests", -1))
    total_tests = int(report.get("numTotalTests", 0))
    test_results = report.get("testResults")

    if not isinstance(test_results, list) or len(test_results) == 0:
        print("Vitest レポートに testResults が含まれていません。", file=sys.stderr)
        return 1
    if failed_suites != 0 or failed_tests != 0 or todo_tests != 0 or total_tests <= 0:
        print(
            f"テスト失敗または不完全な結果が検出されました: total={total_tests}, failed={failed_tests}, failedSuites={failed_suites}, todo={todo_tests}",
            file=sys.stderr,
        )
        return 1

    observed_passed = 0
    observed_skipped: list[str] = []
    unexpected_skips: list[str] = []
    failed_assertions: list[str] = []

    for suite in test_results:
        suite_name = str(suite.get("name", "")).replace("\\", "/")
        if suite.get("status") == "failed":
            failed_assertions.append(f"{suite_name} (suite failed)")
        assertions = suite.get("assertionResults")
        if not isinstance(assertions, list):
            print(f"assertionResults が不正です: {suite_name}", file=sys.stderr)
            return 1
        for assertion in assertions:
            status = assertion.get("status")
            title = str(assertion.get("title", ""))
            if status == "passed":
                observed_passed += 1
            elif status in ("skipped", "pending"):
                matched = any(
                    suite_name.endswith(allowed_suffix) and title == allowed_title
                    for allowed_suffix, allowed_title in ALLOWED_SKIPS
                )
                label = f"{suite_name.rsplit('/', 1)[-1]}: {title}"
                if matched:
                    observed_skipped.append(label)
                else:
                    unexpected_skips.append(label)
            else:
                failed_assertions.append(f"{suite_name}: {title} ({status})")

    if failed_assertions:
        print("失敗テストが検出されました: " + "; ".join(failed_assertions), file=sys.stderr)
        return 1

    if unexpected_skips:
        print(
            "許可されていない SKIP が検出されました: " + "; ".join(unexpected_skips),
            file=sys.stderr,
        )
        return 1

    if observed_passed <= 0 or (observed_passed + len(observed_skipped)) != total_tests:
        print(
            f"Vitest 集計値と詳細件数が一致しません: passed={observed_passed}, skipped={len(observed_skipped)}, total={total_tests}",
            file=sys.stderr,
        )
        return 1

    skipped_count = len(observed_skipped)
    skip_notes = "; ".join(observed_skipped) if observed_skipped else "none"
    summary = {
        "passed": observed_passed,
        "skipped": skipped_count,
        "failed": failed_tests,
        "total": total_tests,
        "test_files": len(test_results),
        "skip_notes": skip_notes,
    }
    write_github_output(args.github_output, summary)
    print(
        f"Vitest 検証 OK: files={summary['test_files']}, passed={observed_passed}, skipped={skipped_count}, failed={failed_tests}, skip_notes={skip_notes}"
    )
    return 0


def cmd_create_manifest(args: argparse.Namespace) -> int:
    output_dir = Path(args.output_dir)
    if not output_dir.is_dir():
        print(f"成果物ディレクトリが存在しません: {output_dir}", file=sys.stderr)
        return 1

    if not SHA40_RE.fullmatch(args.commit_sha):
        print(f"Commit SHA の形式が不正です: {args.commit_sha}", file=sys.stderr)
        return 1
    if not SHA40_RE.fullmatch(args.checked_out_sha):
        print(f"Checkout SHA の形式が不正です: {args.checked_out_sha}", file=sys.stderr)
        return 1
    if args.commit_sha != args.checked_out_sha:
        print(
            f"検証した checkout SHA ({args.checked_out_sha}) と commit_sha ({args.commit_sha}) が一致しません。",
            file=sys.stderr,
        )
        return 1

    pull_request_info: dict | None = None
    if args.event_name == "pull_request":
        if args.publishable:
            print("pull_request イベントの成果物に publishable=true は設定できません。", file=sys.stderr)
            return 1
        if not re.fullmatch(r"[0-9]+", args.pr_number or ""):
            print(f"PR 番号が不正です: {args.pr_number}", file=sys.stderr)
            return 1
        if not SHA40_RE.fullmatch(args.pr_head_sha or ""):
            print(f"PR Head SHA の形式が不正です: {args.pr_head_sha}", file=sys.stderr)
            return 1
        if not SHA40_RE.fullmatch(args.pr_base_sha or ""):
            print(f"PR Base SHA の形式が不正です: {args.pr_base_sha}", file=sys.stderr)
            return 1
        pull_request_info = {
            "number": int(args.pr_number),
            "headSha": args.pr_head_sha,
            "baseSha": args.pr_base_sha,
            "mergeCommitSha": args.checked_out_sha,
            "headRef": args.pr_head_ref or args.branch,
            "baseRef": args.pr_base_ref or "",
        }
    elif any([args.pr_number, args.pr_head_sha, args.pr_base_sha]):
        print("pull_request 以外のイベントに PR メタデータは指定できません。", file=sys.stderr)
        return 1

    index_file = output_dir / "index.html"
    sha_file = output_dir / "build-sha.txt"
    if not index_file.is_file() or index_file.stat().st_size == 0:
        print("成果物に非空の index.html が存在しません。", file=sys.stderr)
        return 1
    if not sha_file.is_file() or sha_file.read_text(encoding="utf-8").strip() != args.checked_out_sha:
        print("build-sha.txt の内容が実際の checkout SHA と一致しません。", file=sys.stderr)
        return 1

    if args.test_failed != 0 or args.test_passed <= 0:
        print("テスト成功件数・失敗件数が不正なためマニフェストを作成できません。", file=sys.stderr)
        return 1

    file_hashes: dict[str, str] = {}
    for file_path in sorted(output_dir.rglob("*")):
        if not file_path.is_file():
            continue
        rel = file_path.relative_to(output_dir).as_posix()
        if rel == MANIFEST_FILENAME:
            continue
        file_hashes[rel] = sha256_file(file_path)

    manifest = {
        "schemaVersion": 1,
        "repository": args.repository,
        "commitSha": args.checked_out_sha,
        "checkedOutSha": args.checked_out_sha,
        "ref": args.ref,
        "branch": args.branch,
        "target": args.target,
        "basePath": args.base_path,
        "publishable": args.publishable,
        "workflowPath": args.workflow_path,
        "eventName": args.event_name,
        "runId": str(args.run_id),
        "runAttempt": str(args.run_attempt),
        "pullRequest": pull_request_info,
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "checks": {
            "test": "passed",
            "playableCheck": "passed",
            "compareRulesVnext": "passed",
            "scenarioRulesVnext": "passed",
            "build": "passed",
            "testStats": {
                "files": args.test_files,
                "passed": args.test_passed,
                "skipped": args.test_skipped,
                "failed": args.test_failed,
                "total": args.test_total,
            },
            "skipNotes": args.skip_notes,
        },
        "files": file_hashes,
    }

    manifest_path = output_dir / MANIFEST_FILENAME
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(f"検証マニフェストを生成しました: {manifest_path} (files={len(file_hashes)})")
    return 0


def cmd_verify(args: argparse.Namespace) -> int:
    output_dir = Path(args.output_dir)
    manifest, load_err = load_manifest(output_dir)
    if manifest is None:
        print(load_err, file=sys.stderr)
        return 1

    errors: list[str] = []
    if manifest.get("schemaVersion") != 1:
        errors.append(f"schemaVersion が不正です: {manifest.get('schemaVersion')}")
    if manifest.get("repository") != args.expected_repository:
        errors.append(
            f"リポジトリが一致しません: actual={manifest.get('repository')} expected={args.expected_repository}"
        )
    if not SHA40_RE.fullmatch(args.expected_commit_sha):
        errors.append(f"期待 Commit SHA の形式が不正です: {args.expected_commit_sha}")
    if manifest.get("commitSha") != args.expected_commit_sha:
        errors.append(
            f"Commit SHA が一致しません: actual={manifest.get('commitSha')} expected={args.expected_commit_sha}"
        )
    if manifest.get("checkedOutSha") != args.expected_commit_sha:
        errors.append(
            f"Checked-out SHA が一致しません: actual={manifest.get('checkedOutSha')} expected={args.expected_commit_sha}"
        )
    if manifest.get("ref") != args.expected_ref:
        errors.append(f"ref が一致しません: actual={manifest.get('ref')} expected={args.expected_ref}")
    if manifest.get("branch") != args.expected_branch:
        errors.append(
            f"ブランチが一致しません: actual={manifest.get('branch')} expected={args.expected_branch}"
        )

    expected_target = args.expected_target
    if expected_target == "master" or re.fullmatch(r"[0-9]+th", expected_target):
        errors.append(f"正式安定版・世代別サイトへの公開は許可されていません: {expected_target}")
    if manifest.get("target") != expected_target:
        errors.append(
            f"公開先ターゲットが一致しません: actual={manifest.get('target')} expected={expected_target}"
        )

    expected_base_path = f"/BlackPoker/{urllib.parse.quote(expected_target, safe='/')}/playtest/"
    if manifest.get("basePath") != expected_base_path:
        errors.append(
            f"VITE_BASE_PATH が一致しません: actual={manifest.get('basePath')} expected={expected_base_path}"
        )

    if manifest.get("publishable") is not True:
        errors.append("publishable が true ではありません (PR由来等の未公開用成果物です)。")

    if manifest.get("workflowPath") != args.expected_workflow_path:
        errors.append(
            f"信頼できるワークフロー由来ではありません: actual={manifest.get('workflowPath')} expected={args.expected_workflow_path}"
        )
    if manifest.get("eventName") not in ALLOWED_PUBLISH_EVENTS:
        errors.append(f"公開を許可しないイベント由来です: {manifest.get('eventName')}")
    if manifest.get("pullRequest") is not None:
        errors.append("PR 由来のメタデータを含む成果物は公開できません。")

    run_id = str(manifest.get("runId", ""))
    if not re.fullmatch(r"[0-9]+", run_id):
        errors.append(f"runId が不正です: {run_id}")
    if args.expected_run_id and run_id != str(args.expected_run_id):
        errors.append(f"Run ID が一致しません: actual={run_id} expected={args.expected_run_id}")

    validate_checks_and_files(output_dir, manifest, args.expected_commit_sha, errors)

    if errors:
        for err in errors:
            print(f"[ARTIFACT VERIFICATION ERROR] {err}", file=sys.stderr)
        return 1

    print(
        f"Artifact 整合性検証 OK: commit={args.expected_commit_sha}, runId={run_id}, target={expected_target}, files={len(manifest['files'])}"
    )
    return 0


def cmd_verify_pr_manifest(args: argparse.Namespace) -> int:
    output_dir = Path(args.output_dir)
    manifest, load_err = load_manifest(output_dir)
    if manifest is None:
        print(load_err, file=sys.stderr)
        return 1

    errors: list[str] = []
    if manifest.get("schemaVersion") != 1:
        errors.append(f"schemaVersion が不正です: {manifest.get('schemaVersion')}")
    if manifest.get("eventName") != "pull_request":
        errors.append(f"PR マニフェストの eventName が pull_request ではありません: {manifest.get('eventName')}")
    if manifest.get("publishable") is not False:
        errors.append("PR マニフェストの publishable が false ではありません。")
    if not SHA40_RE.fullmatch(args.expected_checked_out_sha):
        errors.append(f"期待 Checked-out SHA が不正です: {args.expected_checked_out_sha}")
    if manifest.get("commitSha") != args.expected_checked_out_sha:
        errors.append(
            f"commitSha が実 checkout SHA と一致しません: actual={manifest.get('commitSha')} expected={args.expected_checked_out_sha}"
        )
    if manifest.get("checkedOutSha") != args.expected_checked_out_sha:
        errors.append(
            f"checkedOutSha が実 checkout SHA と一致しません: actual={manifest.get('checkedOutSha')} expected={args.expected_checked_out_sha}"
        )

    pr_info = manifest.get("pullRequest")
    if not isinstance(pr_info, dict):
        errors.append("pullRequest メタデータが欠落しています。")
    else:
        if str(pr_info.get("number")) != str(args.expected_pr_number):
            errors.append(
                f"PR番号が一致しません: actual={pr_info.get('number')} expected={args.expected_pr_number}"
            )
        if pr_info.get("headSha") != args.expected_pr_head_sha:
            errors.append(
                f"PR Head SHA が一致しません: actual={pr_info.get('headSha')} expected={args.expected_pr_head_sha}"
            )
        if pr_info.get("baseSha") != args.expected_pr_base_sha:
            errors.append(
                f"PR Base SHA が一致しません: actual={pr_info.get('baseSha')} expected={args.expected_pr_base_sha}"
            )
        if pr_info.get("mergeCommitSha") != args.expected_checked_out_sha:
            errors.append(
                f"mergeCommitSha が実 checkout SHA と一致しません: actual={pr_info.get('mergeCommitSha')} expected={args.expected_checked_out_sha}"
            )

    validate_checks_and_files(output_dir, manifest, args.expected_checked_out_sha, errors)

    if errors:
        for err in errors:
            print(f"[PR MANIFEST VERIFICATION ERROR] {err}", file=sys.stderr)
        return 1

    print(
        f"PR マニフェスト検証 OK: checkedOut={args.expected_checked_out_sha}, pr=#{args.expected_pr_number}, prHead={args.expected_pr_head_sha}"
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Simulator 検証マニフェストの検証・生成ツール")
    subparsers = parser.add_subparsers(dest="command", required=True)

    check_p = subparsers.add_parser("check-vitest-report", help="Vitest JSON レポートの PASS/SKIP を検証する")
    check_p.add_argument("--report", required=True)
    check_p.add_argument("--github-output", required=False)
    check_p.set_defaults(func=cmd_check_vitest_report)

    create_p = subparsers.add_parser("create-manifest", help="検証済み成果物のマニフェストを生成する")
    create_p.add_argument("--output-dir", required=True)
    create_p.add_argument("--repository", required=True)
    create_p.add_argument("--commit-sha", required=True)
    create_p.add_argument("--checked-out-sha", required=True)
    create_p.add_argument("--ref", required=True)
    create_p.add_argument("--branch", required=True)
    create_p.add_argument("--target", required=True)
    create_p.add_argument("--base-path", required=True)
    create_p.add_argument("--publishable", required=True, type=parse_bool)
    create_p.add_argument("--workflow-path", required=True)
    create_p.add_argument("--event-name", required=True)
    create_p.add_argument("--run-id", required=True)
    create_p.add_argument("--run-attempt", required=True)
    create_p.add_argument("--pr-number", required=False, default="")
    create_p.add_argument("--pr-head-sha", required=False, default="")
    create_p.add_argument("--pr-base-sha", required=False, default="")
    create_p.add_argument("--pr-head-ref", required=False, default="")
    create_p.add_argument("--pr-base-ref", required=False, default="")
    create_p.add_argument("--test-passed", required=True, type=int)
    create_p.add_argument("--test-skipped", required=True, type=int)
    create_p.add_argument("--test-failed", required=True, type=int)
    create_p.add_argument("--test-total", required=True, type=int)
    create_p.add_argument("--test-files", required=True, type=int)
    create_p.add_argument("--skip-notes", required=True)
    create_p.set_defaults(func=cmd_create_manifest)

    verify_p = subparsers.add_parser("verify", help="公開前に検証済み成果物のマニフェストを検証する")
    verify_p.add_argument("--output-dir", required=True)
    verify_p.add_argument("--expected-repository", required=True)
    verify_p.add_argument("--expected-commit-sha", required=True)
    verify_p.add_argument("--expected-ref", required=True)
    verify_p.add_argument("--expected-branch", required=True)
    verify_p.add_argument("--expected-target", required=True)
    verify_p.add_argument("--expected-workflow-path", required=True)
    verify_p.add_argument("--expected-run-id", required=False, default="")
    verify_p.set_defaults(func=cmd_verify)

    verify_pr_p = subparsers.add_parser("verify-pr-manifest", help="PR 検証成果物の checkout SHA 一致と非公開性を検証する")
    verify_pr_p.add_argument("--output-dir", required=True)
    verify_pr_p.add_argument("--expected-checked-out-sha", required=True)
    verify_pr_p.add_argument("--expected-pr-number", required=True)
    verify_pr_p.add_argument("--expected-pr-head-sha", required=True)
    verify_pr_p.add_argument("--expected-pr-base-sha", required=True)
    verify_pr_p.set_defaults(func=cmd_verify_pr_manifest)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
