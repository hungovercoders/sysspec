/** How the catalog's system graph opens and what a selection lights: the
 * parts of it that are decisions and not drawing. */
import { expect, test } from "vitest";
import { startsFolded, trace, type Arrow } from "../templates/init/docs-site/src/lib/graph.js";

const arrows: Arrow[] = [
  { id: "pub-placed", source: "orders", target: "chan-placed" },
  { id: "placed-payments", source: "chan-placed", target: "payments" },
  { id: "placed-notifications", source: "chan-placed", target: "notifications" },
  { id: "pub-settled", source: "payments", target: "chan-settled" },
  { id: "settled-orders", source: "chan-settled", target: "orders" },
  { id: "settled-ledger", source: "chan-settled", target: "ledger" },
  { id: "use-orders", source: "client-web", target: "orders" },
  { id: "use-ledger", source: "client-web", target: "ledger" },
];
const isChannel = (id: string) => id.startsWith("chan-");
const lit = (chosen: string) => {
  const t = trace(chosen, arrows, isChannel);
  return { nodes: [...t.nodes].sort(), arrows: [...t.arrows].sort() };
};

test("a service lights who listens to what it publishes, and who publishes what it listens to", () => {
  expect(lit("orders")).toEqual({
    nodes: ["chan-placed", "chan-settled", "client-web", "notifications", "orders", "payments"],
    arrows: ["placed-notifications", "placed-payments", "pub-placed", "pub-settled", "settled-orders", "use-orders"],
  });
});

test("another listener to the same channel is not lit", () => {
  expect(lit("notifications").nodes).toEqual(["chan-placed", "notifications", "orders"]);
});

test("a channel lights its two ends and stops there", () => {
  expect(lit("chan-placed")).toEqual({
    nodes: ["chan-placed", "notifications", "orders", "payments"],
    arrows: ["placed-notifications", "placed-payments", "pub-placed"],
  });
});

test("the graph opens folded past a dozen services, where there are domains to fold", () => {
  expect(startsFolded(12, 5)).toBe(false);
  expect(startsFolded(13, 5)).toBe(true);
  expect(startsFolded(24, 1)).toBe(false);
  expect(startsFolded(31, 1)).toBe(true);
});
