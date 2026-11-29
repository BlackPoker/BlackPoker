#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
scripts="$repo/tools/dev"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch" "${SERVER_PID:-}"' EXIT

cd -- "$scratch"

# 1. check-vitest-report の検証 (0 skip / 許可済み 1 skip / 想定外 skip / fail)
cat > vitest-clean.json <<'JSON'
{
  "success": true,
  "numFailedTestSuites": 0,
  "numFailedTests": 0,
  "numTodoTests": 0,
  "numPassedTests": 2,
  "numPendingTests": 0,
  "numTotalTests": 2,
  "testResults": [
    {
      "name": "/src/tools/simulator/src/tests/core.test.ts",
      "status": "passed",
      "assertionResults": [
        {"title": "t1", "status": "passed"},
        {"title": "t2", "status": "passed"}
      ]
    }
  ]
}
JSON
python3 "$scripts/verify-simulator-artifact.py" check-vitest-report --report vitest-clean.json --github-output out-clean.txt
grep -q '^passed=2$' out-clean.txt
grep -q '^skipped=0$' out-clean.txt

cat > vitest-allowed-skip.json <<'JSON'
{
  "success": true,
  "numFailedTestSuites": 0,
  "numFailedTests": 0,
  "numTodoTests": 0,
  "numPassedTests": 2,
  "numPendingTests": 0,
  "numTotalTests": 2,
  "testResults": [
    {
      "name": "/src/tools/simulator/src/tests/ai/stage3HoldoutRunner.test.ts",
      "status": "passed",
      "assertionResults": [
        {"title": "通常テスト", "status": "passed"},
        {"title": "実原本が存在する場合: Gen 7 & Gen 5 Champion の固定 Digest と完全一致する", "status": "pending"}
      ]
    }
  ]
}
JSON
python3 "$scripts/verify-simulator-artifact.py" check-vitest-report --report vitest-allowed-skip.json --github-output out-allowed.txt
grep -q '^passed=1$' out-allowed.txt
grep -q '^skipped=1$' out-allowed.txt

cat > vitest-unexpected-skip.json <<'JSON'
{
  "success": true,
  "numFailedTestSuites": 0,
  "numFailedTests": 0,
  "numTodoTests": 0,
  "numPassedTests": 1,
  "numPendingTests": 1,
  "numTotalTests": 2,
  "testResults": [
    {
      "name": "/src/tools/simulator/src/tests/other.test.ts",
      "status": "passed",
      "assertionResults": [
        {"title": "ok", "status": "passed"},
        {"title": "accidental skip", "status": "skipped"}
      ]
    }
  ]
}
JSON
if python3 "$scripts/verify-simulator-artifact.py" check-vitest-report --report vitest-unexpected-skip.json 2>/dev/null; then
    exit 1
fi

cat > vitest-failed.json <<'JSON'
{
  "success": false,
  "numFailedTestSuites": 1,
  "numFailedTests": 1,
  "numTodoTests": 0,
  "numPassedTests": 1,
  "numPendingTests": 0,
  "numTotalTests": 2,
  "testResults": [
    {
      "name": "/src/tools/simulator/src/tests/other.test.ts",
      "status": "failed",
      "assertionResults": [
        {"title": "ok", "status": "passed"},
        {"title": "boom", "status": "failed"}
      ]
    }
  ]
}
JSON
if python3 "$scripts/verify-simulator-artifact.py" check-vitest-report --report vitest-failed.json 2>/dev/null; then
    exit 1
fi

# 2. resolve-simulator-artifact.py のローカルモックAPI検証
SHA_OK="1111111111111111111111111111111111111111"
SHA_EXPIRED="2222222222222222222222222222222222222222"
SHA_MISSING="3333333333333333333333333333333333333333"

cat > mock_server.py <<'PY'
import http.server
import json
import sys
import urllib.parse

SHA_OK = "1111111111111111111111111111111111111111"
SHA_EXPIRED = "2222222222222222222222222222222222222222"

RUNS = {
    "5001": {
        "id": 5001,
        "path": ".github/workflows/verify_simulator.yaml",
        "event": "pull_request",
        "status": "completed",
        "conclusion": "success",
        "head_branch": "develop",
        "head_sha": SHA_OK,
        "created_at": "2026-11-29T10:05:00Z",
        "repository": {"full_name": "BlackPoker/BlackPoker"},
        "head_repository": {"full_name": "BlackPoker/BlackPoker"},
    },
    "5002": {
        "id": 5002,
        "path": ".github/workflows/verify_simulator.yaml",
        "event": "push",
        "status": "completed",
        "conclusion": "success",
        "head_branch": "develop",
        "head_sha": SHA_OK,
        "created_at": "2026-11-29T10:04:00Z",
        "repository": {"full_name": "BlackPoker/BlackPoker"},
        "head_repository": {"full_name": "attacker/fork"},
    },
    "5003": {
        "id": 5003,
        "path": ".github/workflows/evil.yaml",
        "event": "push",
        "status": "completed",
        "conclusion": "success",
        "head_branch": "develop",
        "head_sha": SHA_OK,
        "created_at": "2026-11-29T10:03:00Z",
        "repository": {"full_name": "BlackPoker/BlackPoker"},
        "head_repository": {"full_name": "BlackPoker/BlackPoker"},
    },
    "5004": {
        "id": 5004,
        "path": ".github/workflows/verify_simulator.yaml",
        "event": "push",
        "status": "completed",
        "conclusion": "success",
        "head_branch": "other-branch",
        "head_sha": SHA_OK,
        "created_at": "2026-11-29T10:02:00Z",
        "repository": {"full_name": "BlackPoker/BlackPoker"},
        "head_repository": {"full_name": "BlackPoker/BlackPoker"},
    },
    "5005": {
        "id": 5005,
        "path": ".github/workflows/verify_simulator.yaml",
        "event": "push",
        "status": "completed",
        "conclusion": "failure",
        "head_branch": "develop",
        "head_sha": SHA_OK,
        "created_at": "2026-11-29T10:01:00Z",
        "repository": {"full_name": "BlackPoker/BlackPoker"},
        "head_repository": {"full_name": "BlackPoker/BlackPoker"},
    },
    "5006": {
        "id": 5006,
        "path": ".github/workflows/verify_simulator.yaml",
        "event": "push",
        "status": "completed",
        "conclusion": "success",
        "head_branch": "develop",
        "head_sha": SHA_OK,
        "created_at": "2026-11-29T10:00:00Z",
        "repository": {"full_name": "BlackPoker/BlackPoker"},
        "head_repository": {"full_name": "BlackPoker/BlackPoker"},
    },
    "6001": {
        "id": 6001,
        "path": ".github/workflows/verify_simulator.yaml",
        "event": "push",
        "status": "completed",
        "conclusion": "success",
        "head_branch": "develop",
        "head_sha": SHA_EXPIRED,
        "created_at": "2026-11-29T09:00:00Z",
        "repository": {"full_name": "BlackPoker/BlackPoker"},
        "head_repository": {"full_name": "BlackPoker/BlackPoker"},
    },
}

ARTIFACTS = {
    "5001": [{"name": f"verified-simulator-{SHA_OK}", "expired": False}],
    "5002": [{"name": f"verified-simulator-{SHA_OK}", "expired": False}],
    "5003": [{"name": f"verified-simulator-{SHA_OK}", "expired": False}],
    "5004": [{"name": f"verified-simulator-{SHA_OK}", "expired": False}],
    "5005": [{"name": f"verified-simulator-{SHA_OK}", "expired": False}],
    "5006": [{"name": f"verified-simulator-{SHA_OK}", "expired": False}],
    "6001": [{"name": f"verified-simulator-{SHA_EXPIRED}", "expired": True}],
}

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        prefix = "/repos/BlackPoker/BlackPoker/actions/runs"
        if parsed.path == prefix:
            sha = qs.get("head_sha", [""])[0]
            items = [r for r in RUNS.values() if r["head_sha"] == sha]
            payload = {"workflow_runs": items}
        elif parsed.path.startswith(prefix + "/") and parsed.path.endswith("/artifacts"):
            rid = parsed.path.split("/")[-2]
            payload = {"artifacts": ARTIFACTS.get(rid, [])}
        elif parsed.path.startswith(prefix + "/"):
            rid = parsed.path.split("/")[-1]
            payload = RUNS[rid]
        else:
            self.send_response(404)
            self.end_headers()
            return
        body = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)

server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
print(server.server_port, flush=True)
server.serve_forever()
PY

python3 mock_server.py > port.txt &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true; rm -rf -- "$scratch"' EXIT
for _ in $(seq 1 30); do
    if [[ -s port.txt ]]; then
        break
    fi
    sleep 0.1
done
PORT=$(cat port.txt)
API_BASE="http://127.0.0.1:${PORT}"

# 2a. PR由来/フォーク由来/別workflow/別ブランチ/失敗runを無視し、唯一の信頼Run 5006を自動解決できること
python3 "$scripts/resolve-simulator-artifact.py" \
    --repo BlackPoker/BlackPoker --ref refs/heads/develop --sha "$SHA_OK" --target develop \
    --mode strict --api-base "$API_BASE" --github-output resolve-ok.txt
grep -q '^found=true$' resolve-ok.txt
grep -q '^run_id=5006$' resolve-ok.txt
grep -q "^artifact_name=verified-simulator-${SHA_OK}$" resolve-ok.txt

# 2b. 明示 --run-id で不正な run (PR 5001 / フォーク 5002 / 失敗 5005) を指定した場合は拒否すること
for bad_id in 5001 5002 5003 5004 5005; do
    if python3 "$scripts/resolve-simulator-artifact.py" \
        --repo BlackPoker/BlackPoker --ref refs/heads/develop --sha "$SHA_OK" --target develop \
        --mode strict --run-id "$bad_id" --api-base "$API_BASE" 2>/dev/null; then
        exit 1
    fi
done

# 2c. Artifact 期限切れ: strict は失敗、optional は found=false + 期限切れ理由を返して成功
if python3 "$scripts/resolve-simulator-artifact.py" \
    --repo BlackPoker/BlackPoker --ref refs/heads/develop --sha "$SHA_EXPIRED" --target develop \
    --mode strict --api-base "$API_BASE" 2>/dev/null; then
    exit 1
fi
python3 "$scripts/resolve-simulator-artifact.py" \
    --repo BlackPoker/BlackPoker --ref refs/heads/develop --sha "$SHA_EXPIRED" --target develop \
    --mode optional --api-base "$API_BASE" --github-output resolve-exp.txt 2>/dev/null
grep -q '^found=false$' resolve-exp.txt
grep -q '保持期限切れ' resolve-exp.txt

# 2d. Artifact 欠落: strict は失敗、optional は found=false + 未実行理由を返す
if python3 "$scripts/resolve-simulator-artifact.py" \
    --repo BlackPoker/BlackPoker --ref refs/heads/develop --sha "$SHA_MISSING" --target develop \
    --mode strict --api-base "$API_BASE" 2>/dev/null; then
    exit 1
fi
python3 "$scripts/resolve-simulator-artifact.py" \
    --repo BlackPoker/BlackPoker --ref refs/heads/develop --sha "$SHA_MISSING" --target develop \
    --mode optional --api-base "$API_BASE" --github-output resolve-miss.txt 2>/dev/null
grep -q '^found=false$' resolve-miss.txt
grep -q 'verify_simulator.yaml' resolve-miss.txt

# 2e. master / 9th への解決要求は拒否されること
if python3 "$scripts/resolve-simulator-artifact.py" \
    --repo BlackPoker/BlackPoker --ref refs/heads/master --sha "$SHA_OK" --target master \
    --mode strict --api-base "$API_BASE" 2>/dev/null; then
    exit 1
fi

# 3. PR 検証時の実 checkout SHA（仮想マージコミット）と PR Head SHA の分離記録・改ざん/公開防止テスト
PR_BASE_SHA="4444444444444444444444444444444444444444"
PR_HEAD_SHA="5555555555555555555555555555555555555555"
PR_MERGE_SHA="6666666666666666666666666666666666666666"

mkdir -p pr-out
printf '%s\n' "$PR_MERGE_SHA" > pr-out/build-sha.txt
printf '<html>pr</html>\n' > pr-out/index.html

# 3a. commit-sha (PR_HEAD_SHA) と checked-out-sha (PR_MERGE_SHA) が不一致なら生成を拒否すること
if python3 "$scripts/verify-simulator-artifact.py" create-manifest \
    --output-dir pr-out --repository BlackPoker/BlackPoker \
    --commit-sha "$PR_HEAD_SHA" --checked-out-sha "$PR_MERGE_SHA" \
    --ref refs/pull/688/merge --branch feature-branch --target pr-688-merge-preview --base-path / \
    --publishable false --workflow-path .github/workflows/verify_simulator.yaml --event-name pull_request \
    --run-id 7001 --run-attempt 1 --pr-number 688 --pr-head-sha "$PR_HEAD_SHA" --pr-base-sha "$PR_BASE_SHA" \
    --test-passed 3912 --test-skipped 1 --test-failed 0 --test-total 3913 --test-files 282 --skip-notes allowed 2>/dev/null; then
    exit 1
fi

# 3b. pull_request で publishable=true を指定した場合は拒否すること
if python3 "$scripts/verify-simulator-artifact.py" create-manifest \
    --output-dir pr-out --repository BlackPoker/BlackPoker \
    --commit-sha "$PR_MERGE_SHA" --checked-out-sha "$PR_MERGE_SHA" \
    --ref refs/pull/688/merge --branch feature-branch --target pr-688-merge-preview --base-path / \
    --publishable true --workflow-path .github/workflows/verify_simulator.yaml --event-name pull_request \
    --run-id 7002 --run-attempt 1 --pr-number 688 --pr-head-sha "$PR_HEAD_SHA" --pr-base-sha "$PR_BASE_SHA" \
    --test-passed 3912 --test-skipped 1 --test-failed 0 --test-total 3913 --test-files 282 --skip-notes allowed 2>/dev/null; then
    exit 1
fi

# 3c. 実 checkout SHA (=PR_MERGE_SHA) を commitSha / checkedOutSha / build-sha.txt に一致させ、PR HEAD/BASE SHA を別記録したPR成果物の検証成功＆公開拒否
python3 "$scripts/verify-simulator-artifact.py" create-manifest \
    --output-dir pr-out --repository BlackPoker/BlackPoker \
    --commit-sha "$PR_MERGE_SHA" --checked-out-sha "$PR_MERGE_SHA" \
    --ref refs/pull/688/merge --branch feature-branch --target pr-688-merge-preview --base-path / \
    --publishable false --workflow-path .github/workflows/verify_simulator.yaml --event-name pull_request \
    --run-id 7003 --run-attempt 1 --pr-number 688 --pr-head-sha "$PR_HEAD_SHA" --pr-base-sha "$PR_BASE_SHA" \
    --pr-head-ref feature-branch --pr-base-ref develop \
    --test-passed 3912 --test-skipped 1 --test-failed 0 --test-total 3913 --test-files 282 --skip-notes allowed

python3 "$scripts/verify-simulator-artifact.py" verify-pr-manifest \
    --output-dir pr-out \
    --expected-checked-out-sha "$PR_MERGE_SHA" \
    --expected-pr-number 688 \
    --expected-pr-head-sha "$PR_HEAD_SHA" \
    --expected-pr-base-sha "$PR_BASE_SHA"

if python3 "$scripts/verify-simulator-artifact.py" verify \
    --output-dir pr-out --expected-repository BlackPoker/BlackPoker \
    --expected-commit-sha "$PR_MERGE_SHA" --expected-ref refs/pull/688/merge \
    --expected-branch feature-branch --expected-target pr-688-merge-preview \
    --expected-workflow-path .github/workflows/verify_simulator.yaml --expected-run-id 7003 2>/dev/null; then
    exit 1
fi

echo "Vitest SKIP検査・Artifact解決・PR実checkout SHA検証・不正Run拒否・期限切れ/欠落検知のテストが完了しました"
