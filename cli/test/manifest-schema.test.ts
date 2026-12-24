/** A manifest's keys are closed: a key that is not one of its own is an
 * error, at any depth, unless it starts with x-. The schemas that say so
 * are the ones published for editors, and every manifest in this
 * repository meets them. */

import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parse } from "yaml";
import { runLint } from "../src/manifest-lint.js";
import { ManifestKind, schemaFile, unknownKeys } from "../src/manifest-schema.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const KINDS: ManifestKind[] = ["service", "client", "external", "system", "teams", "domains", "concepts"];

/** Every manifest under a specs directory, with the kind it is. */
function manifests(specsDir: string): [string, ManifestKind][] {
  const out: [string, ManifestKind][] = [];
  for (const [file, kind] of [["system.yaml", "system"], ["teams.yaml", "teams"], ["domains.yaml", "domains"]] as const) {
    out.push([path.join(specsDir, file), kind]);
  }
  for (const entry of readdirSync(specsDir)) {
    const dir = path.join(specsDir, entry);
    if (!statSync(dir).isDirectory()) continue;
    if (entry === "concepts") {
      for (const f of readdirSync(dir)) out.push([path.join(dir, f), "concepts"]);
      continue;
    }
    out.push(
      [path.join(dir, "service.yaml"), "service"],
      [path.join(dir, "client.yaml"), "client"],
      [path.join(dir, "external.yaml"), "external"],
    );
  }
  return out.filter(([file]) => {
    try {
      return statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

describe("the schemas", () => {
  // ajv is CommonJS: the class is the default export, or under it.
  const AjvClass: any = (Ajv as any).default ?? Ajv;
  const ajv = new AjvClass({ allErrors: true, strict: false });
  const validators = Object.fromEntries(
    KINDS.map((kind) => [kind, ajv.compile(JSON.parse(readFileSync(schemaFile(kind), "utf-8")))]),
  );

  test.each([
    ["the demo", path.join(repo, "specs")],
    ["the tree fixture", path.join(here, "fixtures", "tree-specs")],
    ["the other-conventions fixture", path.join(here, "fixtures", "other-conventions", "specs")],
  ])("%s meets them", (_name, specsDir) => {
    const found = manifests(specsDir);
    expect(found.length).toBeGreaterThan(0);
    for (const [file, kind] of found) {
      const ok = validators[kind](parse(readFileSync(file, "utf-8")));
      expect(ok ? [] : validators[kind].errors!.map((e: any) => `${file}${e.instancePath}: ${e.message}`)).toEqual([]);
    }
  });

  test("the scaffold meets them once its placeholders are filled", () => {
    const specs = path.join(repo, "cli", "templates", "init", "specs");
    for (const [file, kind] of manifests(specs)) {
      const text = readFileSync(file, "utf-8").replace(/__[A-Z_]+__/g, "example");
      const ok = validators[kind](parse(text));
      expect(ok ? [] : validators[kind].errors!.map((e: any) => `${file}${e.instancePath}: ${e.message}`)).toEqual([]);
    }
  });

  test("an external system, and a service that calls one, meet them", () => {
    const external = {
      apiVersion: "sysspec/v1",
      kind: "External",
      name: "card-provider",
      title: "Card provider",
      owner: "team-payments",
      summary: "Takes card payments.",
      contact: "https://card-provider.example/support",
      channels: [{ address: "card-provider.charge_settled.v1", summary: "A charge settled." }],
      operations: [{ id: "create_charge", summary: "Charge a card." }],
      contracts: [{ path: "contracts/card-provider.openapi.yaml", source: "https://card-provider.example/openapi.yaml" }],
      "x-tier": 1,
    };
    expect(validators.external(external) ? [] : validators.external.errors).toEqual([]);
    // It is declared, not specified: a version is not one of its keys.
    expect(validators.external({ ...external, version: "1.0.0" })).toBe(false);
    const service = parse(readFileSync(path.join(repo, "specs", "payments", "service.yaml"), "utf-8"));
    const calling = { ...service, calls: [{ external: "card-provider", operation: "create_charge" }, { service: "orders", operation: "get_order_v5" }] };
    expect(validators.service(calling) ? [] : validators.service.errors).toEqual([]);
  });

  test("every mapping in every schema is closed, and lets x- through", () => {
    const open: string[] = [];
    const visit = (node: any, where: string) => {
      if (!node || typeof node !== "object") return;
      if (node.properties) {
        if (node.additionalProperties !== false || !node.patternProperties?.["^x-"]) open.push(where);
        for (const [k, v] of Object.entries(node.properties)) visit(v, `${where}.${k}`);
      }
      visit(node.items, `${where}[]`);
      for (const s of node.oneOf ?? []) visit(s, where);
    };
    for (const kind of KINDS) visit(JSON.parse(readFileSync(schemaFile(kind), "utf-8")), kind);
    expect(open).toEqual([]);
  });
});

describe("unknown keys", () => {
  test("a misspelt key is named with where it is and the key it is near", () => {
    const doc = {
      kind: "Teams",
      teams: [{ name: "a", title: "A", contcats: [], contacts: [{ kind: "email", adress: "a@example.com" }] }],
    };
    expect(unknownKeys(doc, "teams", "specs/teams.yaml")).toEqual([
      "specs/teams.yaml: unknown key 'contcats' in teams[0] - did you mean 'contacts'? (a key of your own starts with x-)",
      "specs/teams.yaml: unknown key 'adress' in teams[0].contacts[0] - did you mean 'address'? (a key of your own starts with x-)",
    ]);
  });

  test("a key near nothing is answered with the keys there are", () => {
    const [problem] = unknownKeys({ name: "x", colour: "red" }, "system", "specs/system.yaml");
    expect(problem).toContain("unknown key 'colour' - the keys there are apiVersion, kind, name, title, domain, org, mcp, owner, summary");
  });

  test("x- keys are the suite's own, at any depth", () => {
    const doc = {
      name: "orders",
      "x-cost-centre": 42,
      artifacts: [{ kind: "openapi", path: "contracts/openapi.v1.yaml", "x-reviewed-by": { anything: true } }],
    };
    expect(unknownKeys(doc, "service", "specs/orders/service.yaml")).toEqual([]);
  });

  test("a term's represented_by is held as one place or as a list", () => {
    const one = { service: "orders", path: "p", pointr: "/x" };
    const doc = (rep: unknown) => ({ concepts: [{ name: "order", terms: [{ name: "t", definition: "d", represented_by: rep }] }] });
    expect(unknownKeys(doc(one), "concepts", "f")[0]).toContain("'pointr' in concepts[0].terms[0].represented_by - did you mean 'pointer'?");
    expect(unknownKeys(doc([one]), "concepts", "f")[0]).toContain("'pointr' in concepts[0].terms[0].represented_by[0]");
  });
});

describe("lint manifest", () => {
  let dir: string;
  let errors: string[];
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "sysspec-keys-"));
    cpSync(path.join(repo, "specs"), path.join(dir, "specs"), { recursive: true });
    errors = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation((m) => errors.push(String(m)));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  const add = (rel: string, from: string, to: string) => {
    const file = path.join(dir, "specs", rel);
    const text = readFileSync(file, "utf-8");
    expect(text).toContain(from);
    writeFileSync(file, text.replace(from, to));
  };

  test("the demo as it stands is clean", () => {
    expect(runLint(null, path.join(dir, "specs"))).toBe(0);
  });

  test("a typo in each kind of manifest is an error", () => {
    add("orders/service.yaml", "produces:", "prodcues:");
    add("storefront/client.yaml", "\ncalls:", "\ncals:");
    add("system.yaml", "\ntitle:", "\ntitel:");
    add("teams.yaml", "contacts:", "contcats:");
    add("domains.yaml", "\n    owner:", "\n    ownr:");
    add("concepts/commerce.yaml", "definition:", "definiton:");
    expect(runLint(null, path.join(dir, "specs"))).toBe(1);
    const out = errors.join("\n");
    for (const [file, key, near] of [
      ["orders/service.yaml", "prodcues", "produces"],
      ["storefront/client.yaml", "cals", "calls"],
      ["system.yaml", "titel", "title"],
      ["teams.yaml", "contcats", "contacts"],
      ["domains.yaml", "ownr", "owner"],
      ["concepts/commerce.yaml", "definiton", "definition"],
    ]) {
      expect(out).toMatch(new RegExp(`${file.replace(/[./]/g, "\\$&")}: unknown key '${key}'.* did you mean '${near}'`));
    }
  });

  test("a scoped run holds its own service's manifest, not the suite's files", () => {
    add("payments/service.yaml", "summary:", "x-note: fine\nsumary: nope\nsummary:");
    add("system.yaml", "\ntitle:", "\ntitel: nope\ntitle:");
    expect(runLint("payments", path.join(dir, "specs"))).toBe(1);
    expect(errors.join("\n")).toContain("payments/service.yaml: unknown key 'sumary'");
    expect(errors.join("\n")).not.toContain("titel");
    errors.length = 0;
    expect(runLint("orders", path.join(dir, "specs"))).toBe(0);
  });
});
