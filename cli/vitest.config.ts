import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
    // A vi.stubEnv in one test must never leak CI (or anything else)
    // into the next.
    unstubEnvs: true,
    // In GitHub Actions a gate marks its findings on the pull request
    // and adds to the job summary. The findings here are fixtures': a
    // test that is about those marks turns them on itself.
    env: { GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "" },
  },
});
