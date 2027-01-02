import { defineConfig } from "astro/config";

export default defineConfig({
  base: process.env.KIT_BASE || "/BlackPoker/local/core-rule-kit/",
  trailingSlash: "always",
  // 文の間の空白を、HTMLの決まりどおりに残す（Astro 7の既定の "jsx" は、改行をはさんだ空白を消す）。
  compressHTML: true,
  // 画面の幅の条件を、iOS 16.4より前のSafariも読める min-width / max-width の書き方で出す。
  vite: { build: { cssTarget: "safari15.4" } },
});
