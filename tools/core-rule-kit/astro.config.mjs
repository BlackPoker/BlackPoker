import { defineConfig } from "astro/config";

export default defineConfig({
  base: process.env.KIT_BASE || "/BlackPoker/local/core-rule-kit/",
  trailingSlash: "always",
});
