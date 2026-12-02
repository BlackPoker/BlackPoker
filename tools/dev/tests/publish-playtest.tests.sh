#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
scripts="$repo/tools/dev"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
export GITHUB_REPOSITORY="BlackPoker/BlackPoker"

cd -- "$scratch"
git init --bare -q remote.git
git init -q -b master initial
git -C initial commit -qm master --allow-empty
git -C initial tag -a v9.1.2 -m test
master_sha=$(git -C initial rev-parse HEAD)

git -C initial switch -q -c 9th
git -C initial commit -qm 9th --allow-empty
ninth_sha=$(git -C initial rev-parse HEAD)

git -C initial switch -q -c develop
git -C initial commit -qm develop --allow-empty
develop_sha=$(git -C initial rev-parse HEAD)

git -C initial switch -q -c BlackPoker/issue551-core-flow
git -C initial commit -qm sim --allow-empty
sim_sha=$(git -C initial rev-parse HEAD)

git -C initial switch -q -c BlackPoker/integrate-simulator-develop
git -C initial commit -qm integrate --allow-empty
integrate_sha=$(git -C initial rev-parse HEAD)

git -C initial remote add origin "$PWD/remote.git"
git -C initial push -q origin master 9th develop BlackPoker/issue551-core-flow BlackPoker/integrate-simulator-develop refs/tags/v9.1.2

git -C initial switch -q --orphan gh-pages
git -C initial rm -rf . >/dev/null 2>&1 || true
mkdir -p initial/{master,9th,develop/tutorial,develop/playtest,BlackPoker/issue551-core-flow/playtest}
printf 'master-rule\n' > initial/master/index.html
printf '9th-rule\n' > initial/9th/index.html
mkdir -p initial/develop/core-rule-kit
printf 'keep-kit\n' > initial/develop/core-rule-kit/index.html
printf 'develop-rule\n' > initial/develop/index.html
printf 'develop-tutorial\n' > initial/develop/tutorial/index.html
printf 'existing-sim-playtest\n' > initial/BlackPoker/issue551-core-flow/playtest/index.html
printf 'old-sim\n' > initial/develop/playtest/stale.js
git -C initial add .
git -C initial commit -qm initial-pages
git -C initial push -q origin gh-pages

export SOURCE_REMOTE="$PWD/remote.git"
git clone -qb gh-pages "$SOURCE_REMOTE" pages

prepare_verified_output() {
    local sha=$1
    local ref=$2
    local branch=$3
    local target=$4
    local base_path=$5
    local html=$6
    local run_id=$7
    local publishable=${8:-true}
    local workflow_path=${9:-.github/workflows/verify_simulator.yaml}
    local event_name=${10:-push}
    local failed_count=${11:-0}
    local checked_out_sha=${12:-$sha}

    rm -rf simulator-output
    mkdir -p simulator-output/assets
    printf '%s\n' "$sha" > simulator-output/build-sha.txt
    printf '%s\n' "$html" > simulator-output/index.html
    printf 'console.log("ok");\n' > simulator-output/assets/app.js

    local manifest_args=(
        --output-dir simulator-output
        --repository "$GITHUB_REPOSITORY"
        --commit-sha "$sha"
        --checked-out-sha "$checked_out_sha"
        --ref "$ref"
        --branch "$branch"
        --target "$target"
        --base-path "$base_path"
        --publishable "$publishable"
        --workflow-path "$workflow_path"
        --event-name "$event_name"
        --run-id "$run_id"
        --run-attempt 1
        --test-passed 3912
        --test-skipped 1
        --test-failed 0
        --test-total 3913
        --test-files 282
        --skip-notes "stage3HoldoutRunner.test.ts: allowed"
    )
    if [[ "$event_name" == "pull_request" ]]; then
        manifest_args+=(
            --pr-number 688
            --pr-head-sha "$integrate_sha"
            --pr-base-sha "$develop_sha"
            --pr-head-ref "$branch"
            --pr-base-ref develop
        )
    fi
    python3 "$scripts/verify-simulator-artifact.py" create-manifest "${manifest_args[@]}"

    if [[ "$failed_count" != "0" ]]; then
        python3 - <<'PY'
import json
from pathlib import Path
p = Path("simulator-output/verification-manifest.json")
d = json.loads(p.read_text(encoding="utf-8"))
d["checks"]["test"] = "failed"
d["checks"]["testStats"]["failed"] = 1
p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
PY
    fi
}

# 1. master と 9th への playtest 公開は拒否されること
before=$(git -C pages rev-parse HEAD)
mkdir -p simulator-output
printf '%s\n' "$master_sha" > simulator-output/build-sha.txt
printf 'forbidden\n' > simulator-output/index.html
if GITHUB_REF=refs/heads/master GITHUB_SHA=$master_sha DOCS_TARGET=master bash "$scripts/publish-playtest.sh"; then
    exit 1
fi
printf '%s\n' "$ninth_sha" > simulator-output/build-sha.txt
if GITHUB_REF=refs/heads/9th GITHUB_SHA=$ninth_sha DOCS_TARGET=9th bash "$scripts/publish-playtest.sh"; then
    exit 1
fi
[[ "$(git --git-dir=remote.git rev-parse gh-pages)" == "$before" ]]

# 2. verification-manifest.json 欠落・PR由来・非信頼workflow・テスト失敗・ファイル改ざん・SHA不一致は拒否されること
rm -rf simulator-output
mkdir -p simulator-output
printf '%s\n' "$develop_sha" > simulator-output/build-sha.txt
printf 'no-manifest\n' > simulator-output/index.html
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=101 bash "$scripts/publish-playtest.sh"; then
    exit 1
fi

prepare_verified_output "$develop_sha" "refs/heads/develop" "develop" "develop" "/BlackPoker/develop/playtest/" "pr-build" "102" "false" ".github/workflows/verify_simulator.yaml" "pull_request"
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=102 bash "$scripts/publish-playtest.sh"; then
    exit 1
fi

prepare_verified_output "$develop_sha" "refs/heads/develop" "develop" "develop" "/BlackPoker/develop/playtest/" "untrusted" "103" "true" ".github/workflows/untrusted.yaml" "push"
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=103 bash "$scripts/publish-playtest.sh"; then
    exit 1
fi

prepare_verified_output "$develop_sha" "refs/heads/develop" "develop" "develop" "/BlackPoker/develop/playtest/" "failed-test" "104" "true" ".github/workflows/verify_simulator.yaml" "push" "1"
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=104 bash "$scripts/publish-playtest.sh"; then
    exit 1
fi

prepare_verified_output "$develop_sha" "refs/heads/develop" "develop" "develop" "/BlackPoker/develop/playtest/" "valid-before-tamper" "105" "true"
printf 'tampered\n' > simulator-output/index.html
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=105 bash "$scripts/publish-playtest.sh"; then
    exit 1
fi

prepare_verified_output "$master_sha" "refs/heads/develop" "develop" "develop" "/BlackPoker/develop/playtest/" "stale-sha" "106" "true"
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=106 bash "$scripts/publish-playtest.sh"; then
    exit 1
fi

# 3. リモート先端進行時は拒否されること
prepare_verified_output "$master_sha" "refs/heads/develop" "develop" "develop" "/BlackPoker/develop/playtest/" "moved-head" "107" "true"
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$master_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=107 bash "$scripts/publish-playtest.sh"; then
    exit 1
fi
[[ "$(git --git-dir=remote.git rev-parse gh-pages)" == "$before" ]]

# 4. develop と 統合ブランチへの検証済み playtest 公開が成功し、manifest が公開サイトへ漏れず、他サイトを壊さず、並列push競合も再試行すること
mkdir -p bin
export REAL_GIT TEST_SCRATCH
REAL_GIT=$(command -v git)
TEST_SCRATCH=$PWD
cat > bin/git <<'SH'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == -C && "${2:-}" == pages && "${3:-}" == push && ! -f "$TEST_SCRATCH/concurrent" ]]; then
    touch "$TEST_SCRATCH/concurrent"
    printf 'other\n' > "$TEST_SCRATCH/initial/other.html"
    "$REAL_GIT" -C "$TEST_SCRATCH/initial" add other.html
    "$REAL_GIT" -C "$TEST_SCRATCH/initial" commit -qm concurrent
    "$REAL_GIT" -C "$TEST_SCRATCH/initial" push -q origin gh-pages
fi
exec "$REAL_GIT" "$@"
SH
chmod +x bin/git

prepare_verified_output "$develop_sha" "refs/heads/develop" "develop" "develop" "/BlackPoker/develop/playtest/" "new-develop-playtest" "201"
PATH="$PWD/bin:$PATH" GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop SIMULATOR_RUN_ID=201 bash "$scripts/publish-playtest.sh"

prepare_verified_output "$integrate_sha" "refs/heads/BlackPoker/integrate-simulator-develop" "BlackPoker/integrate-simulator-develop" "BlackPoker/integrate-simulator-develop" "/BlackPoker/BlackPoker/integrate-simulator-develop/playtest/" "new-integrate-playtest" "202"
GITHUB_REF=refs/heads/BlackPoker/integrate-simulator-develop GITHUB_SHA=$integrate_sha DOCS_TARGET=BlackPoker/integrate-simulator-develop SIMULATOR_RUN_ID=202 bash "$scripts/publish-playtest.sh"

prepare_verified_output "$sim_sha" "refs/heads/BlackPoker/issue551-core-flow" "BlackPoker/issue551-core-flow" "BlackPoker/issue551-core-flow" "/BlackPoker/BlackPoker/issue551-core-flow/playtest/" "existing-sim-playtest" "203"
GITHUB_REF=refs/heads/BlackPoker/issue551-core-flow GITHUB_SHA=$sim_sha DOCS_TARGET=BlackPoker/issue551-core-flow SIMULATOR_RUN_ID=203 bash "$scripts/publish-playtest.sh"

[[ "$(git --git-dir=remote.git show gh-pages:other.html)" == other ]]
[[ "$(git --git-dir=remote.git show gh-pages:master/index.html)" == master-rule ]]
[[ "$(git --git-dir=remote.git show gh-pages:9th/index.html)" == 9th-rule ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/index.html)" == develop-rule ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/core-rule-kit/index.html)" == keep-kit ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/tutorial/index.html)" == develop-tutorial ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/playtest/index.html)" == new-develop-playtest ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/playtest/build-sha.txt)" == "$develop_sha" ]]
[[ "$(git --git-dir=remote.git show gh-pages:BlackPoker/integrate-simulator-develop/playtest/index.html)" == new-integrate-playtest ]]
[[ "$(git --git-dir=remote.git show gh-pages:BlackPoker/integrate-simulator-develop/playtest/build-sha.txt)" == "$integrate_sha" ]]
[[ "$(git --git-dir=remote.git show gh-pages:BlackPoker/issue551-core-flow/playtest/index.html)" == existing-sim-playtest ]]
if git --git-dir=remote.git cat-file -e gh-pages:develop/playtest/stale.js 2>/dev/null; then
    exit 1
fi
if git --git-dir=remote.git cat-file -e gh-pages:develop/playtest/verification-manifest.json 2>/dev/null; then
    exit 1
fi
echo "playtest公開、未検証Artifact拒否、改ざん検知、安定版/世代保護、既存サイト非破壊、並列再試行を確認しました"
