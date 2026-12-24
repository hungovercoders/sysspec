// The catalog's sidebar is in every page, so what it lists decides how
// the site grows: every service's pages in every page is the square of
// the suite. Past COMPACT services it lists domains, and a service's
// pages only where that service is being read.
import { describe, expect, it } from "vitest";
import { COMPACT, compact, domainAnchor, domainLink, sidebarFor } from "../templates/init/docs-site/src/lib/sidebar.mjs";

type Item = { label: string; link?: string; items?: Item[]; collapsed?: boolean; badge?: { text: string } };

const service = (name: string, domain: string, extra: Record<string, unknown> = {}) => ({
  name,
  title: name[0].toUpperCase() + name.slice(1),
  domain,
  domain_name: domain ? domain.toLowerCase() : undefined,
  status: "active",
  artifacts: [
    { kind: "openapi", stem: "openapi.v1" },
    { kind: "asyncapi", stem: "asyncapi.v1" },
    { kind: "feature", stem: "greet" },
  ],
  changelog: [{ version: "1.0.0" }],
  channels: [{ address: `${name}.greeted.v1` }],
  ...extra,
});

/** `count` services spread over `domains` domains, in turn. */
const suite = (count: number, domains: string[]) => ({
  services: Array.from({ length: count }, (_, i) => service(`svc${String(i).padStart(3, "0")}`, domains[i % domains.length])),
  domains: domains.map((d) => ({ name: d.toLowerCase(), title: d })),
  teams: [{ name: "team-a" }],
  clients: [],
});

const links = (items: Item[]): string[] => items.flatMap((i) => [...(i.link ? [i.link] : []), ...links(i.items ?? [])]);
const group = (items: Item[], label: string) => items.find((i) => i.label === label && i.items);

describe("a small suite", () => {
  const specs = suite(6, ["Sales", "Supply"]);
  const sidebar: Item[] = sidebarFor(specs);

  it("lists every service with its pages, by domain", () => {
    expect(compact(specs)).toBe(false);
    const sales = group(sidebar, "Sales")!;
    expect(sales.items!.map((i) => i.label)).toEqual(["Svc000", "Svc002", "Svc004"]);
    expect(sales.items![0].items!.map((i) => i.label)).toEqual([
      "Overview",
      "API Contract (OpenAPI)",
      "Events (AsyncAPI)",
      "Acceptance criteria",
      "Changelog",
    ]);
  });

  it("links the external systems once the suite declares one, and not before", () => {
    expect(sidebar.some((i) => i.label === "External systems")).toBe(false);
    const withOne: Item[] = sidebarFor({ ...specs, externals: [{ name: "card-provider" }] });
    expect(withOne.find((i) => i.label === "External systems")?.link).toBe("/externals/");
  });

  it("is the same on every page: a service's page asks for no sidebar of its own", () => {
    expect(sidebarFor(specs, "svc000")).toEqual(sidebar);
  });

  it("stays whole up to the threshold", () => {
    const most = suite(COMPACT, ["Sales", "Supply"]);
    expect(compact(most)).toBe(false);
    expect(links(sidebarFor(most)).filter((l) => /^\/services\/svc\d+\/$/.test(l))).toHaveLength(COMPACT);
  });
});

describe("a suite of many services", () => {
  const domains = ["Sales", "Supply", "Risk", "Finance"];
  const specs = suite(120, domains);

  it("lists the domains, each with how many services it has, and no service", () => {
    const sidebar: Item[] = sidebarFor(specs);
    const services = group(sidebar, "Services")!;
    expect(services.items!.map((i) => [i.label, i.link, i.badge?.text])).toEqual([
      ["All services", "/services/", undefined],
      ["Finance", "/domains/finance/", "30"],
      ["Risk", "/domains/risk/", "30"],
      ["Sales", "/domains/sales/", "30"],
      ["Supply", "/domains/supply/", "30"],
    ]);
    expect(links(sidebar).some((l) => l.startsWith("/services/svc"))).toBe(false);
  });

  it("keeps the links every page has", () => {
    const top = (sidebarFor(specs) as Item[]).filter((i) => i.link).map((i) => i.link);
    expect(top).toEqual(["/", "/ask/", "/implementing/", "/consuming/", "/channels/", "/fields/", "/domains/", "/teams/", "/whats-new/"]);
  });

  it("opens a service's domain on that service's pages: its pages, and its neighbours as links", () => {
    const sidebar: Item[] = sidebarFor(specs, "svc004");
    const sales = group(group(sidebar, "Services")!.items!, "Sales")!;
    expect(sales.collapsed).toBe(false);
    expect(sales.items![0]).toEqual({ label: "All of Sales", link: "/domains/sales/" });
    const here = sales.items!.find((i) => i.label === "Svc004")!;
    expect(here.collapsed).toBe(false);
    expect(here.items!.map((i) => i.link)).toEqual([
      "/services/svc004/",
      "/services/svc004/openapi.v1/",
      "/services/svc004/asyncapi.v1/",
      "/services/svc004/features/",
      "/services/svc004/changelog/",
    ]);
    // 29 neighbours as links, and no page of theirs.
    const neighbours = sales.items!.filter((i) => i.link?.startsWith("/services/"));
    expect(neighbours).toHaveLength(29);
    expect(neighbours.every((i) => !i.items)).toBe(true);
    // The other domains stay links.
    expect(group(sidebar, "Services")!.items!.filter((i) => i.badge).map((i) => i.label)).toEqual(["Finance", "Risk", "Supply"]);
  });

  it("does not grow with the suite: a service's page links to its domain, never to every service", () => {
    const at = (count: number) => links(sidebarFor(suite(count, domains), "svc004")).length;
    // Four domains of up to 30 list their neighbours; past that only the service read.
    expect(at(120)).toBeLessThan(60);
    expect(at(1200)).toBeLessThan(at(120));
  });

  it("lists only the service being read in a domain too large to list", () => {
    const sidebar: Item[] = sidebarFor(suite(400, ["Sales", "Supply"]), "svc004");
    const sales = group(group(sidebar, "Services")!.items!, "Sales")!;
    expect(sales.items!.map((i) => i.label)).toEqual(["All of Sales", "Svc004"]);
  });

  it("carries a draft or deprecated service's badge", () => {
    const withDraft = suite(40, ["Sales", "Supply"]);
    withDraft.services[0] = service("svc000", "Sales", { status: "draft" });
    withDraft.services[2] = service("svc002", "Sales", { status: "deprecated" });
    const sidebar: Item[] = sidebarFor(withDraft, "svc000");
    const sales = group(group(sidebar, "Services")!.items!, "Sales")!;
    expect(sales.items!.find((i) => i.label === "Svc000")!.badge!.text).toBe("draft");
    expect(sales.items!.find((i) => i.label === "Svc002")!.badge!.text).toBe("deprecated");
  });
});

describe("a suite that declares no domains", () => {
  it("sends a domain's link to its heading in the services index", () => {
    const specs = suite(40, ["Sales", ""]);
    specs.services.forEach((s) => delete (s as { domain_name?: string }).domain_name);
    const items = group(sidebarFor(specs), "Services")!.items!;
    expect(items.map((i) => [i.label, i.link])).toEqual([
      ["All services", "/services/"],
      ["No domain", "/services/#no-domain"],
      ["Sales", "/services/#sales"],
    ]);
    expect(domainLink("Order to cash", null)).toBe(`/services/#${domainAnchor("Order to cash")}`);
    expect(domainAnchor("Order to cash")).toBe("order-to-cash");
  });
});
