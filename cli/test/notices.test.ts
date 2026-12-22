/** The third-party notices generator (scripts/third-party-notices.mjs):
 * the committed CLI bundle must yield a notices file naming every package
 * tsup inlined, with each package's own license text; the Vite plugin the
 * Astro sites rely on must keep browser-bound modules and drop server-only
 * ones without carrying state over from an earlier build; and a package
 * with no license text must fail the build rather than ship a pointer.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
// @ts-expect-error - plain ESM script, no declaration file
import { appended, bundledPackagesPlugin, generateNotices, packageDirsFromIds } from "../../scripts/third-party-notices.mjs";

const cliDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("third-party notices", () => {
  test("every package inlined into dist/cli.mjs is listed with its license text", () => {
    const bundle = readFileSync(path.join(cliDir, "dist/cli.mjs"), "utf8");
    const inlined = new Set(
      [...bundle.matchAll(/^\/\/ node_modules\/((?:@[^/]+\/)?[^/]+)\//gm)].map((m) => m[1]),
    );
    expect(inlined.size).toBeGreaterThan(0);

    const { packages, text } = generateNotices({
      root: cliDir,
      bundles: ["dist/cli.mjs"],
      title: "test",
    });
    const names = new Set(packages.map((p: { name: string }) => p.name));
    for (const name of inlined) expect(names, `${name} missing from notices`).toContain(name);
    // Every rendered block carries license text: the package's own file or
    // the canonical text of its license (a supported path), never the
    // --allow-missing pointer.
    expect(text).not.toMatch(/ships no license file; it is distributed under/);
    for (const p of packages) {
      expect(p.license, `${p.name} has no license id`).not.toBe("UNKNOWN");
      const block = text.slice(text.indexOf(`\n${p.name}@${p.version}\nLicense:`) + 1);
      expect(block.startsWith(`${p.name}@`), `${p.name} has no block`).toBe(true);
      const body = block.slice(0, block.indexOf("\n" + "-".repeat(72)));
      expect(body, `${p.name} has no license text`).toMatch(/Permission|Redistribution|Apache License|Licensed under/);
    }
    // Deterministic (the file is committed under dist/ and gated by check:cli:dist).
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(text).toContain("smol-toml@");
    expect(text).toContain("BSD-3-Clause");
  });

  test("the committed dist/THIRD_PARTY_NOTICES.txt matches the bundle", () => {
    const file = path.join(cliDir, "dist/THIRD_PARTY_NOTICES.txt");
    expect(existsSync(file)).toBe(true);
    const { text } = generateNotices({
      root: cliDir,
      bundles: ["dist/cli.mjs"],
      title: "the sysspec CLI (dist/cli.mjs)",
    });
    expect(readFileSync(file, "utf8")).toBe(text);
  });

  test("module ids map to their package directory, scoped and nested included", () => {
    const dirs = packageDirsFromIds([
      "/p/node_modules/react/index.js",
      "/p/node_modules/@scalar/api-reference/dist/index.js?astro",
      "/p/node_modules/mermaid/node_modules/dompurify/dist/purify.es.mjs",
      "\0virtual:starlight/user-config",
      "/p/src/pages/index.astro",
    ]);
    expect([...dirs].sort()).toEqual([
      "/p/node_modules/@scalar/api-reference",
      "/p/node_modules/mermaid/node_modules/dompurify",
      "/p/node_modules/react",
    ]);
  });
});

describe("bundledPackagesPlugin + generateNotices on a fixture site", () => {
  const site = mkdtempSync(path.join(tmpdir(), "sysspec-notices-"));
  afterAll(() => rmSync(site, { recursive: true, force: true }));

  const pkg = (name: string, manifest: Record<string, unknown>, license?: string) => {
    const dir = path.join(site, "node_modules", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }));
    if (license) writeFileSync(path.join(dir, "LICENSE"), license);
    return dir;
  };
  const alpha = pkg("alpha", { license: "MIT", author: "Alice" }, "MIT License\n\nCopyright (c) Alice\n\nPermission is hereby granted, free of charge...");
  const beta = pkg("@scope/beta", { license: "Apache-2.0", author: { name: "Bob" } });
  const serverOnly = pkg("server-only", { license: "MIT" }, "MIT License\n\nCopyright (c) Server\n\nPermission is hereby granted, free of charge...");
  const odd = pkg("odd", { license: "WTFPL", author: "Oscar" });
  // No license file and no author: MIT needs a holder (verified upstream via
  // --holder), Apache-2.0 stands on the License text alone.
  const nobody = pkg("nobody", { license: "MIT" });
  const apacheNobody = pkg("@scope/apache-nobody", { license: "Apache-2.0" });
  const zero = pkg("zero", { license: "0BSD" });
  // No `license` in the manifest: inferred from a license file that wraps its phrases.
  const wrapped = pkg("wrapped", { author: "Wendy" }, "                                 Apache License\n                           Version 2.0, January 2004\n                        http://www.apache.org/licenses/\n");
  const wrappedIsc = pkg("wrapped-isc", { author: "Ian" }, "ISC License\n\nCopyright (c) Ian\n\nPermission to use, copy, modify, and/or\ndistribute this software for any purpose with or without fee is hereby granted.\n");
  const out = ".astro/bundled-packages.json";
  const outFile = path.join(site, out);

  // Two client-facing modules, a server-side stylesheet and a font (both
  // emitted as assets), and a server-only JS module that never ships.
  const clientIds = [
    path.join(alpha, "index.js") + "?astro",
    path.join(odd, "index.js"),
    path.join(nobody, "index.js"),
    path.join(apacheNobody, "index.js"),
    path.join(zero, "index.js"),
    path.join(wrapped, "index.js"),
    path.join(wrappedIsc, "index.js"),
    path.join(site, "src/pages/index.astro"),
    "\0virtual:whatever",
  ];
  const serverIds = [
    path.join(beta, "style.css"),
    path.join(beta, "fonts/beta.woff2"),
    path.join(serverOnly, "index.js"),
    path.join(alpha, "server.js"),
  ];

  const runBuild = () => {
    const plugin = bundledPackagesPlugin({ out });
    plugin.configResolved({ root: site, build: {} });
    const ctx = (env: string, ids: string[]) => ({ environment: { name: env }, getModuleIds: () => ids });
    plugin.generateBundle.call(ctx("prerender", serverIds));
    plugin.generateBundle.call(ctx("client", clientIds));
    return JSON.parse(readFileSync(outFile, "utf8")) as string[];
  };

  test("keeps browser JS, server stylesheets and fonts; drops server-only JS and virtual modules", () => {
    const ids = runBuild();
    expect(ids).toContain(path.join(alpha, "index.js"));
    expect(ids).toContain(path.join(odd, "index.js"));
    expect(ids).toContain(path.join(beta, "style.css"));
    expect(ids).toContain(path.join(beta, "fonts/beta.woff2"));
    expect(ids.some((id) => id.includes("server-only"))).toBe(false);
    expect(ids.some((id) => id.endsWith("server.js"))).toBe(false);
    expect(ids.some((id) => id.startsWith("\0") || id.includes("src/pages"))).toBe(false);
  });

  test("a build starts from an empty set, so a previous build's packages do not linger", () => {
    mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify([path.join(site, "node_modules/stale-pkg/index.js")]));
    const ids = runBuild();
    expect(ids.some((id) => id.includes("stale-pkg"))).toBe(false);
  });

  test("a package with no license text fails generation unless explicitly allowed", () => {
    runBuild();
    const base = { root: site, packageLists: [out], title: "fixture", holders: { nobody: "2020 Nobody Labs" } };
    expect(() => generateNotices(base)).toThrow(/odd@1\.0\.0 \(WTFPL\)/);

    const { packages, text } = generateNotices({ ...base, allowMissing: ["odd"] });
    expect(packages.map((p: { name: string }) => p.name).sort()).toEqual([
      "@scope/apache-nobody", "@scope/beta", "alpha", "nobody", "odd", "wrapped", "wrapped-isc", "zero",
    ]);
    // alpha's own license file, verbatim
    expect(text).toContain("Copyright (c) Alice");
    // Apache-2.0 without a shipped file: the canonical License text, attributed
    expect(text).toContain("Copyright (c) Bob");
    expect(text).toContain("Version 2.0, January 2004");
    expect(text).toContain("END OF TERMS AND CONDITIONS");
    // ...and nobody else's copyright: the appendix keeps its placeholders
    expect(text).toContain("Copyright [yyyy] [name of copyright owner]");
    expect(text).not.toMatch(/Copyright \d{4}/);
    // the allowed one carries the pointer, with no authorship claimed
    expect(text).toMatch(/odd@1\.0\.0\nLicense: WTFPL[\s\S]*ships no license file/);
    expect(text).not.toMatch(/by its authors|the \S+ authors/);
  });

  test("a copyright holder is never invented: MIT without one fails unless --holder names it, Apache and 0BSD stand alone", () => {
    runBuild();
    const base = { root: site, packageLists: [out], title: "fixture", allowMissing: ["odd"] };
    expect(() => generateNotices(base)).toThrow(/nobody@1\.0\.0 \(MIT, no copyright holder\)/);
    expect(() => generateNotices(base)).not.toThrow(/apache-nobody/);

    const { text } = generateNotices({ ...base, holders: { nobody: "2020 Nobody Labs" } });
    expect(text).toMatch(/nobody@1\.0\.0\nLicense: MIT\nCopyright holder: 2020 Nobody Labs/);
    expect(text).toContain("Copyright (c) 2020 Nobody Labs");
    // Apache-2.0 with nobody to name: the License verbatim, no Copyright line prepended
    const apache = text.slice(text.indexOf("\n@scope/apache-nobody@1.0.0\nLicense:") + 1);
    const block = apache.slice(0, apache.indexOf("\n" + "-".repeat(72), 10));
    expect(block).toContain("Version 2.0, January 2004");
    expect(block).not.toMatch(/Copyright \(c\)/);
    // 0BSD attaches no condition, so a holderless package gets the text without a Copyright line
    const zeroBlock = text.slice(text.indexOf("\nzero@1.0.0\nLicense:") + 1);
    const zeroBody = zeroBlock.slice(0, zeroBlock.indexOf("\n" + "-".repeat(72), 10));
    expect(zeroBody).toContain("BSD Zero Clause License");
    expect(zeroBody).toContain("Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted.");
    expect(zeroBody).not.toMatch(/Copyright/);
    expect(text).not.toMatch(/the \S+ authors/);

    // --allow-missing still lets it through as a pointer
    const allowed = generateNotices({ ...base, allowMissing: ["odd", "nobody"] });
    expect(allowed.text).toMatch(/nobody@1\.0\.0\nLicense: MIT[\s\S]*ships no license file; it is distributed under MIT\./);
  });

  test("--append carries the notices of a bundle the artifact has a copy of", () => {
    const file = path.join(site, "copy.NOTICES.txt");
    writeFileSync(file, "THIRD-PARTY NOTICES for a copied bundle\n\ngamma@2.0.0\nLicense: ISC\n");
    const text = appended(file);
    expect(text).toContain("also carries a copy of a bundle with notices of its own");
    expect(text.endsWith("gamma@2.0.0\nLicense: ISC\n")).toBe(true);
    expect(() => appended(path.join(site, "absent.txt"))).toThrow(/--append .*absent\.txt: not found/);
  });

  test("the catalog template appends the notices of its in-page spec tools", () => {
    const build = JSON.parse(readFileSync(path.join(cliDir, "templates/init/docs-site/package.json"), "utf8")).scripts.build;
    expect(build).toContain("--append src/lib/spec-tools.NOTICES.txt");
    expect(existsSync(path.join(cliDir, "templates/init/docs-site/src/lib/spec-tools.NOTICES.txt"))).toBe(true);
  });

  test("the license id is inferred from a license file whose phrases wrap across lines", () => {
    runBuild();
    const { packages } = generateNotices({ root: site, packageLists: [out], title: "fixture", allowMissing: ["odd", "nobody"] });
    const byName = Object.fromEntries(packages.map((p: { name: string; license: string }) => [p.name, p.license]));
    expect(byName.wrapped).toBe("Apache-2.0");
    expect(byName["wrapped-isc"]).toBe("ISC");
  });
});
