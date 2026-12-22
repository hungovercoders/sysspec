#!/usr/bin/env node
// The catalog template runs the tools in the page. It ships with the CLI,
// which does not have this package, so the browser build is copied into
// the template; check:mcp:dist fails when the two differ.
import { copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.join(here, "..", "dist", "browser.mjs");
const to = path.join(here, "..", "..", "cli", "templates", "init", "docs-site", "src", "lib", "spec-tools.mjs");
copyFileSync(from, to);

// The copy inlines third-party packages the catalog does not install, so
// the notices for them are written here, beside it; the catalog's build
// appends them to its own.
const { generateNotices } = await import("../../scripts/third-party-notices.mjs");
const { text } = generateNotices({
  root: path.join(here, ".."),
  bundles: ["dist/browser.mjs"],
  title: "the spec tools a catalog runs in the page (src/lib/spec-tools.mjs)",
});
writeFileSync(path.join(path.dirname(to), "spec-tools.NOTICES.txt"), text);
