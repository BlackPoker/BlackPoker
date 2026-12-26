# BlackPoker Simulator

Experimental / Prototype

このツールは BlackPoker の開発中の検証用ツールです。

現時点では公式の対戦ツールではありません。
ルール処理は完全ではありません。
表示、コマンド仕様、データ構造は予告なく変更される可能性があります。

## Development

```bash
docker compose up
```

### 主要検証コマンド

```bash
# 統合テスト (Vitest)
docker compose run --rm app npm test

# 本番ビルドおよび型チェック
docker compose run --rm app npm run build

# 公式の act.yaml / act-frame.yaml / frame.yaml と定義を比べる（違いがあれば失敗）
docker compose run --rm app npm run compare:rules-vnext

# 新YAML DSL挙動確認CLIシナリオ実行
docker compose run --rm app npm run scenario:rules-vnext

# ルールの YAML の書き間違いと、仕様書が最新かを調べる
docker compose run --rm app npm run rules:check

# 仕様書（docs/bp-language.md）の表を作り直す
docker compose run --rm app npm run rules:docs
```

ルールの YAML（`src/data/rules-vnext/`）の書き方は、[BP言語の仕様書](docs/bp-language.md)にあります。

AI を何のために、どんな考えで作るのかは、[BlackPoker AI 開発思想](docs/ai/AI_PHILOSOPHY.md)にあります。

Open:

```text
http://localhost:5173/
```

## 技術スタック・開発規約

- **主要言語・環境**: TypeScript / Node.js (Vite, Vitest)
- **コンテナ環境**: Docker (`node:20-slim`)
- **Python の使用禁止**:
  - 本シミュレータの実装、テスト、補助スクリプト、データ変換、検証ロジック等において、**Python（`python`, `python3`, `pip`, `venv`, `pytest`, `*.py` ファイル等）の使用・導入・作成は一切禁止**されています。
  - 一時的な確認用途であっても Python は使用せず、必ず TypeScript / Node.js ツールチェーンを使用してください。

## 非目標

初期段階では以下はやらないでください。

- オンライン対戦
- AI対戦
- 完全な自動裁定
- ユーザー認証
- DB保存
- GitHub Pages公開
- 既存公式ルールサイトへのリンク追加
- 既存Actionsの変更

## 最終的な方向性

最終的には、BlackPoker の公式ルール・アクション定義 YAML と連携し、以下ができるツールに育てたいです。

- 盤面再現
- コマンドログ保存
- コマンドログ再生
- 裁定確認
- ルール検証
- バランス調整
- シナリオテスト
- 将来的な GitHub Pages 公開

ただし、今はまず `tools/simulator/` 配下で、壊れにくい最小構成のプロトタイプを作ってください。
