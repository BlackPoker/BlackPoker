#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
scripts="$repo/tools/dev"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL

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
mkdir -p initial/{master,9th,develop/tutorial,BlackPoker/issue551-core-flow/playtest}
printf 'master-rule\n' > initial/master/index.html
printf '9th-rule\n' > initial/9th/index.html
printf 'develop-rule\n' > initial/develop/index.html
printf 'develop-tutorial\n' > initial/develop/tutorial/index.html
printf 'existing-sim-playtest\n' > initial/BlackPoker/issue551-core-flow/playtest/index.html
printf 'old-sim\n' > initial/develop/playtest/stale.js || { mkdir -p initial/develop/playtest && printf 'old-sim\n' > initial/develop/playtest/stale.js; }
git -C initial add .
git -C initial commit -qm initial-pages
git -C initial push -q origin gh-pages

git clone -qb gh-pages "$SOURCE_REMOTE" pages 2>/dev/null || git clone -qb gh-pages "$PWD/remote.git" pages
export SOURCE_REMOTE="$PWD/remote.git"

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

# 2. build-sha.txt 不一致時は拒否されること
printf 'wrong-sha\n' > simulator-output/build-sha.txt
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop bash "$scripts/publish-playtest.sh"; then
    exit 1
fi

# 3. リモート先端進行時は拒否されること
printf '%s\n' "$master_sha" > simulator-output/build-sha.txt
if GITHUB_REF=refs/heads/develop GITHUB_SHA=$master_sha DOCS_TARGET=develop bash "$scripts/publish-playtest.sh"; then
    exit 1
fi
[[ "$(git --git-dir=remote.git rev-parse gh-pages)" == "$before" ]]

# 4. develop と 統合ブランチへの playtest 公開が既存ルール・他サイトを壊さず成功し、並列push競合も再試行すること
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

printf '%s\n' "$develop_sha" > simulator-output/build-sha.txt
printf 'new-develop-playtest\n' > simulator-output/index.html
PATH="$PWD/bin:$PATH" GITHUB_REF=refs/heads/develop GITHUB_SHA=$develop_sha DOCS_TARGET=develop bash "$scripts/publish-playtest.sh"

printf '%s\n' "$integrate_sha" > simulator-output/build-sha.txt
printf 'new-integrate-playtest\n' > simulator-output/index.html
GITHUB_REF=refs/heads/BlackPoker/integrate-simulator-develop GITHUB_SHA=$integrate_sha DOCS_TARGET=BlackPoker/integrate-simulator-develop bash "$scripts/publish-playtest.sh"

printf '%s\n' "$sim_sha" > simulator-output/build-sha.txt
printf 'existing-sim-playtest\n' > simulator-output/index.html
GITHUB_REF=refs/heads/BlackPoker/issue551-core-flow GITHUB_SHA=$sim_sha DOCS_TARGET=BlackPoker/issue551-core-flow bash "$scripts/publish-playtest.sh"

[[ "$(git --git-dir=remote.git show gh-pages:other.html)" == other ]]
[[ "$(git --git-dir=remote.git show gh-pages:master/index.html)" == master-rule ]]
[[ "$(git --git-dir=remote.git show gh-pages:9th/index.html)" == 9th-rule ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/index.html)" == develop-rule ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/tutorial/index.html)" == develop-tutorial ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/playtest/index.html)" == new-develop-playtest ]]
[[ "$(git --git-dir=remote.git show gh-pages:develop/playtest/build-sha.txt)" == "$develop_sha" ]]
[[ "$(git --git-dir=remote.git show gh-pages:BlackPoker/integrate-simulator-develop/playtest/index.html)" == new-integrate-playtest ]]
[[ "$(git --git-dir=remote.git show gh-pages:BlackPoker/integrate-simulator-develop/playtest/build-sha.txt)" == "$integrate_sha" ]]
[[ "$(git --git-dir=remote.git show gh-pages:BlackPoker/issue551-core-flow/playtest/index.html)" == existing-sim-playtest ]]
if git --git-dir=remote.git cat-file -e gh-pages:develop/playtest/stale.js 2>/dev/null; then
    exit 1
fi
echo "playtest公開、安定版/世代保護、既存サイト非破壊、並列再試行を確認しました"
