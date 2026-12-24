/** A feature's name is unique within its service, not across the suite:
 * the team that owns a service names its features, and two teams may
 * both have a "Cancellation". */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { dupeFeatureNames } from "../src/lint.js";

let dir: string;
const put = (rel: string, name: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), `@smoke\nFeature: ${name}\n\n  Scenario: One\n    When it happens\n    Then it is so\n`);
};
const features = (...services: string[]) => services.map((s) => path.join(dir, s, "features"));

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "sysspec-names-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("two services may use the same feature name", () => {
  put("orders/features/cancel.feature", "Cancellation");
  put("payments/features/cancel.feature", "Cancellation");
  expect(dupeFeatureNames(features("orders", "payments"))).toEqual([]);
});

test("one service may not use a feature name twice, wherever the files sit", () => {
  put("orders/features/cancel.feature", "Cancellation");
  put("orders/features/refunds/cancel-again.feature", "Cancellation");
  put("orders/features/place.feature", "Placing an order");
  const problems = dupeFeatureNames(features("orders"));
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("refunds/cancel-again.feature");
  expect(problems[0]).toContain("feature name 'Cancellation' is already used in");
  expect(problems[0]).toContain("cancel.feature");
});
