/** The lints run their tools several at once and report every failure:
 * the pieces that make that so, without the tools themselves. */

import { afterEach, expect, test } from "vitest";
import { splitLintOutput } from "../src/lint.js";
import { inParallel, jobs, runKept } from "../src/util.js";

afterEach(() => {
  delete process.env.SYSSPEC_JOBS;
});

test("work runs a limited number at a time, and the results keep the items' order", async () => {
  let running = 0;
  let most = 0;
  const results = await inParallel([30, 5, 20, 1, 10], 2, async (ms, index) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, ms));
    running -= 1;
    return `${index}:${ms}`;
  });
  expect(results).toEqual(["0:30", "1:5", "2:20", "3:1", "4:10"]);
  expect(most).toBe(2);
  expect(await inParallel([], 4, async () => 1)).toEqual([]);
});

test("the number of jobs is the machine's, at most eight, or $SYSSPEC_JOBS", () => {
  expect(jobs()).toBeGreaterThanOrEqual(1);
  expect(jobs()).toBeLessThanOrEqual(8);
  process.env.SYSSPEC_JOBS = "3";
  expect(jobs()).toBe(3);
  process.env.SYSSPEC_JOBS = "none";
  expect(jobs()).toBeGreaterThanOrEqual(1);
});

test("a command's output is kept with its status; a tool that is not installed is a setup message", async () => {
  expect(await runKept([process.execPath, "-e", "console.log('out'); console.error('err'); process.exit(3)"])).toEqual({
    status: 3,
    output: expect.stringMatching(/out[\s\S]*err|err[\s\S]*out/),
  });
  await expect(runKept(["no-such-tool-here"])).rejects.toThrow(/'no-such-tool-here' is not installed or not on PATH/);
});

test("one process's output is split by file: each file's status and what was said of it", () => {
  const files = ["a.yaml", "b.yaml", "c.yaml"];
  const output = ["a table", "a is valid", "\x010\x01a.yaml", "b table", "b is invalid", "\x011\x01b.yaml", "half of c"].join("\n");
  const found = splitLintOutput(output, files);
  expect(found.get("a.yaml")).toEqual({ status: 0, output: "a table\na is valid" });
  expect(found.get("b.yaml")).toEqual({ status: 1, output: "b table\nb is invalid" });
  // The process died on c: it has no verdict here, and is asked about on its own.
  expect(found.has("c.yaml")).toBe(false);
  // A marker for a file that was not asked about is not a verdict.
  expect(splitLintOutput("\x010\x01z.yaml", files).size).toBe(0);
});
