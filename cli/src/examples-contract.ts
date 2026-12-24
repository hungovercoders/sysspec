/** The HTTP mock examples, held to the OpenAPI contract they are for.
 *
 * A consumer builds against the examples. The mock checks ask a mock for
 * each one and expect the example back, which holds the mock to the
 * example and says nothing of the example: a response the contract does
 * not document, or a body its schema refuses, is served as faithfully as
 * a good one. Microcks' own contract test caught that, on Docker. This
 * is the same question asked of the files, so it is asked wherever the
 * examples are checked.
 *
 * Lenient where the contract is: formats are not enforced, unknown
 * keywords are tolerated, and a response or request with no schema is
 * not judged. */

type Dict = Record<string, any>;

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

/** `#/a/b` in the contract, or undefined. */
function at(doc: Dict, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  let node: any = doc;
  for (const part of ref.slice(2).split("/")) {
    if (node === null || typeof node !== "object") return undefined;
    node = node[part.replaceAll("~1", "/").replaceAll("~0", "~")];
  }
  return node;
}

/** An object that may be a `$ref` to another in the contract (a
 * response, a request body): the thing itself. */
function resolved(doc: Dict, node: unknown): Dict | null {
  let current = node;
  for (let hops = 0; hops < 8; hops++) {
    if (current === null || typeof current !== "object") return null;
    const ref = (current as Dict).$ref;
    if (typeof ref !== "string") return current as Dict;
    current = at(doc, ref);
  }
  return null;
}

const bare = (mediaType: string) => mediaType.split(";")[0].trim().toLowerCase();
const isJson = (mediaType: string) => /(^|[/+])json$/.test(bare(mediaType));

/** The media type object for `mediaType` among a response's or request
 * body's content: the one named, then its wildcards. */
function contentFor(content: Dict, mediaType: string): Dict | null {
  const want = bare(mediaType);
  for (const [key, value] of Object.entries(content)) if (bare(key) === want) return value as Dict;
  const family = `${want.split("/")[0]}/*`;
  return (content[family] ?? content["*/*"] ?? null) as Dict | null;
}

/** The response the contract documents for a status: the status, its
 * class (2XX), then `default`. */
function responseFor(doc: Dict, responses: Dict, status: number): Dict | null {
  const key = [String(status), `${String(status)[0]}XX`, `${String(status)[0]}xx`, "default"].find((k) => k in responses);
  return key ? resolved(doc, responses[key]) : null;
}

let ajvFor: ((draft7: boolean) => Promise<any>) | null = null;
async function ajvClass(draft7: boolean): Promise<any> {
  ajvFor ??= async (old) => {
    // ajv ships CJS; unwrap whichever default shape the loader hands back.
    const mod: any = old ? await import("ajv") : await import("ajv/dist/2020.js");
    return mod.Ajv ?? mod.default?.default ?? mod.default;
  };
  return ajvFor(draft7);
}

/** What `instance` breaks of `schema`, a schema of the contract (its
 * `#/components/...` references are the contract's); null when it holds.
 * A schema that cannot be compiled is said, not passed over in silence. */
async function refusal(doc: Dict, schema: unknown, instance: unknown): Promise<string | null> {
  // OpenAPI 3.0 schemas are a draft-04 dialect (nullable, boolean
  // exclusive bounds); 3.1 schemas are JSON Schema 2020-12.
  const Ajv = await ajvClass(String(doc.openapi ?? "").startsWith("3.0"));
  const ajv = new Ajv({ strict: false, validateFormats: false, validateSchema: false, allErrors: true });
  try {
    ajv.addSchema({ $id: "urn:sysspec:contract", components: doc.components ?? {}, $defs: { held: schema } });
    const validate = ajv.compile({ $ref: "urn:sysspec:contract#/$defs/held" });
    return validate(instance) ? null : ajv.errorsText(validate.errors, { dataVar: "body" });
  } catch (err) {
    return `its schema in the contract cannot be read (${(err as Error).message})`;
  }
}

function parsed(body: unknown): { value: unknown } | { error: string } {
  if (typeof body !== "string") return { value: body };
  try {
    return { value: JSON.parse(body) };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

/** Every way the examples are not as the contract says, each said with
 * the operation and the example it is about. */
export async function notAsTheContract(doc: Dict, examples: Dict): Promise<string[]> {
  const problems: string[] = [];
  for (const [op, cases] of Object.entries<Dict>(examples.operations ?? {})) {
    const spaceAt = op.indexOf(" ");
    const method = (spaceAt === -1 ? op : op.slice(0, spaceAt)).toLowerCase();
    const opPath = spaceAt === -1 ? "" : op.slice(spaceAt + 1);
    if (!METHODS.includes(method)) continue;
    const operation = resolved(doc, (doc.paths ?? {})[opPath])?.[method] as Dict | undefined;
    if (!operation) {
      problems.push(`${op}: the contract has no such operation - an example is for a path and method the contract declares, spelled as it spells them`);
      continue;
    }
    for (const [caseName, example] of Object.entries<Dict>(cases ?? {})) {
      const said = `${op} [${caseName}]`;
      const expected: Dict = example?.response ?? {};
      const status = parseInt(String(expected.status ?? 200), 10);
      const response = responseFor(doc, operation.responses ?? {}, status);
      if (!response) {
        const documented = Object.keys(operation.responses ?? {}).join(", ") || "none";
        problems.push(`${said}: the contract documents no ${status} response for this operation (it documents ${documented})`);
        continue;
      }
      const mediaType = String(expected.mediaType ?? "");
      if (expected.body !== undefined && expected.body !== null && expected.body !== "" && response.content) {
        const content = contentFor(response.content, mediaType || "application/json");
        if (!content) {
          problems.push(`${said}: the contract's ${status} response is ${Object.keys(response.content).join(" or ")}, and the example's is ${mediaType || "not said"}`);
        } else if (content.schema !== undefined && isJson(mediaType || "application/json")) {
          const body = parsed(expected.body);
          if ("error" in body) problems.push(`${said}: the response body is not JSON (${body.error})`);
          else {
            const broke = await refusal(doc, content.schema, body.value);
            if (broke) problems.push(`${said}: the response body does not validate against the contract's ${status} response: ${broke}`);
          }
        }
      }
      // A request is held only where the example says the service took
      // it: an example of a 4xx may send what the contract refuses.
      const request: Dict = example?.request ?? {};
      const requestBody = resolved(doc, operation.requestBody);
      if (status < 300 && request.body !== undefined && request.body !== null && request.body !== "" && requestBody?.content) {
        const sent = String((request.headers ?? {})["Content-Type"] ?? (request.headers ?? {})["content-type"] ?? "application/json");
        const content = contentFor(requestBody.content, sent);
        if (content?.schema !== undefined && isJson(sent)) {
          const body = parsed(request.body);
          if ("error" in body) problems.push(`${said}: the request body is not JSON (${body.error})`);
          else {
            const broke = await refusal(doc, content.schema, body.value);
            if (broke) problems.push(`${said}: the request body does not validate against the contract's request: ${broke}`);
          }
        }
      }
    }
  }
  return problems;
}
