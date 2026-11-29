"""対象リポジトリ・ブランチ・Commit SHA に対応する検証済み Simulator Artifact を解決する。"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.parse
import urllib.request


ALLOWED_EVENTS = {"push", "workflow_dispatch"}


def write_github_output(output_path: str | None, pairs: dict[str, str]) -> None:
    if not output_path:
        return
    with Path(output_path).open("a", encoding="utf-8", newline="\n") as handle:
        for key, value in pairs.items():
            clean = str(value).replace("\r", " ").replace("\n", " ")
            handle.write(f"{key}={clean}\n")


def api_get_json(url: str, token: str) -> dict:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "blackpoker-ci-artifact-resolver",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def is_trusted_run(
    run: dict,
    *,
    repo: str,
    branch: str,
    sha: str,
    expected_workflow: str,
) -> tuple[bool, str]:
    if run.get("path") != expected_workflow:
        return False, f"対象外ワークフロー ({run.get('path')})"
    run_repo = (run.get("repository") or {}).get("full_name")
    if run_repo != repo:
        return False, f"リポジトリ不一致 ({run_repo})"
    head_repo = (run.get("head_repository") or {}).get("full_name")
    if head_repo != repo:
        return False, f"head_repository 不一致またはフォーク由来 ({head_repo})"
    if run.get("event") not in ALLOWED_EVENTS:
        return False, f"公開対象外イベント ({run.get('event')})"
    if run.get("head_branch") != branch:
        return False, f"ブランチ不一致 ({run.get('head_branch')} != {branch})"
    if run.get("head_sha") != sha:
        return False, f"SHA不一致 ({run.get('head_sha')} != {sha})"
    if run.get("status") != "completed" or run.get("conclusion") != "success":
        return (
            False,
            f"未完了または失敗した run (status={run.get('status')}, conclusion={run.get('conclusion')})",
        )
    return True, ""


def resolve(args: argparse.Namespace) -> tuple[bool, dict[str, str], str]:
    target = args.target
    if target == "master" or re.fullmatch(r"[0-9]+th", target):
        reason = f"正式安定版・世代別サイト ({target}) へのSimulator公開は許可されていません。"
        return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason

    if not args.ref.startswith("refs/heads/"):
        reason = f"ブランチ ref が不正です: {args.ref}"
        return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason

    if not re.fullmatch(r"[0-9a-f]{40}", args.sha):
        reason = f"Commit SHA の形式が不正です: {args.sha}"
        return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason

    branch = args.ref.removeprefix("refs/heads/")
    expected_artifact_name = f"{args.artifact_prefix}{args.sha}"
    api_base = args.api_base.rstrip("/")
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""

    candidate_runs: list[dict] = []
    explicit_reject_reasons: list[str] = []

    try:
        if args.run_id:
            if not re.fullmatch(r"[0-9]+", args.run_id):
                reason = f"指定された simulator_run_id の形式が不正です: {args.run_id}"
                return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason
            run_data = api_get_json(f"{api_base}/repos/{args.repo}/actions/runs/{args.run_id}", token)
            ok, msg = is_trusted_run(
                run_data,
                repo=args.repo,
                branch=branch,
                sha=args.sha,
                expected_workflow=args.expected_workflow,
            )
            if not ok:
                explicit_reject_reasons.append(f"Run {args.run_id}: {msg}")
            else:
                candidate_runs.append(run_data)
        else:
            query = urllib.parse.urlencode(
                {"head_sha": args.sha, "status": "completed", "per_page": 50}
            )
            runs_data = api_get_json(f"{api_base}/repos/{args.repo}/actions/runs?{query}", token)
            raw_runs = runs_data.get("workflow_runs") or []
            raw_runs.sort(key=lambda item: str(item.get("created_at", "")), reverse=True)
            for run_item in raw_runs:
                ok, _ = is_trusted_run(
                    run_item,
                    repo=args.repo,
                    branch=branch,
                    sha=args.sha,
                    expected_workflow=args.expected_workflow,
                )
                if ok:
                    candidate_runs.append(run_item)
    except urllib.error.HTTPError as exc:
        reason = f"GitHub Actions API 呼び出しに失敗しました (HTTP {exc.code}): {exc.reason}"
        return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason
    except urllib.error.URLError as exc:
        reason = f"GitHub Actions API への接続に失敗しました: {exc.reason}"
        return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason

    saw_expired_artifact = False
    for run in candidate_runs:
        run_id = str(run.get("id", ""))
        if not run_id:
            continue
        try:
            artifacts_data = api_get_json(
                f"{api_base}/repos/{args.repo}/actions/runs/{run_id}/artifacts?per_page=100",
                token,
            )
        except urllib.error.HTTPError as exc:
            reason = f"Artifact 一覧取得に失敗しました (HTTP {exc.code}, run={run_id}): {exc.reason}"
            return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason

        for artifact in artifacts_data.get("artifacts") or []:
            if artifact.get("name") != expected_artifact_name:
                continue
            if artifact.get("expired") is True:
                saw_expired_artifact = True
                continue
            return (
                True,
                {
                    "found": "true",
                    "run_id": run_id,
                    "artifact_name": expected_artifact_name,
                    "reason": "",
                },
                "",
            )

    if explicit_reject_reasons:
        reason = (
            f"指定された Run が公開条件を満たしません ({'; '.join(explicit_reject_reasons)})。"
            f"対象ブランチ ({branch}) / SHA ({args.sha}) で verify_simulator.yaml を成功させてください。"
        )
    elif saw_expired_artifact:
        reason = (
            f"対象 SHA ({args.sha}) の検証済み Simulator Artifact ({expected_artifact_name}) は保持期限切れです。"
            "verify_simulator.yaml を再実行して Artifact を再生成してください。"
        )
    else:
        reason = (
            f"対象ブランチ ({branch}) / SHA ({args.sha}) で成功した verify_simulator.yaml の有効な Artifact ({expected_artifact_name}) が見つかりません。"
            "先に verify_simulator.yaml を実行・成功させてください。"
        )
    return False, {"found": "false", "run_id": "", "artifact_name": "", "reason": reason}, reason


def main() -> int:
    parser = argparse.ArgumentParser(description="検証済み Simulator Artifact の解決ツール")
    parser.add_argument("--repo", required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--expected-workflow", default=".github/workflows/verify_simulator.yaml")
    parser.add_argument("--artifact-prefix", default="verified-simulator-")
    parser.add_argument("--mode", choices=("strict", "optional"), required=True)
    parser.add_argument("--run-id", default="")
    parser.add_argument("--api-base", default="https://api.github.com")
    parser.add_argument("--github-output", default="")
    args = parser.parse_args()

    found, outputs, reason = resolve(args)
    write_github_output(args.github_output or None, outputs)

    if found:
        print(
            f"検証済み Simulator Artifact を特定しました: run_id={outputs['run_id']}, artifact={outputs['artifact_name']}"
        )
        return 0

    if args.mode == "strict":
        print(f"[SIMULATOR ARTIFACT ERROR] {reason}", file=sys.stderr)
        return 1

    print(f"[SIMULATOR PUBLISH HELD] {reason}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
