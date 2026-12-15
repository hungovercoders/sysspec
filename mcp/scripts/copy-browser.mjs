#!/usr/bin/env node
// The catalog template runs the tools in the page. It ships with the CLI,
// which does not have this package, so the browser build is copied into
// the template; check:mcp:dist fails when the two differ.
import { copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.join(here, "..", "dist", "browser.mjs");
const to = path.join(here, "..", "..", "cli", "templates", "init", "docs-site", "src", "lib", "spec-tools.mjs");
copyFileSync(from, to);
