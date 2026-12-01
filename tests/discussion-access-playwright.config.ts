import { defineConfig } from "@playwright/test";

const local = process.env.MINGTING_TEST_DISCUSSION_WEB;
if (!local) throw new Error("缺少隔离明庭 Web 测试地址");

export default defineConfig({
  testDir: ".",
  testMatch: "discussion-access-ui.spec.ts",
  workers: 1,
  outputDir: process.env.MINGTING_TEST_DISCUSSION_EVIDENCE,
  use: {
    baseURL: local,
    viewport: { width: 1360, height: 900 },
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    },
  },
});
