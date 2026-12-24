#!/usr/bin/env node
// `sysspec mcp` serves the MCP tools from the CLI, so a suite pins one
// package and the tools an agent is served are the ones `sysspec tool`
// runs. The server is sysspec-mcp's own stdio entry, copied here at
// build time with its notices; check:cli:dist fails when the copy and
// mcp/dist differ.
import { copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.join(here, "..", "..", "mcp", "dist");
const to = path.join(here, "..", "dist");
copyFileSync(path.join(from, "stdio.mjs"), path.join(to, "mcp.mjs"));
copyFileSync(path.join(from, "THIRD_PARTY_NOTICES.txt"), path.join(to, "MCP_THIRD_PARTY_NOTICES.txt"));
