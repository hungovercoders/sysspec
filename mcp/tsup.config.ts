import { defineConfig } from "tsup";

// One config, two artifacts: dist/stdio.mjs (the bin, also committed so the
// Claude plugin can run it straight from a checkout with nothing but node)
// and dist/index.mjs (the library export). Everything is inlined —
// dependency-free single files — and left unminified so committed diffs
// stay reviewable.
export default defineConfig([{
  entry: { stdio: "src/stdio.ts", index: "src/index.ts" },
  format: ["esm"],
  banner: {
    // Some inlined CJS dependencies call require() at runtime; give the
    // ESM bundle a real one.
    js: "import { createRequire as __createRequire } from 'node:module'; const require = /* @__PURE__ */ __createRequire(import.meta.url);",
  },
  outExtension: () => ({ js: ".mjs" }),
  platform: "node",
  target: "node20",
  noExternal: [/.*/],
  minify: false,
  sourcemap: false,
  clean: true,
  dts: false,
  splitting: false,
},
// dist/browser.mjs: the tools as one call(name, args) over a bundled spec
// tree, with nothing from Node, for a page to run. The catalog template
// carries a copy (scripts/copy-browser.mjs), since a scaffolded catalog
// has the CLI's templates and not this package.
{
  entry: { browser: "src/browser.ts" },
  format: ["esm"],
  outExtension: () => ({ js: ".mjs" }),
  platform: "browser",
  target: "es2022",
  noExternal: [/.*/],
  minify: false,
  sourcemap: false,
  clean: false,
  dts: false,
  splitting: false,
}]);
