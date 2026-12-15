/** Service level objectives: `slos/<name>.yaml`, one OpenSLO v1 SLO each
 * (https://github.com/OpenSLO/OpenSLO). How available and how quick a
 * service must be is system intent, so it is a gated artifact like the
 * contracts. An SLO is about the service, or - with
 * `metadata.labels.operation` - about one of its operations.
 *
 * What a metric source means is the implementation's: the file names the
 * indicator in whatever its platform measures; the objective is the spec. */

type Dict = Record<string, any>;

export const SLOS_SUBDIR = "slos";
const NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const DURATION_RE = /^[1-9][0-9]*[mhdwMQY]$/;
const METHODS = new Set(["Occurrences", "Timeslices", "RatioTimeslices"]);
const OPS = new Set(["lte", "gte", "lt", "gt"]);

const isObject = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);

/** The operations an SLO names, from its `operation` label (OpenSLO
 * labels hold a string or a list of strings). */
export function sloOperations(doc: Dict): string[] {
  const label = doc?.metadata?.labels?.operation;
  if (label === undefined || label === null) return [];
  return (Array.isArray(label) ? label : [label]).map(String);
}

/** Why a file is not an SLO sysspec can hold, or nothing. */
export function sloProblems(rel: string, doc: unknown, service: string, operationIds: Set<string>): string[] {
  const problems: string[] = [];
  const say = (text: string) => problems.push(`${rel} ${text}`);
  if (!isObject(doc)) return [`${rel} is not an OpenSLO document`];
  if (doc.apiVersion !== "openslo/v1") say(`apiVersion must be openslo/v1, got ${JSON.stringify(doc.apiVersion ?? null)}`);
  if (doc.kind !== "SLO") say(`kind must be SLO, got ${JSON.stringify(doc.kind ?? null)}`);

  const name = doc.metadata?.name;
  if (typeof name !== "string" || !NAME_RE.test(name)) {
    say(`metadata.name must be a lowercase name of letters, digits and hyphens, got ${JSON.stringify(name ?? null)}`);
  } else if (rel.split("\\").join("/") !== `${SLOS_SUBDIR}/${name}.yaml`) {
    say(`is named after its metadata.name: expected ${SLOS_SUBDIR}/${name}.yaml`);
  }

  const spec = isObject(doc.spec) ? doc.spec : {};
  if (spec.service !== service) {
    say(`spec.service must be ${JSON.stringify(service)}, the service it is declared in, got ${JSON.stringify(spec.service ?? null)}`);
  }
  for (const op of sloOperations(doc)) {
    if (!operationIds.has(op)) {
      say(`names operation ${JSON.stringify(op)}, which no contract of ${service} declares`);
    }
  }

  const hasIndicator = isObject(spec.indicator);
  const hasRef = typeof spec.indicatorRef === "string" && spec.indicatorRef !== "";
  let threshold = false;
  if (hasIndicator === hasRef) {
    say("needs exactly one of spec.indicator and spec.indicatorRef");
  } else if (hasIndicator) {
    const ind = spec.indicator;
    if (typeof ind.metadata?.name !== "string") say("spec.indicator.metadata.name is required");
    const ratio = isObject(ind.spec?.ratioMetric);
    threshold = isObject(ind.spec?.thresholdMetric);
    if (ratio === threshold) say("spec.indicator.spec needs exactly one of ratioMetric and thresholdMetric");
  }

  const windows = spec.timeWindow;
  if (!Array.isArray(windows) || windows.length !== 1 || !isObject(windows[0])) {
    say("spec.timeWindow must hold exactly one window");
  } else {
    const w = windows[0];
    if (typeof w.duration !== "string" || !DURATION_RE.test(w.duration)) {
      say(`spec.timeWindow duration must be a number and a unit (m, h, d, w, M, Q, Y), got ${JSON.stringify(w.duration ?? null)}`);
    }
    if (typeof w.isRolling !== "boolean") say("spec.timeWindow isRolling must be true or false");
    else if (!w.isRolling && !isObject(w.calendar)) say("spec.timeWindow that is not rolling needs a calendar");
  }

  if (!METHODS.has(spec.budgetingMethod)) {
    say(`spec.budgetingMethod must be one of ${[...METHODS].join(", ")}, got ${JSON.stringify(spec.budgetingMethod ?? null)}`);
  }

  const objectives = spec.objectives;
  if (!Array.isArray(objectives) || objectives.length === 0) {
    say("spec.objectives must hold at least one objective");
  } else {
    objectives.forEach((o, i) => {
      const at = `spec.objectives[${i}]`;
      if (!isObject(o)) return say(`${at} must be an objective`);
      const hasTarget = o.target !== undefined;
      const hasPercent = o.targetPercent !== undefined;
      if (hasTarget === hasPercent) {
        say(`${at} needs exactly one of target and targetPercent`);
      } else if (hasTarget && !(typeof o.target === "number" && o.target >= 0 && o.target < 1)) {
        say(`${at} target must be a number from 0 up to, not including, 1, got ${JSON.stringify(o.target)}`);
      } else if (hasPercent && !(typeof o.targetPercent === "number" && o.targetPercent >= 0 && o.targetPercent < 100)) {
        say(`${at} targetPercent must be a number from 0 up to, not including, 100, got ${JSON.stringify(o.targetPercent)}`);
      }
      if (threshold) {
        if (!OPS.has(o.op)) say(`${at} of a thresholdMetric needs op (${[...OPS].join(", ")}), got ${JSON.stringify(o.op ?? null)}`);
        if (typeof o.value !== "number") say(`${at} of a thresholdMetric needs a numeric value`);
      }
    });
  }
  return problems;
}

export interface SloSummary {
  name: string;
  title: string;
  description: string;
  operations: string[];
  indicator: "ratio" | "threshold" | "reference";
  window: string;
  budgeting_method: string;
  objectives: { title: string; target: number | null; op: string | null; value: number | null }[];
}

/** An SLO as the catalog shows it. */
export function sloSummary(doc: Dict): SloSummary {
  const spec = doc?.spec ?? {};
  const ind = spec.indicator?.spec ?? {};
  const w = Array.isArray(spec.timeWindow) ? spec.timeWindow[0] ?? {} : {};
  return {
    name: String(doc?.metadata?.name ?? ""),
    title: String(doc?.metadata?.displayName ?? doc?.metadata?.name ?? ""),
    description: String(spec.description ?? "").trim(),
    operations: sloOperations(doc),
    indicator: ind.ratioMetric ? "ratio" : ind.thresholdMetric ? "threshold" : "reference",
    window: w.duration ? `${w.duration} ${w.isRolling ? "rolling" : "calendar"}` : "",
    budgeting_method: String(spec.budgetingMethod ?? ""),
    objectives: (Array.isArray(spec.objectives) ? spec.objectives : []).map((o: Dict) => ({
      title: String(o?.displayName ?? ""),
      target:
        typeof o?.target === "number"
          ? o.target
          : typeof o?.targetPercent === "number"
            ? Number((o.targetPercent / 100).toPrecision(12))
            : null,
      op: typeof o?.op === "string" ? o.op : null,
      value: typeof o?.value === "number" ? o.value : null,
    })),
  };
}
