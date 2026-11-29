#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
expected_target=$(python3 "$script_dir/docs-target.py" "$GITHUB_REF")
[[ "$DOCS_TARGET" == "$expected_target" ]]

if [[ "$DOCS_TARGET" == "master" || "$DOCS_TARGET" =~ ^[0-9]+th$ ]]; then
    echo "正式安定版・世代別サイトへのSimulator公開は許可されていません: $DOCS_TARGET" >&2
    exit 1
fi

[[ "$(cat simulator-output/build-sha.txt)" == "$GITHUB_SHA" ]]
test -s simulator-output/index.html

expected_branch=${GITHUB_REF#refs/heads/}
verify_args=(
    --output-dir simulator-output
    --expected-repository "$GITHUB_REPOSITORY"
    --expected-commit-sha "$GITHUB_SHA"
    --expected-ref "$GITHUB_REF"
    --expected-branch "$expected_branch"
    --expected-target "$DOCS_TARGET"
    --expected-workflow-path ".github/workflows/verify_simulator.yaml"
)
if [[ -n "${SIMULATOR_RUN_ID:-}" ]]; then
    verify_args+=(--expected-run-id "$SIMULATOR_RUN_ID")
fi
python3 "$script_dir/verify-simulator-artifact.py" verify "${verify_args[@]}"

git -C pages config user.name "github-actions[bot]"
git -C pages config user.email "41898282+github-actions[bot]@users.noreply.github.com"

# 別workflowが先に公開した場合は、新しい先端の上で対象だけをやり直す。
for attempt in 1 2 3 4 5; do
    git -C pages fetch --no-tags origin refs/heads/gh-pages
    git -C pages reset --hard FETCH_HEAD
    target=pages
    IFS=/ read -ra components <<< "$DOCS_TARGET"
    for component in "${components[@]}"; do
        target="$target/$component"
        [[ ! -L "$target" ]]
        mkdir -p -- "$target"
    done

    playtest_dir="$target/playtest"
    [[ ! -L "$playtest_dir" ]]
    mkdir -p -- "$playtest_dir"

    rsync -a --delete --exclude='/verification-manifest.json' -- simulator-output/ "$playtest_dir/"
    git -C pages add -- "$DOCS_TARGET/playtest"
    if git -C pages diff --cached --quiet; then
        exit 0
    fi
    git -C pages commit -m "docs: Simulatorの確認サイトを更新 ($DOCS_TARGET)"
    bash "$script_dir/check-docs-source.sh" "$SOURCE_REMOTE" "$GITHUB_REF" "$GITHUB_SHA" ""
    if git -C pages push origin HEAD:refs/heads/gh-pages; then
        exit 0
    fi
    if [[ "$attempt" != 5 ]]; then
        sleep 3
    fi
done
echo "gh-pagesのSimulator公開に失敗しました" >&2
exit 1
