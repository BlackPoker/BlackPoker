import { defineConfig } from "vitest/config";

export default defineConfig({
  server: {
    watch: null,
  },
  test: {
    environment: "node",
    pool: "forks",
    maxWorkers: 1,
    isolate: false,



    silent: true,
    // 15秒を超えうる長い試験は、その試験に上限を書く（vitest 4 は、終わった試験にもこの上限を当てる）
    testTimeout: 15000,
    hookTimeout: 15000,
    teardownTimeout: 2000,
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.git/**"],
    watch: false,
  },
});
