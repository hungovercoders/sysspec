// src/limits.ts
var LIMITS = {
  /** An HTTP request body, in bytes. */
  bodyBytes: 1024 * 1024,
  /** JSON-RPC messages in one HTTP request. */
  batch: 16,
  /** A string argument, in characters: a name, a path, an address, a
   * query. An argument that is refused is often said back, so this is
   * also the most of a caller's own words an answer repeats. */
  argumentChars: 500,
  /** The different words of search_specs' query. */
  queryTerms: 32,
  /** validate_payload's payload, as JSON, in bytes. */
  payloadBytes: 256 * 1024,
  /** One answer, in bytes. */
  answerBytes: 1024 * 1024,
  /** One call, in milliseconds, where a call can be stopped part way. */
  callMs: 5e3
};
var Budget = class {
  constructor(tool, ms = LIMITS.callMs) {
    this.tool = tool;
    this.ms = ms;
  }
  tool;
  ms;
  started = Date.now();
  /** Throws when the call has taken longer than it may. */
  check() {
    if (Date.now() - this.started > this.ms) {
      throw new Error(
        `${this.tool} was stopped after ${this.ms / 1e3} seconds, the most one call may take. Ask for less: narrow it to a service or a kind, or use a shorter query.`
      );
    }
  }
};
var encoder = new TextEncoder();

// node_modules/yaml/browser/dist/nodes/identity.js
var ALIAS = /* @__PURE__ */ Symbol.for("yaml.alias");
var DOC = /* @__PURE__ */ Symbol.for("yaml.document");
var MAP = /* @__PURE__ */ Symbol.for("yaml.map");
var PAIR = /* @__PURE__ */ Symbol.for("yaml.pair");
var SCALAR = /* @__PURE__ */ Symbol.for("yaml.scalar");
var SEQ = /* @__PURE__ */ Symbol.for("yaml.seq");
var NODE_TYPE = /* @__PURE__ */ Symbol.for("yaml.node.type");
var isAlias = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === ALIAS;
var isDocument = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === DOC;
var isMap = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP;
var isPair = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR;
var isScalar = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR;
var isSeq = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ;
function isCollection(node) {
  if (node && typeof node === "object")
    switch (node[NODE_TYPE]) {
      case MAP:
      case SEQ:
        return true;
    }
  return false;
}
function isNode(node) {
  if (node && typeof node === "object")
    switch (node[NODE_TYPE]) {
      case ALIAS:
      case MAP:
      case SCALAR:
      case SEQ:
        return true;
    }
  return false;
}
var hasAnchor = (node) => (isScalar(node) || isCollection(node)) && !!node.anchor;

// node_modules/yaml/browser/dist/visit.js
var BREAK = /* @__PURE__ */ Symbol("break visit");
var SKIP = /* @__PURE__ */ Symbol("skip children");
var REMOVE = /* @__PURE__ */ Symbol("remove node");
function visit(node, visitor) {
  const visitor_ = initVisitor(visitor);
  if (isDocument(node)) {
    const cd = visit_(null, node.contents, visitor_, Object.freeze([node]));
    if (cd === REMOVE)
      node.contents = null;
  } else
    visit_(null, node, visitor_, Object.freeze([]));
}
visit.BREAK = BREAK;
visit.SKIP = SKIP;
visit.REMOVE = REMOVE;
function visit_(key, node, visitor, path) {
  const ctrl = callVisitor(key, node, visitor, path);
  if (isNode(ctrl) || isPair(ctrl)) {
    replaceNode(key, path, ctrl);
    return visit_(key, ctrl, visitor, path);
  }
  if (typeof ctrl !== "symbol") {
    if (isCollection(node)) {
      path = Object.freeze(path.concat(node));
      for (let i = 0; i < node.items.length; ++i) {
        const ci = visit_(i, node.items[i], visitor, path);
        if (typeof ci === "number")
          i = ci - 1;
        else if (ci === BREAK)
          return BREAK;
        else if (ci === REMOVE) {
          node.items.splice(i, 1);
          i -= 1;
        }
      }
    } else if (isPair(node)) {
      path = Object.freeze(path.concat(node));
      const ck = visit_("key", node.key, visitor, path);
      if (ck === BREAK)
        return BREAK;
      else if (ck === REMOVE)
        node.key = null;
      const cv = visit_("value", node.value, visitor, path);
      if (cv === BREAK)
        return BREAK;
      else if (cv === REMOVE)
        node.value = null;
    }
  }
  return ctrl;
}
async function visitAsync(node, visitor) {
  const visitor_ = initVisitor(visitor);
  if (isDocument(node)) {
    const cd = await visitAsync_(null, node.contents, visitor_, Object.freeze([node]));
    if (cd === REMOVE)
      node.contents = null;
  } else
    await visitAsync_(null, node, visitor_, Object.freeze([]));
}
visitAsync.BREAK = BREAK;
visitAsync.SKIP = SKIP;
visitAsync.REMOVE = REMOVE;
async function visitAsync_(key, node, visitor, path) {
  const ctrl = await callVisitor(key, node, visitor, path);
  if (isNode(ctrl) || isPair(ctrl)) {
    replaceNode(key, path, ctrl);
    return visitAsync_(key, ctrl, visitor, path);
  }
  if (typeof ctrl !== "symbol") {
    if (isCollection(node)) {
      path = Object.freeze(path.concat(node));
      for (let i = 0; i < node.items.length; ++i) {
        const ci = await visitAsync_(i, node.items[i], visitor, path);
        if (typeof ci === "number")
          i = ci - 1;
        else if (ci === BREAK)
          return BREAK;
        else if (ci === REMOVE) {
          node.items.splice(i, 1);
          i -= 1;
        }
      }
    } else if (isPair(node)) {
      path = Object.freeze(path.concat(node));
      const ck = await visitAsync_("key", node.key, visitor, path);
      if (ck === BREAK)
        return BREAK;
      else if (ck === REMOVE)
        node.key = null;
      const cv = await visitAsync_("value", node.value, visitor, path);
      if (cv === BREAK)
        return BREAK;
      else if (cv === REMOVE)
        node.value = null;
    }
  }
  return ctrl;
}
function initVisitor(visitor) {
  if (typeof visitor === "object" && (visitor.Collection || visitor.Node || visitor.Value)) {
    return Object.assign({
      Alias: visitor.Node,
      Map: visitor.Node,
      Scalar: visitor.Node,
      Seq: visitor.Node
    }, visitor.Value && {
      Map: visitor.Value,
      Scalar: visitor.Value,
      Seq: visitor.Value
    }, visitor.Collection && {
      Map: visitor.Collection,
      Seq: visitor.Collection
    }, visitor);
  }
  return visitor;
}
function callVisitor(key, node, visitor, path) {
  if (typeof visitor === "function")
    return visitor(key, node, path);
  if (isMap(node))
    return visitor.Map?.(key, node, path);
  if (isSeq(node))
    return visitor.Seq?.(key, node, path);
  if (isPair(node))
    return visitor.Pair?.(key, node, path);
  if (isScalar(node))
    return visitor.Scalar?.(key, node, path);
  if (isAlias(node))
    return visitor.Alias?.(key, node, path);
  return void 0;
}
function replaceNode(key, path, node) {
  const parent = path[path.length - 1];
  if (isCollection(parent)) {
    parent.items[key] = node;
  } else if (isPair(parent)) {
    if (key === "key")
      parent.key = node;
    else
      parent.value = node;
  } else if (isDocument(parent)) {
    parent.contents = node;
  } else {
    const pt = isAlias(parent) ? "alias" : "scalar";
    throw new Error(`Cannot replace node with ${pt} parent`);
  }
}

// node_modules/yaml/browser/dist/doc/directives.js
var escapeChars = {
  "!": "%21",
  ",": "%2C",
  "[": "%5B",
  "]": "%5D",
  "{": "%7B",
  "}": "%7D"
};
var escapeTagName = (tn) => tn.replace(/[!,[\]{}]/g, (ch) => escapeChars[ch]);
var Directives = class _Directives {
  constructor(yaml, tags) {
    this.docStart = null;
    this.docEnd = false;
    this.yaml = Object.assign({}, _Directives.defaultYaml, yaml);
    this.tags = Object.assign({}, _Directives.defaultTags, tags);
  }
  clone() {
    const copy = new _Directives(this.yaml, this.tags);
    copy.docStart = this.docStart;
    return copy;
  }
  /**
   * During parsing, get a Directives instance for the current document and
   * update the stream state according to the current version's spec.
   */
  atDocument() {
    const res = new _Directives(this.yaml, this.tags);
    switch (this.yaml.version) {
      case "1.1":
        this.atNextDocument = true;
        break;
      case "1.2":
        this.atNextDocument = false;
        this.yaml = {
          explicit: _Directives.defaultYaml.explicit,
          version: "1.2"
        };
        this.tags = Object.assign({}, _Directives.defaultTags);
        break;
    }
    return res;
  }
  /**
   * @param onError - May be called even if the action was successful
   * @returns `true` on success
   */
  add(line, onError) {
    if (this.atNextDocument) {
      this.yaml = { explicit: _Directives.defaultYaml.explicit, version: "1.1" };
      this.tags = Object.assign({}, _Directives.defaultTags);
      this.atNextDocument = false;
    }
    const parts = line.trim().split(/[ \t]+/);
    const name = parts.shift();
    switch (name) {
      case "%TAG": {
        if (parts.length !== 2) {
          onError(0, "%TAG directive should contain exactly two parts");
          if (parts.length < 2)
            return false;
        }
        const [handle, prefix] = parts;
        this.tags[handle] = prefix;
        return true;
      }
      case "%YAML": {
        this.yaml.explicit = true;
        if (parts.length !== 1) {
          onError(0, "%YAML directive should contain exactly one part");
          return false;
        }
        const [version] = parts;
        if (version === "1.1" || version === "1.2") {
          this.yaml.version = version;
          return true;
        } else {
          const isValid = /^\d+\.\d+$/.test(version);
          onError(6, `Unsupported YAML version ${version}`, isValid);
          return false;
        }
      }
      default:
        onError(0, `Unknown directive ${name}`, true);
        return false;
    }
  }
  /**
   * Resolves a tag, matching handles to those defined in %TAG directives.
   *
   * @returns Resolved tag, which may also be the non-specific tag `'!'` or a
   *   `'!local'` tag, or `null` if unresolvable.
   */
  tagName(source, onError) {
    if (source === "!")
      return "!";
    if (source[0] !== "!") {
      onError(`Not a valid tag: ${source}`);
      return null;
    }
    if (source[1] === "<") {
      const verbatim = source.slice(2, -1);
      if (verbatim === "!" || verbatim === "!!") {
        onError(`Verbatim tags aren't resolved, so ${source} is invalid.`);
        return null;
      }
      if (source[source.length - 1] !== ">")
        onError("Verbatim tags must end with a >");
      return verbatim;
    }
    const [, handle, suffix] = source.match(/^(.*!)([^!]*)$/s);
    if (!suffix)
      onError(`The ${source} tag has no suffix`);
    const prefix = this.tags[handle];
    if (prefix) {
      try {
        return prefix + decodeURIComponent(suffix);
      } catch (error) {
        onError(String(error));
        return null;
      }
    }
    if (handle === "!")
      return source;
    onError(`Could not resolve tag: ${source}`);
    return null;
  }
  /**
   * Given a fully resolved tag, returns its printable string form,
   * taking into account current tag prefixes and defaults.
   */
  tagString(tag) {
    for (const [handle, prefix] of Object.entries(this.tags)) {
      if (tag.startsWith(prefix))
        return handle + escapeTagName(tag.substring(prefix.length));
    }
    return tag[0] === "!" ? tag : `!<${tag}>`;
  }
  toString(doc) {
    const lines = this.yaml.explicit ? [`%YAML ${this.yaml.version || "1.2"}`] : [];
    const tagEntries = Object.entries(this.tags);
    let tagNames;
    if (doc && tagEntries.length > 0 && isNode(doc.contents)) {
      const tags = {};
      visit(doc.contents, (_key, node) => {
        if (isNode(node) && node.tag)
          tags[node.tag] = true;
      });
      tagNames = Object.keys(tags);
    } else
      tagNames = [];
    for (const [handle, prefix] of tagEntries) {
      if (handle === "!!" && prefix === "tag:yaml.org,2002:")
        continue;
      if (!doc || tagNames.some((tn) => tn.startsWith(prefix)))
        lines.push(`%TAG ${handle} ${prefix}`);
    }
    return lines.join("\n");
  }
};
Directives.defaultYaml = { explicit: false, version: "1.2" };
Directives.defaultTags = { "!!": "tag:yaml.org,2002:" };

// node_modules/yaml/browser/dist/doc/anchors.js
function anchorIsValid(anchor) {
  if (/[\x00-\x19\s,[\]{}]/.test(anchor)) {
    const sa = JSON.stringify(anchor);
    const msg = `Anchor must not contain whitespace or control characters: ${sa}`;
    throw new Error(msg);
  }
  return true;
}
function anchorNames(root) {
  const anchors = /* @__PURE__ */ new Set();
  visit(root, {
    Value(_key, node) {
      if (node.anchor)
        anchors.add(node.anchor);
    }
  });
  return anchors;
}
function findNewAnchor(prefix, exclude) {
  for (let i = 1; true; ++i) {
    const name = `${prefix}${i}`;
    if (!exclude.has(name))
      return name;
  }
}
function createNodeAnchors(doc, prefix) {
  const aliasObjects = [];
  const sourceObjects = /* @__PURE__ */ new Map();
  let prevAnchors = null;
  return {
    onAnchor: (source) => {
      aliasObjects.push(source);
      prevAnchors ?? (prevAnchors = anchorNames(doc));
      const anchor = findNewAnchor(prefix, prevAnchors);
      prevAnchors.add(anchor);
      return anchor;
    },
    /**
     * With circular references, the source node is only resolved after all
     * of its child nodes are. This is why anchors are set only after all of
     * the nodes have been created.
     */
    setAnchors: () => {
      for (const source of aliasObjects) {
        const ref = sourceObjects.get(source);
        if (typeof ref === "object" && ref.anchor && (isScalar(ref.node) || isCollection(ref.node))) {
          ref.node.anchor = ref.anchor;
        } else {
          const error = new Error("Failed to resolve repeated object (this should not happen)");
          error.source = source;
          throw error;
        }
      }
    },
    sourceObjects
  };
}

// node_modules/yaml/browser/dist/doc/applyReviver.js
function applyReviver(reviver, obj, key, val) {
  if (val && typeof val === "object") {
    if (Array.isArray(val)) {
      for (let i = 0, len = val.length; i < len; ++i) {
        const v0 = val[i];
        const v1 = applyReviver(reviver, val, String(i), v0);
        if (v1 === void 0)
          delete val[i];
        else if (v1 !== v0)
          val[i] = v1;
      }
    } else if (val instanceof Map) {
      for (const k of Array.from(val.keys())) {
        const v0 = val.get(k);
        const v1 = applyReviver(reviver, val, k, v0);
        if (v1 === void 0)
          val.delete(k);
        else if (v1 !== v0)
          val.set(k, v1);
      }
    } else if (val instanceof Set) {
      for (const v0 of Array.from(val)) {
        const v1 = applyReviver(reviver, val, v0, v0);
        if (v1 === void 0)
          val.delete(v0);
        else if (v1 !== v0) {
          val.delete(v0);
          val.add(v1);
        }
      }
    } else {
      for (const [k, v0] of Object.entries(val)) {
        const v1 = applyReviver(reviver, val, k, v0);
        if (v1 === void 0)
          delete val[k];
        else if (v1 !== v0)
          val[k] = v1;
      }
    }
  }
  return reviver.call(obj, key, val);
}

// node_modules/yaml/browser/dist/nodes/toJS.js
function toJS(value, arg, ctx) {
  if (Array.isArray(value))
    return value.map((v, i) => toJS(v, String(i), ctx));
  if (value && typeof value.toJSON === "function") {
    if (!ctx || !hasAnchor(value))
      return value.toJSON(arg, ctx);
    const data = { aliasCount: 0, count: 1, res: void 0 };
    ctx.anchors.set(value, data);
    ctx.onCreate = (res2) => {
      data.res = res2;
      delete ctx.onCreate;
    };
    const res = value.toJSON(arg, ctx);
    if (ctx.onCreate)
      ctx.onCreate(res);
    return res;
  }
  if (typeof value === "bigint" && !ctx?.keep)
    return Number(value);
  return value;
}

// node_modules/yaml/browser/dist/nodes/Node.js
var NodeBase = class {
  constructor(type) {
    Object.defineProperty(this, NODE_TYPE, { value: type });
  }
  /** Create a copy of this node.  */
  clone() {
    const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
    if (this.range)
      copy.range = this.range.slice();
    return copy;
  }
  /** A plain JavaScript representation of this node. */
  toJS(doc, { mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
    if (!isDocument(doc))
      throw new TypeError("A document argument is required");
    const ctx = {
      anchors: /* @__PURE__ */ new Map(),
      doc,
      keep: true,
      mapAsMap: mapAsMap === true,
      mapKeyWarned: false,
      maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
    };
    const res = toJS(this, "", ctx);
    if (typeof onAnchor === "function")
      for (const { count, res: res2 } of ctx.anchors.values())
        onAnchor(res2, count);
    return typeof reviver === "function" ? applyReviver(reviver, { "": res }, "", res) : res;
  }
};

// node_modules/yaml/browser/dist/nodes/Alias.js
var Alias = class extends NodeBase {
  constructor(source) {
    super(ALIAS);
    this.source = source;
    Object.defineProperty(this, "tag", {
      set() {
        throw new Error("Alias nodes cannot have tags");
      }
    });
  }
  /**
   * Resolve the value of this alias within `doc`, finding the last
   * instance of the `source` anchor before this node.
   */
  resolve(doc, ctx) {
    if (ctx?.maxAliasCount === 0)
      throw new ReferenceError("Alias resolution is disabled");
    let nodes;
    if (ctx?.aliasResolveCache) {
      nodes = ctx.aliasResolveCache;
    } else {
      nodes = [];
      visit(doc, {
        Node: (_key, node) => {
          if (isAlias(node) || hasAnchor(node))
            nodes.push(node);
        }
      });
      if (ctx)
        ctx.aliasResolveCache = nodes;
    }
    let found = void 0;
    for (const node of nodes) {
      if (node === this)
        break;
      if (node.anchor === this.source)
        found = node;
    }
    return found;
  }
  toJSON(_arg, ctx) {
    if (!ctx)
      return { source: this.source };
    const { anchors, doc, maxAliasCount } = ctx;
    const source = this.resolve(doc, ctx);
    if (!source) {
      const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
      throw new ReferenceError(msg);
    }
    let data = anchors.get(source);
    if (!data) {
      toJS(source, null, ctx);
      data = anchors.get(source);
    }
    if (data?.res === void 0) {
      const msg = "This should not happen: Alias anchor was not resolved?";
      throw new ReferenceError(msg);
    }
    if (maxAliasCount >= 0) {
      data.count += 1;
      if (data.aliasCount === 0)
        data.aliasCount = getAliasCount(doc, source, anchors);
      if (data.count * data.aliasCount > maxAliasCount) {
        const msg = "Excessive alias count indicates a resource exhaustion attack";
        throw new ReferenceError(msg);
      }
    }
    return data.res;
  }
  toString(ctx, _onComment, _onChompKeep) {
    const src = `*${this.source}`;
    if (ctx) {
      anchorIsValid(this.source);
      if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
        const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
        throw new Error(msg);
      }
      if (ctx.implicitKey)
        return `${src} `;
    }
    return src;
  }
};
function getAliasCount(doc, node, anchors) {
  if (isAlias(node)) {
    const source = node.resolve(doc);
    const anchor = anchors && source && anchors.get(source);
    return anchor ? anchor.count * anchor.aliasCount : 0;
  } else if (isCollection(node)) {
    let count = 0;
    for (const item of node.items) {
      const c = getAliasCount(doc, item, anchors);
      if (c > count)
        count = c;
    }
    return count;
  } else if (isPair(node)) {
    const kc = getAliasCount(doc, node.key, anchors);
    const vc = getAliasCount(doc, node.value, anchors);
    return Math.max(kc, vc);
  }
  return 1;
}

// node_modules/yaml/browser/dist/nodes/Scalar.js
var isScalarValue = (value) => !value || typeof value !== "function" && typeof value !== "object";
var Scalar = class extends NodeBase {
  constructor(value) {
    super(SCALAR);
    this.value = value;
  }
  toJSON(arg, ctx) {
    return ctx?.keep ? this.value : toJS(this.value, arg, ctx);
  }
  toString() {
    return String(this.value);
  }
};
Scalar.BLOCK_FOLDED = "BLOCK_FOLDED";
Scalar.BLOCK_LITERAL = "BLOCK_LITERAL";
Scalar.PLAIN = "PLAIN";
Scalar.QUOTE_DOUBLE = "QUOTE_DOUBLE";
Scalar.QUOTE_SINGLE = "QUOTE_SINGLE";

// node_modules/yaml/browser/dist/doc/createNode.js
var defaultTagPrefix = "tag:yaml.org,2002:";
function findTagObject(value, tagName, tags) {
  if (tagName) {
    const match = tags.filter((t) => t.tag === tagName);
    const tagObj = match.find((t) => !t.format) ?? match[0];
    if (!tagObj)
      throw new Error(`Tag ${tagName} not found`);
    return tagObj;
  }
  return tags.find((t) => t.identify?.(value) && !t.format);
}
function createNode(value, tagName, ctx) {
  if (isDocument(value))
    value = value.contents;
  if (isNode(value))
    return value;
  if (isPair(value)) {
    const map2 = ctx.schema[MAP].createNode?.(ctx.schema, null, ctx);
    map2.items.push(value);
    return map2;
  }
  if (value instanceof String || value instanceof Number || value instanceof Boolean || typeof BigInt !== "undefined" && value instanceof BigInt) {
    value = value.valueOf();
  }
  const { aliasDuplicateObjects, onAnchor, onTagObj, schema: schema4, sourceObjects } = ctx;
  let ref = void 0;
  if (aliasDuplicateObjects && value && typeof value === "object") {
    ref = sourceObjects.get(value);
    if (ref) {
      ref.anchor ?? (ref.anchor = onAnchor(value));
      return new Alias(ref.anchor);
    } else {
      ref = { anchor: null, node: null };
      sourceObjects.set(value, ref);
    }
  }
  if (tagName?.startsWith("!!"))
    tagName = defaultTagPrefix + tagName.slice(2);
  let tagObj = findTagObject(value, tagName, schema4.tags);
  if (!tagObj) {
    if (value && typeof value.toJSON === "function") {
      value = value.toJSON();
    }
    if (!value || typeof value !== "object") {
      const node2 = new Scalar(value);
      if (ref)
        ref.node = node2;
      return node2;
    }
    tagObj = value instanceof Map ? schema4[MAP] : Symbol.iterator in Object(value) ? schema4[SEQ] : schema4[MAP];
  }
  if (onTagObj) {
    onTagObj(tagObj);
    delete ctx.onTagObj;
  }
  const node = tagObj?.createNode ? tagObj.createNode(ctx.schema, value, ctx) : typeof tagObj?.nodeClass?.from === "function" ? tagObj.nodeClass.from(ctx.schema, value, ctx) : new Scalar(value);
  if (tagName)
    node.tag = tagName;
  else if (!tagObj.default)
    node.tag = tagObj.tag;
  if (ref)
    ref.node = node;
  return node;
}

// node_modules/yaml/browser/dist/nodes/Collection.js
function collectionFromPath(schema4, path, value) {
  let v = value;
  for (let i = path.length - 1; i >= 0; --i) {
    const k = path[i];
    if (typeof k === "number" && Number.isInteger(k) && k >= 0) {
      const a = [];
      a[k] = v;
      v = a;
    } else {
      v = /* @__PURE__ */ new Map([[k, v]]);
    }
  }
  return createNode(v, void 0, {
    aliasDuplicateObjects: false,
    keepUndefined: false,
    onAnchor: () => {
      throw new Error("This should not happen, please report a bug.");
    },
    schema: schema4,
    sourceObjects: /* @__PURE__ */ new Map()
  });
}
var isEmptyPath = (path) => path == null || typeof path === "object" && !!path[Symbol.iterator]().next().done;
var Collection = class extends NodeBase {
  constructor(type, schema4) {
    super(type);
    Object.defineProperty(this, "schema", {
      value: schema4,
      configurable: true,
      enumerable: false,
      writable: true
    });
  }
  /**
   * Create a copy of this collection.
   *
   * @param schema - If defined, overwrites the original's schema
   */
  clone(schema4) {
    const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
    if (schema4)
      copy.schema = schema4;
    copy.items = copy.items.map((it) => isNode(it) || isPair(it) ? it.clone(schema4) : it);
    if (this.range)
      copy.range = this.range.slice();
    return copy;
  }
  /**
   * Adds a value to the collection. For `!!map` and `!!omap` the value must
   * be a Pair instance or a `{ key, value }` object, which may not have a key
   * that already exists in the map.
   */
  addIn(path, value) {
    if (isEmptyPath(path))
      this.add(value);
    else {
      const [key, ...rest] = path;
      const node = this.get(key, true);
      if (isCollection(node))
        node.addIn(rest, value);
      else if (node === void 0 && this.schema)
        this.set(key, collectionFromPath(this.schema, rest, value));
      else
        throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
    }
  }
  /**
   * Removes a value from the collection.
   * @returns `true` if the item was found and removed.
   */
  deleteIn(path) {
    const [key, ...rest] = path;
    if (rest.length === 0)
      return this.delete(key);
    const node = this.get(key, true);
    if (isCollection(node))
      return node.deleteIn(rest);
    else
      throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
  }
  /**
   * Returns item at `key`, or `undefined` if not found. By default unwraps
   * scalar values from their surrounding node; to disable set `keepScalar` to
   * `true` (collections are always returned intact).
   */
  getIn(path, keepScalar) {
    const [key, ...rest] = path;
    const node = this.get(key, true);
    if (rest.length === 0)
      return !keepScalar && isScalar(node) ? node.value : node;
    else
      return isCollection(node) ? node.getIn(rest, keepScalar) : void 0;
  }
  hasAllNullValues(allowScalar) {
    return this.items.every((node) => {
      if (!isPair(node))
        return false;
      const n = node.value;
      return n == null || allowScalar && isScalar(n) && n.value == null && !n.commentBefore && !n.comment && !n.tag;
    });
  }
  /**
   * Checks if the collection includes a value with the key `key`.
   */
  hasIn(path) {
    const [key, ...rest] = path;
    if (rest.length === 0)
      return this.has(key);
    const node = this.get(key, true);
    return isCollection(node) ? node.hasIn(rest) : false;
  }
  /**
   * Sets a value in this collection. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   */
  setIn(path, value) {
    const [key, ...rest] = path;
    if (rest.length === 0) {
      this.set(key, value);
    } else {
      const node = this.get(key, true);
      if (isCollection(node))
        node.setIn(rest, value);
      else if (node === void 0 && this.schema)
        this.set(key, collectionFromPath(this.schema, rest, value));
      else
        throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
    }
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyComment.js
var stringifyComment = (str2) => str2.replace(/^(?!$)(?: $)?/gm, "#");
function indentComment(comment, indent) {
  if (/^\n+$/.test(comment))
    return comment.substring(1);
  return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
}
var lineComment = (str2, indent, comment) => str2.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str2.endsWith(" ") ? "" : " ") + comment;

// node_modules/yaml/browser/dist/stringify/foldFlowLines.js
var FOLD_FLOW = "flow";
var FOLD_BLOCK = "block";
var FOLD_QUOTED = "quoted";
function foldFlowLines(text, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
  if (!lineWidth || lineWidth < 0)
    return text;
  if (lineWidth < minContentWidth)
    minContentWidth = 0;
  const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
  if (text.length <= endStep)
    return text;
  const folds = [];
  const escapedFolds = {};
  let end = lineWidth - indent.length;
  if (typeof indentAtStart === "number") {
    if (indentAtStart > lineWidth - Math.max(2, minContentWidth))
      folds.push(0);
    else
      end = lineWidth - indentAtStart;
  }
  let split = void 0;
  let prev = void 0;
  let overflow = false;
  let i = -1;
  let escStart = -1;
  let escEnd = -1;
  if (mode === FOLD_BLOCK) {
    i = consumeMoreIndentedLines(text, i, indent.length);
    if (i !== -1)
      end = i + endStep;
  }
  for (let ch; ch = text[i += 1]; ) {
    if (mode === FOLD_QUOTED && ch === "\\") {
      escStart = i;
      switch (text[i + 1]) {
        case "x":
          i += 3;
          break;
        case "u":
          i += 5;
          break;
        case "U":
          i += 9;
          break;
        default:
          i += 1;
      }
      escEnd = i;
    }
    if (ch === "\n") {
      if (mode === FOLD_BLOCK)
        i = consumeMoreIndentedLines(text, i, indent.length);
      end = i + indent.length + endStep;
      split = void 0;
    } else {
      if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
        const next = text[i + 1];
        if (next && next !== " " && next !== "\n" && next !== "	")
          split = i;
      }
      if (i >= end) {
        if (split) {
          folds.push(split);
          end = split + endStep;
          split = void 0;
        } else if (mode === FOLD_QUOTED) {
          while (prev === " " || prev === "	") {
            prev = ch;
            ch = text[i += 1];
            overflow = true;
          }
          const j = i > escEnd + 1 ? i - 2 : escStart - 1;
          if (escapedFolds[j])
            return text;
          folds.push(j);
          escapedFolds[j] = true;
          end = j + endStep;
          split = void 0;
        } else {
          overflow = true;
        }
      }
    }
    prev = ch;
  }
  if (overflow && onOverflow)
    onOverflow();
  if (folds.length === 0)
    return text;
  if (onFold)
    onFold();
  let res = text.slice(0, folds[0]);
  for (let i2 = 0; i2 < folds.length; ++i2) {
    const fold = folds[i2];
    const end2 = folds[i2 + 1] || text.length;
    if (fold === 0)
      res = `
${indent}${text.slice(0, end2)}`;
    else {
      if (mode === FOLD_QUOTED && escapedFolds[fold])
        res += `${text[fold]}\\`;
      res += `
${indent}${text.slice(fold + 1, end2)}`;
    }
  }
  return res;
}
function consumeMoreIndentedLines(text, i, indent) {
  let end = i;
  let start = i + 1;
  let ch = text[start];
  while (ch === " " || ch === "	") {
    if (i < start + indent) {
      ch = text[++i];
    } else {
      do {
        ch = text[++i];
      } while (ch && ch !== "\n");
      end = i;
      start = i + 1;
      ch = text[start];
    }
  }
  return end;
}

// node_modules/yaml/browser/dist/stringify/stringifyString.js
var getFoldOptions = (ctx, isBlock2) => ({
  indentAtStart: isBlock2 ? ctx.indent.length : ctx.indentAtStart,
  lineWidth: ctx.options.lineWidth,
  minContentWidth: ctx.options.minContentWidth
});
var containsDocumentMarker = (str2) => /^(%|---|\.\.\.)/m.test(str2);
function lineLengthOverLimit(str2, lineWidth, indentLength) {
  if (!lineWidth || lineWidth < 0)
    return false;
  const limit = lineWidth - indentLength;
  const strLen = str2.length;
  if (strLen <= limit)
    return false;
  for (let i = 0, start = 0; i < strLen; ++i) {
    if (str2[i] === "\n") {
      if (i - start > limit)
        return true;
      start = i + 1;
      if (strLen - start <= limit)
        return false;
    }
  }
  return true;
}
function doubleQuotedString(value, ctx) {
  const json = JSON.stringify(value);
  if (ctx.options.doubleQuotedAsJSON)
    return json;
  const { implicitKey } = ctx;
  const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
  const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
  let str2 = "";
  let start = 0;
  for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
    if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
      str2 += json.slice(start, i) + "\\ ";
      i += 1;
      start = i;
      ch = "\\";
    }
    if (ch === "\\")
      switch (json[i + 1]) {
        case "u":
          {
            str2 += json.slice(start, i);
            const code = json.substr(i + 2, 4);
            switch (code) {
              case "0000":
                str2 += "\\0";
                break;
              case "0007":
                str2 += "\\a";
                break;
              case "000b":
                str2 += "\\v";
                break;
              case "001b":
                str2 += "\\e";
                break;
              case "0085":
                str2 += "\\N";
                break;
              case "00a0":
                str2 += "\\_";
                break;
              case "2028":
                str2 += "\\L";
                break;
              case "2029":
                str2 += "\\P";
                break;
              default:
                if (code.substr(0, 2) === "00")
                  str2 += "\\x" + code.substr(2);
                else
                  str2 += json.substr(i, 6);
            }
            i += 5;
            start = i + 1;
          }
          break;
        case "n":
          if (implicitKey || json[i + 2] === '"' || json.length < minMultiLineLength) {
            i += 1;
          } else {
            str2 += json.slice(start, i) + "\n\n";
            while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== '"') {
              str2 += "\n";
              i += 2;
            }
            str2 += indent;
            if (json[i + 2] === " ")
              str2 += "\\";
            i += 1;
            start = i + 1;
          }
          break;
        default:
          i += 1;
      }
  }
  str2 = start ? str2 + json.slice(start) : json;
  return implicitKey ? str2 : foldFlowLines(str2, indent, FOLD_QUOTED, getFoldOptions(ctx, false));
}
function singleQuotedString(value, ctx) {
  if (ctx.options.singleQuote === false || ctx.implicitKey && value.includes("\n") || /[ \t]\n|\n[ \t]/.test(value))
    return doubleQuotedString(value, ctx);
  const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
  const res = "'" + value.replace(/'/g, "''").replace(/\n+/g, `$&
${indent}`) + "'";
  return ctx.implicitKey ? res : foldFlowLines(res, indent, FOLD_FLOW, getFoldOptions(ctx, false));
}
function quotedString(value, ctx) {
  const { singleQuote } = ctx.options;
  let qs;
  if (singleQuote === false)
    qs = doubleQuotedString;
  else {
    const hasDouble = value.includes('"');
    const hasSingle = value.includes("'");
    if (hasDouble && !hasSingle)
      qs = singleQuotedString;
    else if (hasSingle && !hasDouble)
      qs = doubleQuotedString;
    else
      qs = singleQuote ? singleQuotedString : doubleQuotedString;
  }
  return qs(value, ctx);
}
var blockEndNewlines;
try {
  blockEndNewlines = new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
} catch {
  blockEndNewlines = /\n+(?!\n|$)/g;
}
function blockString({ comment, type, value }, ctx, onComment, onChompKeep) {
  const { blockQuote, commentString, lineWidth } = ctx.options;
  if (!blockQuote || /\n[\t ]+$/.test(value)) {
    return quotedString(value, ctx);
  }
  const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value) ? "  " : "");
  const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type === Scalar.BLOCK_FOLDED ? false : type === Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value, lineWidth, indent.length);
  if (!value)
    return literal ? "|\n" : ">\n";
  let chomp;
  let endStart;
  for (endStart = value.length; endStart > 0; --endStart) {
    const ch = value[endStart - 1];
    if (ch !== "\n" && ch !== "	" && ch !== " ")
      break;
  }
  let end = value.substring(endStart);
  const endNlPos = end.indexOf("\n");
  if (endNlPos === -1) {
    chomp = "-";
  } else if (value === end || endNlPos !== end.length - 1) {
    chomp = "+";
    if (onChompKeep)
      onChompKeep();
  } else {
    chomp = "";
  }
  if (end) {
    value = value.slice(0, -end.length);
    if (end[end.length - 1] === "\n")
      end = end.slice(0, -1);
    end = end.replace(blockEndNewlines, `$&${indent}`);
  }
  let startWithSpace = false;
  let startEnd;
  let startNlPos = -1;
  for (startEnd = 0; startEnd < value.length; ++startEnd) {
    const ch = value[startEnd];
    if (ch === " ")
      startWithSpace = true;
    else if (ch === "\n")
      startNlPos = startEnd;
    else
      break;
  }
  let start = value.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
  if (start) {
    value = value.substring(start.length);
    start = start.replace(/\n+/g, `$&${indent}`);
  }
  const indentSize = indent ? "2" : "1";
  let header = (startWithSpace ? indentSize : "") + chomp;
  if (comment) {
    header += " " + commentString(comment.replace(/ ?[\r\n]+/g, " "));
    if (onComment)
      onComment();
  }
  if (!literal) {
    const foldedValue = value.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
    let literalFallback = false;
    const foldOptions = getFoldOptions(ctx, true);
    if (blockQuote !== "folded" && type !== Scalar.BLOCK_FOLDED) {
      foldOptions.onOverflow = () => {
        literalFallback = true;
      };
    }
    const body = foldFlowLines(`${start}${foldedValue}${end}`, indent, FOLD_BLOCK, foldOptions);
    if (!literalFallback)
      return `>${header}
${indent}${body}`;
  }
  value = value.replace(/\n+/g, `$&${indent}`);
  return `|${header}
${indent}${start}${value}${end}`;
}
function plainString(item, ctx, onComment, onChompKeep) {
  const { type, value } = item;
  const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
  if (implicitKey && value.includes("\n") || inFlow && /[[\]{},]/.test(value)) {
    return quotedString(value, ctx);
  }
  if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value)) {
    return implicitKey || inFlow || !value.includes("\n") ? quotedString(value, ctx) : blockString(item, ctx, onComment, onChompKeep);
  }
  if (!implicitKey && !inFlow && type !== Scalar.PLAIN && value.includes("\n")) {
    return blockString(item, ctx, onComment, onChompKeep);
  }
  if (containsDocumentMarker(value)) {
    if (indent === "") {
      ctx.forceBlockIndent = true;
      return blockString(item, ctx, onComment, onChompKeep);
    } else if (implicitKey && indent === indentStep) {
      return quotedString(value, ctx);
    }
  }
  const str2 = value.replace(/\n+/g, `$&
${indent}`);
  if (actualString) {
    const test = (tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str2);
    const { compat, tags } = ctx.doc.schema;
    if (tags.some(test) || compat?.some(test))
      return quotedString(value, ctx);
  }
  return implicitKey ? str2 : foldFlowLines(str2, indent, FOLD_FLOW, getFoldOptions(ctx, false));
}
function stringifyString(item, ctx, onComment, onChompKeep) {
  const { implicitKey, inFlow } = ctx;
  const ss = typeof item.value === "string" ? item : Object.assign({}, item, { value: String(item.value) });
  let { type } = item;
  if (type !== Scalar.QUOTE_DOUBLE) {
    if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{D800}-\u{DFFF}]/u.test(ss.value))
      type = Scalar.QUOTE_DOUBLE;
  }
  const _stringify = (_type) => {
    switch (_type) {
      case Scalar.BLOCK_FOLDED:
      case Scalar.BLOCK_LITERAL:
        return implicitKey || inFlow ? quotedString(ss.value, ctx) : blockString(ss, ctx, onComment, onChompKeep);
      case Scalar.QUOTE_DOUBLE:
        return doubleQuotedString(ss.value, ctx);
      case Scalar.QUOTE_SINGLE:
        return singleQuotedString(ss.value, ctx);
      case Scalar.PLAIN:
        return plainString(ss, ctx, onComment, onChompKeep);
      default:
        return null;
    }
  };
  let res = _stringify(type);
  if (res === null) {
    const { defaultKeyType, defaultStringType } = ctx.options;
    const t = implicitKey && defaultKeyType || defaultStringType;
    res = _stringify(t);
    if (res === null)
      throw new Error(`Unsupported default string type ${t}`);
  }
  return res;
}

// node_modules/yaml/browser/dist/stringify/stringify.js
function createStringifyContext(doc, options) {
  const opt = Object.assign({
    blockQuote: true,
    commentString: stringifyComment,
    defaultKeyType: null,
    defaultStringType: "PLAIN",
    directives: null,
    doubleQuotedAsJSON: false,
    doubleQuotedMinMultiLineLength: 40,
    falseStr: "false",
    flowCollectionPadding: true,
    indentSeq: true,
    lineWidth: 80,
    minContentWidth: 20,
    nullStr: "null",
    simpleKeys: false,
    singleQuote: null,
    trailingComma: false,
    trueStr: "true",
    verifyAliasOrder: true
  }, doc.schema.toStringOptions, options);
  let inFlow;
  switch (opt.collectionStyle) {
    case "block":
      inFlow = false;
      break;
    case "flow":
      inFlow = true;
      break;
    default:
      inFlow = null;
  }
  return {
    anchors: /* @__PURE__ */ new Set(),
    doc,
    flowCollectionPadding: opt.flowCollectionPadding ? " " : "",
    indent: "",
    indentStep: typeof opt.indent === "number" ? " ".repeat(opt.indent) : "  ",
    inFlow,
    options: opt
  };
}
function getTagObject(tags, item) {
  if (item.tag) {
    const match = tags.filter((t) => t.tag === item.tag);
    if (match.length > 0)
      return match.find((t) => t.format === item.format) ?? match[0];
  }
  let tagObj = void 0;
  let obj;
  if (isScalar(item)) {
    obj = item.value;
    let match = tags.filter((t) => t.identify?.(obj));
    if (match.length > 1) {
      const testMatch = match.filter((t) => t.test);
      if (testMatch.length > 0)
        match = testMatch;
    }
    tagObj = match.find((t) => t.format === item.format) ?? match.find((t) => !t.format);
  } else {
    obj = item;
    tagObj = tags.find((t) => t.nodeClass && obj instanceof t.nodeClass);
  }
  if (!tagObj) {
    const name = obj?.constructor?.name ?? (obj === null ? "null" : typeof obj);
    throw new Error(`Tag not resolved for ${name} value`);
  }
  return tagObj;
}
function stringifyProps(node, tagObj, { anchors, doc }) {
  if (!doc.directives)
    return "";
  const props = [];
  const anchor = (isScalar(node) || isCollection(node)) && node.anchor;
  if (anchor && anchorIsValid(anchor)) {
    anchors.add(anchor);
    props.push(`&${anchor}`);
  }
  const tag = node.tag ?? (tagObj.default ? null : tagObj.tag);
  if (tag)
    props.push(doc.directives.tagString(tag));
  return props.join(" ");
}
function stringify(item, ctx, onComment, onChompKeep) {
  if (isPair(item))
    return item.toString(ctx, onComment, onChompKeep);
  if (isAlias(item)) {
    if (ctx.doc.directives)
      return item.toString(ctx);
    if (ctx.resolvedAliases?.has(item)) {
      throw new TypeError(`Cannot stringify circular structure without alias nodes`);
    } else {
      if (ctx.resolvedAliases)
        ctx.resolvedAliases.add(item);
      else
        ctx.resolvedAliases = /* @__PURE__ */ new Set([item]);
      item = item.resolve(ctx.doc);
    }
  }
  let tagObj = void 0;
  const node = isNode(item) ? item : ctx.doc.createNode(item, { onTagObj: (o) => tagObj = o });
  tagObj ?? (tagObj = getTagObject(ctx.doc.schema.tags, node));
  const props = stringifyProps(node, tagObj, ctx);
  if (props.length > 0)
    ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1;
  const str2 = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : isScalar(node) ? stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
  if (!props)
    return str2;
  return isScalar(node) || str2[0] === "{" || str2[0] === "[" ? `${props} ${str2}` : `${props}
${ctx.indent}${str2}`;
}

// node_modules/yaml/browser/dist/stringify/stringifyPair.js
function stringifyPair({ key, value }, ctx, onComment, onChompKeep) {
  const { allNullValues, doc, indent, indentStep, options: { commentString, indentSeq, simpleKeys } } = ctx;
  let keyComment = isNode(key) && key.comment || null;
  if (simpleKeys) {
    if (keyComment) {
      throw new Error("With simple keys, key nodes cannot have comments");
    }
    if (isCollection(key) || !isNode(key) && typeof key === "object") {
      const msg = "With simple keys, collection cannot be used as a key value";
      throw new Error(msg);
    }
  }
  let explicitKey = !simpleKeys && (!key || keyComment && value == null && !ctx.inFlow || isCollection(key) || (isScalar(key) ? key.type === Scalar.BLOCK_FOLDED || key.type === Scalar.BLOCK_LITERAL : typeof key === "object"));
  ctx = Object.assign({}, ctx, {
    allNullValues: false,
    implicitKey: !explicitKey && (simpleKeys || !allNullValues),
    indent: indent + indentStep
  });
  let keyCommentDone = false;
  let chompKeep = false;
  let str2 = stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
  if (!explicitKey && !ctx.inFlow && str2.length > 1024) {
    if (simpleKeys)
      throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
    explicitKey = true;
  }
  if (ctx.inFlow) {
    if (allNullValues || value == null) {
      if (keyCommentDone && onComment)
        onComment();
      return str2 === "" ? "?" : explicitKey ? `? ${str2}` : str2;
    }
  } else if (allNullValues && !simpleKeys || value == null && explicitKey) {
    str2 = `? ${str2}`;
    if (keyComment && !keyCommentDone) {
      str2 += lineComment(str2, ctx.indent, commentString(keyComment));
    } else if (chompKeep && onChompKeep)
      onChompKeep();
    return str2;
  }
  if (keyCommentDone)
    keyComment = null;
  if (explicitKey) {
    if (keyComment)
      str2 += lineComment(str2, ctx.indent, commentString(keyComment));
    str2 = `? ${str2}
${indent}:`;
  } else {
    str2 = `${str2}:`;
    if (keyComment)
      str2 += lineComment(str2, ctx.indent, commentString(keyComment));
  }
  let vsb, vcb, valueComment;
  if (isNode(value)) {
    vsb = !!value.spaceBefore;
    vcb = value.commentBefore;
    valueComment = value.comment;
  } else {
    vsb = false;
    vcb = null;
    valueComment = null;
    if (value && typeof value === "object")
      value = doc.createNode(value);
  }
  ctx.implicitKey = false;
  if (!explicitKey && !keyComment && isScalar(value))
    ctx.indentAtStart = str2.length + 1;
  chompKeep = false;
  if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && isSeq(value) && !value.flow && !value.tag && !value.anchor) {
    ctx.indent = ctx.indent.substring(2);
  }
  let valueCommentDone = false;
  const valueStr = stringify(value, ctx, () => valueCommentDone = true, () => chompKeep = true);
  let ws = " ";
  if (keyComment || vsb || vcb) {
    ws = vsb ? "\n" : "";
    if (vcb) {
      const cs = commentString(vcb);
      ws += `
${indentComment(cs, ctx.indent)}`;
    }
    if (valueStr === "" && !ctx.inFlow) {
      if (ws === "\n" && valueComment)
        ws = "\n\n";
    } else {
      ws += `
${ctx.indent}`;
    }
  } else if (!explicitKey && isCollection(value)) {
    const vs0 = valueStr[0];
    const nl0 = valueStr.indexOf("\n");
    const hasNewline = nl0 !== -1;
    const flow = ctx.inFlow ?? value.flow ?? value.items.length === 0;
    if (hasNewline || !flow) {
      let hasPropsLine = false;
      if (hasNewline && (vs0 === "&" || vs0 === "!")) {
        let sp0 = valueStr.indexOf(" ");
        if (vs0 === "&" && sp0 !== -1 && sp0 < nl0 && valueStr[sp0 + 1] === "!") {
          sp0 = valueStr.indexOf(" ", sp0 + 1);
        }
        if (sp0 === -1 || nl0 < sp0)
          hasPropsLine = true;
      }
      if (!hasPropsLine)
        ws = `
${ctx.indent}`;
    }
  } else if (valueStr === "" || valueStr[0] === "\n") {
    ws = "";
  }
  str2 += ws + valueStr;
  if (ctx.inFlow) {
    if (valueCommentDone && onComment)
      onComment();
  } else if (valueComment && !valueCommentDone) {
    str2 += lineComment(str2, ctx.indent, commentString(valueComment));
  } else if (chompKeep && onChompKeep) {
    onChompKeep();
  }
  return str2;
}

// node_modules/yaml/browser/dist/log.js
function warn(logLevel, warning) {
  if (logLevel === "debug" || logLevel === "warn") {
    console.warn(warning);
  }
}

// node_modules/yaml/browser/dist/schema/yaml-1.1/merge.js
var MERGE_KEY = "<<";
var merge = {
  identify: (value) => value === MERGE_KEY || typeof value === "symbol" && value.description === MERGE_KEY,
  default: "key",
  tag: "tag:yaml.org,2002:merge",
  test: /^<<$/,
  resolve: () => Object.assign(new Scalar(Symbol(MERGE_KEY)), {
    addToJSMap: addMergeToJSMap
  }),
  stringify: () => MERGE_KEY
};
var isMergeKey = (ctx, key) => (merge.identify(key) || isScalar(key) && (!key.type || key.type === Scalar.PLAIN) && merge.identify(key.value)) && ctx?.doc.schema.tags.some((tag) => tag.tag === merge.tag && tag.default);
function addMergeToJSMap(ctx, map2, value) {
  const source = resolveAliasValue(ctx, value);
  if (isSeq(source))
    for (const it of source.items)
      mergeValue(ctx, map2, it);
  else if (Array.isArray(source))
    for (const it of source)
      mergeValue(ctx, map2, it);
  else
    mergeValue(ctx, map2, source);
}
function mergeValue(ctx, map2, value) {
  const source = resolveAliasValue(ctx, value);
  if (!isMap(source))
    throw new Error("Merge sources must be maps or map aliases");
  const srcMap = source.toJSON(null, ctx, Map);
  for (const [key, value2] of srcMap) {
    if (map2 instanceof Map) {
      if (!map2.has(key))
        map2.set(key, value2);
    } else if (map2 instanceof Set) {
      map2.add(key);
    } else if (!Object.prototype.hasOwnProperty.call(map2, key)) {
      Object.defineProperty(map2, key, {
        value: value2,
        writable: true,
        enumerable: true,
        configurable: true
      });
    }
  }
  return map2;
}
function resolveAliasValue(ctx, value) {
  return ctx && isAlias(value) ? value.resolve(ctx.doc, ctx) : value;
}

// node_modules/yaml/browser/dist/nodes/addPairToJSMap.js
function addPairToJSMap(ctx, map2, { key, value }) {
  if (isNode(key) && key.addToJSMap)
    key.addToJSMap(ctx, map2, value);
  else if (isMergeKey(ctx, key))
    addMergeToJSMap(ctx, map2, value);
  else {
    const jsKey = toJS(key, "", ctx);
    if (map2 instanceof Map) {
      map2.set(jsKey, toJS(value, jsKey, ctx));
    } else if (map2 instanceof Set) {
      map2.add(jsKey);
    } else {
      const stringKey = stringifyKey(key, jsKey, ctx);
      const jsValue = toJS(value, stringKey, ctx);
      if (stringKey in map2)
        Object.defineProperty(map2, stringKey, {
          value: jsValue,
          writable: true,
          enumerable: true,
          configurable: true
        });
      else
        map2[stringKey] = jsValue;
    }
  }
  return map2;
}
function stringifyKey(key, jsKey, ctx) {
  if (jsKey === null)
    return "";
  if (typeof jsKey !== "object")
    return String(jsKey);
  if (isNode(key) && ctx?.doc) {
    const strCtx = createStringifyContext(ctx.doc, {});
    strCtx.anchors = /* @__PURE__ */ new Set();
    for (const node of ctx.anchors.keys())
      strCtx.anchors.add(node.anchor);
    strCtx.inFlow = true;
    strCtx.inStringifyKey = true;
    const strKey = key.toString(strCtx);
    if (!ctx.mapKeyWarned) {
      let jsonStr = JSON.stringify(strKey);
      if (jsonStr.length > 40)
        jsonStr = jsonStr.substring(0, 36) + '..."';
      warn(ctx.doc.options.logLevel, `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`);
      ctx.mapKeyWarned = true;
    }
    return strKey;
  }
  return JSON.stringify(jsKey);
}

// node_modules/yaml/browser/dist/nodes/Pair.js
function createPair(key, value, ctx) {
  const k = createNode(key, void 0, ctx);
  const v = createNode(value, void 0, ctx);
  return new Pair(k, v);
}
var Pair = class _Pair {
  constructor(key, value = null) {
    Object.defineProperty(this, NODE_TYPE, { value: PAIR });
    this.key = key;
    this.value = value;
  }
  clone(schema4) {
    let { key, value } = this;
    if (isNode(key))
      key = key.clone(schema4);
    if (isNode(value))
      value = value.clone(schema4);
    return new _Pair(key, value);
  }
  toJSON(_, ctx) {
    const pair = ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
    return addPairToJSMap(ctx, pair, this);
  }
  toString(ctx, onComment, onChompKeep) {
    return ctx?.doc ? stringifyPair(this, ctx, onComment, onChompKeep) : JSON.stringify(this);
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyCollection.js
function stringifyCollection(collection, ctx, options) {
  const flow = ctx.inFlow ?? collection.flow;
  const stringify4 = flow ? stringifyFlowCollection : stringifyBlockCollection;
  return stringify4(collection, ctx, options);
}
function stringifyBlockCollection({ comment, items }, ctx, { blockItemPrefix, flowChars, itemIndent, onChompKeep, onComment }) {
  const { indent, options: { commentString } } = ctx;
  const itemCtx = Object.assign({}, ctx, { indent: itemIndent, type: null });
  let chompKeep = false;
  const lines = [];
  for (let i = 0; i < items.length; ++i) {
    const item = items[i];
    let comment2 = null;
    if (isNode(item)) {
      if (!chompKeep && item.spaceBefore)
        lines.push("");
      addCommentBefore(ctx, lines, item.commentBefore, chompKeep);
      if (item.comment)
        comment2 = item.comment;
    } else if (isPair(item)) {
      const ik = isNode(item.key) ? item.key : null;
      if (ik) {
        if (!chompKeep && ik.spaceBefore)
          lines.push("");
        addCommentBefore(ctx, lines, ik.commentBefore, chompKeep);
      }
    }
    chompKeep = false;
    let str3 = stringify(item, itemCtx, () => comment2 = null, () => chompKeep = true);
    if (comment2)
      str3 += lineComment(str3, itemIndent, commentString(comment2));
    if (chompKeep && comment2)
      chompKeep = false;
    lines.push(blockItemPrefix + str3);
  }
  let str2;
  if (lines.length === 0) {
    str2 = flowChars.start + flowChars.end;
  } else {
    str2 = lines[0];
    for (let i = 1; i < lines.length; ++i) {
      const line = lines[i];
      str2 += line ? `
${indent}${line}` : "\n";
    }
  }
  if (comment) {
    str2 += "\n" + indentComment(commentString(comment), indent);
    if (onComment)
      onComment();
  } else if (chompKeep && onChompKeep)
    onChompKeep();
  return str2;
}
function stringifyFlowCollection({ items }, ctx, { flowChars, itemIndent }) {
  const { indent, indentStep, flowCollectionPadding: fcPadding, options: { commentString } } = ctx;
  itemIndent += indentStep;
  const itemCtx = Object.assign({}, ctx, {
    indent: itemIndent,
    inFlow: true,
    type: null
  });
  let reqNewline = false;
  let linesAtValue = 0;
  const lines = [];
  for (let i = 0; i < items.length; ++i) {
    const item = items[i];
    let comment = null;
    if (isNode(item)) {
      if (item.spaceBefore)
        lines.push("");
      addCommentBefore(ctx, lines, item.commentBefore, false);
      if (item.comment)
        comment = item.comment;
    } else if (isPair(item)) {
      const ik = isNode(item.key) ? item.key : null;
      if (ik) {
        if (ik.spaceBefore)
          lines.push("");
        addCommentBefore(ctx, lines, ik.commentBefore, false);
        if (ik.comment)
          reqNewline = true;
      }
      const iv = isNode(item.value) ? item.value : null;
      if (iv) {
        if (iv.comment)
          comment = iv.comment;
        if (iv.commentBefore)
          reqNewline = true;
      } else if (item.value == null && ik?.comment) {
        comment = ik.comment;
      }
    }
    if (comment)
      reqNewline = true;
    let str2 = stringify(item, itemCtx, () => comment = null);
    reqNewline || (reqNewline = lines.length > linesAtValue || str2.includes("\n"));
    if (i < items.length - 1) {
      str2 += ",";
    } else if (ctx.options.trailingComma) {
      if (ctx.options.lineWidth > 0) {
        reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str2.length + 2) > ctx.options.lineWidth);
      }
      if (reqNewline) {
        str2 += ",";
      }
    }
    if (comment)
      str2 += lineComment(str2, itemIndent, commentString(comment));
    lines.push(str2);
    linesAtValue = lines.length;
  }
  const { start, end } = flowChars;
  if (lines.length === 0) {
    return start + end;
  } else {
    if (!reqNewline) {
      const len = lines.reduce((sum, line) => sum + line.length + 2, 2);
      reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth;
    }
    if (reqNewline) {
      let str2 = start;
      for (const line of lines)
        str2 += line ? `
${indentStep}${indent}${line}` : "\n";
      return `${str2}
${indent}${end}`;
    } else {
      return `${start}${fcPadding}${lines.join(" ")}${fcPadding}${end}`;
    }
  }
}
function addCommentBefore({ indent, options: { commentString } }, lines, comment, chompKeep) {
  if (comment && chompKeep)
    comment = comment.replace(/^\n+/, "");
  if (comment) {
    const ic = indentComment(commentString(comment), indent);
    lines.push(ic.trimStart());
  }
}

// node_modules/yaml/browser/dist/nodes/YAMLMap.js
function findPair(items, key) {
  const k = isScalar(key) ? key.value : key;
  for (const it of items) {
    if (isPair(it)) {
      if (it.key === key || it.key === k)
        return it;
      if (isScalar(it.key) && it.key.value === k)
        return it;
    }
  }
  return void 0;
}
var YAMLMap = class extends Collection {
  static get tagName() {
    return "tag:yaml.org,2002:map";
  }
  constructor(schema4) {
    super(MAP, schema4);
    this.items = [];
  }
  /**
   * A generic collection parsing method that can be extended
   * to other node classes that inherit from YAMLMap
   */
  static from(schema4, obj, ctx) {
    const { keepUndefined, replacer } = ctx;
    const map2 = new this(schema4);
    const add = (key, value) => {
      if (typeof replacer === "function")
        value = replacer.call(obj, key, value);
      else if (Array.isArray(replacer) && !replacer.includes(key))
        return;
      if (value !== void 0 || keepUndefined)
        map2.items.push(createPair(key, value, ctx));
    };
    if (obj instanceof Map) {
      for (const [key, value] of obj)
        add(key, value);
    } else if (obj && typeof obj === "object") {
      for (const key of Object.keys(obj))
        add(key, obj[key]);
    }
    if (typeof schema4.sortMapEntries === "function") {
      map2.items.sort(schema4.sortMapEntries);
    }
    return map2;
  }
  /**
   * Adds a value to the collection.
   *
   * @param overwrite - If not set `true`, using a key that is already in the
   *   collection will throw. Otherwise, overwrites the previous value.
   */
  add(pair, overwrite) {
    let _pair;
    if (isPair(pair))
      _pair = pair;
    else if (!pair || typeof pair !== "object" || !("key" in pair)) {
      _pair = new Pair(pair, pair?.value);
    } else
      _pair = new Pair(pair.key, pair.value);
    const prev = findPair(this.items, _pair.key);
    const sortEntries = this.schema?.sortMapEntries;
    if (prev) {
      if (!overwrite)
        throw new Error(`Key ${_pair.key} already set`);
      if (isScalar(prev.value) && isScalarValue(_pair.value))
        prev.value.value = _pair.value;
      else
        prev.value = _pair.value;
    } else if (sortEntries) {
      const i = this.items.findIndex((item) => sortEntries(_pair, item) < 0);
      if (i === -1)
        this.items.push(_pair);
      else
        this.items.splice(i, 0, _pair);
    } else {
      this.items.push(_pair);
    }
  }
  delete(key) {
    const it = findPair(this.items, key);
    if (!it)
      return false;
    const del = this.items.splice(this.items.indexOf(it), 1);
    return del.length > 0;
  }
  get(key, keepScalar) {
    const it = findPair(this.items, key);
    const node = it?.value;
    return (!keepScalar && isScalar(node) ? node.value : node) ?? void 0;
  }
  has(key) {
    return !!findPair(this.items, key);
  }
  set(key, value) {
    this.add(new Pair(key, value), true);
  }
  /**
   * @param ctx - Conversion context, originally set in Document#toJS()
   * @param {Class} Type - If set, forces the returned collection type
   * @returns Instance of Type, Map, or Object
   */
  toJSON(_, ctx, Type) {
    const map2 = Type ? new Type() : ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
    if (ctx?.onCreate)
      ctx.onCreate(map2);
    for (const item of this.items)
      addPairToJSMap(ctx, map2, item);
    return map2;
  }
  toString(ctx, onComment, onChompKeep) {
    if (!ctx)
      return JSON.stringify(this);
    for (const item of this.items) {
      if (!isPair(item))
        throw new Error(`Map items must all be pairs; found ${JSON.stringify(item)} instead`);
    }
    if (!ctx.allNullValues && this.hasAllNullValues(false))
      ctx = Object.assign({}, ctx, { allNullValues: true });
    return stringifyCollection(this, ctx, {
      blockItemPrefix: "",
      flowChars: { start: "{", end: "}" },
      itemIndent: ctx.indent || "",
      onChompKeep,
      onComment
    });
  }
};

// node_modules/yaml/browser/dist/schema/common/map.js
var map = {
  collection: "map",
  default: true,
  nodeClass: YAMLMap,
  tag: "tag:yaml.org,2002:map",
  resolve(map2, onError) {
    if (!isMap(map2))
      onError("Expected a mapping for this tag");
    return map2;
  },
  createNode: (schema4, obj, ctx) => YAMLMap.from(schema4, obj, ctx)
};

// node_modules/yaml/browser/dist/nodes/YAMLSeq.js
var YAMLSeq = class extends Collection {
  static get tagName() {
    return "tag:yaml.org,2002:seq";
  }
  constructor(schema4) {
    super(SEQ, schema4);
    this.items = [];
  }
  add(value) {
    this.items.push(value);
  }
  /**
   * Removes a value from the collection.
   *
   * `key` must contain a representation of an integer for this to succeed.
   * It may be wrapped in a `Scalar`.
   *
   * @returns `true` if the item was found and removed.
   */
  delete(key) {
    const idx = asItemIndex(key);
    if (typeof idx !== "number")
      return false;
    const del = this.items.splice(idx, 1);
    return del.length > 0;
  }
  get(key, keepScalar) {
    const idx = asItemIndex(key);
    if (typeof idx !== "number")
      return void 0;
    const it = this.items[idx];
    return !keepScalar && isScalar(it) ? it.value : it;
  }
  /**
   * Checks if the collection includes a value with the key `key`.
   *
   * `key` must contain a representation of an integer for this to succeed.
   * It may be wrapped in a `Scalar`.
   */
  has(key) {
    const idx = asItemIndex(key);
    return typeof idx === "number" && idx < this.items.length;
  }
  /**
   * Sets a value in this collection. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   *
   * If `key` does not contain a representation of an integer, this will throw.
   * It may be wrapped in a `Scalar`.
   */
  set(key, value) {
    const idx = asItemIndex(key);
    if (typeof idx !== "number")
      throw new Error(`Expected a valid index, not ${key}.`);
    const prev = this.items[idx];
    if (isScalar(prev) && isScalarValue(value))
      prev.value = value;
    else
      this.items[idx] = value;
  }
  toJSON(_, ctx) {
    const seq2 = [];
    if (ctx?.onCreate)
      ctx.onCreate(seq2);
    let i = 0;
    for (const item of this.items)
      seq2.push(toJS(item, String(i++), ctx));
    return seq2;
  }
  toString(ctx, onComment, onChompKeep) {
    if (!ctx)
      return JSON.stringify(this);
    return stringifyCollection(this, ctx, {
      blockItemPrefix: "- ",
      flowChars: { start: "[", end: "]" },
      itemIndent: (ctx.indent || "") + "  ",
      onChompKeep,
      onComment
    });
  }
  static from(schema4, obj, ctx) {
    const { replacer } = ctx;
    const seq2 = new this(schema4);
    if (obj && Symbol.iterator in Object(obj)) {
      let i = 0;
      for (let it of obj) {
        if (typeof replacer === "function") {
          const key = obj instanceof Set ? it : String(i++);
          it = replacer.call(obj, key, it);
        }
        seq2.items.push(createNode(it, void 0, ctx));
      }
    }
    return seq2;
  }
};
function asItemIndex(key) {
  let idx = isScalar(key) ? key.value : key;
  if (idx && typeof idx === "string")
    idx = Number(idx);
  return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
}

// node_modules/yaml/browser/dist/schema/common/seq.js
var seq = {
  collection: "seq",
  default: true,
  nodeClass: YAMLSeq,
  tag: "tag:yaml.org,2002:seq",
  resolve(seq2, onError) {
    if (!isSeq(seq2))
      onError("Expected a sequence for this tag");
    return seq2;
  },
  createNode: (schema4, obj, ctx) => YAMLSeq.from(schema4, obj, ctx)
};

// node_modules/yaml/browser/dist/schema/common/string.js
var string = {
  identify: (value) => typeof value === "string",
  default: true,
  tag: "tag:yaml.org,2002:str",
  resolve: (str2) => str2,
  stringify(item, ctx, onComment, onChompKeep) {
    ctx = Object.assign({ actualString: true }, ctx);
    return stringifyString(item, ctx, onComment, onChompKeep);
  }
};

// node_modules/yaml/browser/dist/schema/common/null.js
var nullTag = {
  identify: (value) => value == null,
  createNode: () => new Scalar(null),
  default: true,
  tag: "tag:yaml.org,2002:null",
  test: /^(?:~|[Nn]ull|NULL)?$/,
  resolve: () => new Scalar(null),
  stringify: ({ source }, ctx) => typeof source === "string" && nullTag.test.test(source) ? source : ctx.options.nullStr
};

// node_modules/yaml/browser/dist/schema/core/bool.js
var boolTag = {
  identify: (value) => typeof value === "boolean",
  default: true,
  tag: "tag:yaml.org,2002:bool",
  test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
  resolve: (str2) => new Scalar(str2[0] === "t" || str2[0] === "T"),
  stringify({ source, value }, ctx) {
    if (source && boolTag.test.test(source)) {
      const sv = source[0] === "t" || source[0] === "T";
      if (value === sv)
        return source;
    }
    return value ? ctx.options.trueStr : ctx.options.falseStr;
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyNumber.js
function stringifyNumber({ format: format2, minFractionDigits, tag, value }) {
  if (typeof value === "bigint")
    return String(value);
  const num = typeof value === "number" ? value : Number(value);
  if (!isFinite(num))
    return isNaN(num) ? ".nan" : num < 0 ? "-.inf" : ".inf";
  let n = Object.is(value, -0) ? "-0" : JSON.stringify(value);
  if (!format2 && minFractionDigits && (!tag || tag === "tag:yaml.org,2002:float") && /^-?\d/.test(n) && !n.includes("e")) {
    let i = n.indexOf(".");
    if (i < 0) {
      i = n.length;
      n += ".";
    }
    let d = minFractionDigits - (n.length - i - 1);
    while (d-- > 0)
      n += "0";
  }
  return n;
}

// node_modules/yaml/browser/dist/schema/core/float.js
var floatNaN = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
  resolve: (str2) => str2.slice(-3).toLowerCase() === "nan" ? NaN : str2[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
  stringify: stringifyNumber
};
var floatExp = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  format: "EXP",
  test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
  resolve: (str2) => parseFloat(str2),
  stringify(node) {
    const num = Number(node.value);
    return isFinite(num) ? num.toExponential() : stringifyNumber(node);
  }
};
var float = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/,
  resolve(str2) {
    const node = new Scalar(parseFloat(str2));
    const dot = str2.indexOf(".");
    if (dot !== -1 && str2[str2.length - 1] === "0")
      node.minFractionDigits = str2.length - dot - 1;
    return node;
  },
  stringify: stringifyNumber
};

// node_modules/yaml/browser/dist/schema/core/int.js
var intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
var intResolve = (str2, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str2) : parseInt(str2.substring(offset), radix);
function intStringify(node, radix, prefix) {
  const { value } = node;
  if (intIdentify(value) && value >= 0)
    return prefix + value.toString(radix);
  return stringifyNumber(node);
}
var intOct = {
  identify: (value) => intIdentify(value) && value >= 0,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "OCT",
  test: /^0o[0-7]+$/,
  resolve: (str2, _onError, opt) => intResolve(str2, 2, 8, opt),
  stringify: (node) => intStringify(node, 8, "0o")
};
var int = {
  identify: intIdentify,
  default: true,
  tag: "tag:yaml.org,2002:int",
  test: /^[-+]?[0-9]+$/,
  resolve: (str2, _onError, opt) => intResolve(str2, 0, 10, opt),
  stringify: stringifyNumber
};
var intHex = {
  identify: (value) => intIdentify(value) && value >= 0,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "HEX",
  test: /^0x[0-9a-fA-F]+$/,
  resolve: (str2, _onError, opt) => intResolve(str2, 2, 16, opt),
  stringify: (node) => intStringify(node, 16, "0x")
};

// node_modules/yaml/browser/dist/schema/core/schema.js
var schema = [
  map,
  seq,
  string,
  nullTag,
  boolTag,
  intOct,
  int,
  intHex,
  floatNaN,
  floatExp,
  float
];

// node_modules/yaml/browser/dist/schema/json/schema.js
function intIdentify2(value) {
  return typeof value === "bigint" || Number.isInteger(value);
}
var stringifyJSON = ({ value }) => JSON.stringify(value);
var jsonScalars = [
  {
    identify: (value) => typeof value === "string",
    default: true,
    tag: "tag:yaml.org,2002:str",
    resolve: (str2) => str2,
    stringify: stringifyJSON
  },
  {
    identify: (value) => value == null,
    createNode: () => new Scalar(null),
    default: true,
    tag: "tag:yaml.org,2002:null",
    test: /^null$/,
    resolve: () => null,
    stringify: stringifyJSON
  },
  {
    identify: (value) => typeof value === "boolean",
    default: true,
    tag: "tag:yaml.org,2002:bool",
    test: /^true$|^false$/,
    resolve: (str2) => str2 === "true",
    stringify: stringifyJSON
  },
  {
    identify: intIdentify2,
    default: true,
    tag: "tag:yaml.org,2002:int",
    test: /^-?(?:0|[1-9][0-9]*)$/,
    resolve: (str2, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str2) : parseInt(str2, 10),
    stringify: ({ value }) => intIdentify2(value) ? value.toString() : JSON.stringify(value)
  },
  {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
    resolve: (str2) => parseFloat(str2),
    stringify: stringifyJSON
  }
];
var jsonError = {
  default: true,
  tag: "",
  test: /^/,
  resolve(str2, onError) {
    onError(`Unresolved plain scalar ${JSON.stringify(str2)}`);
    return str2;
  }
};
var schema2 = [map, seq].concat(jsonScalars, jsonError);

// node_modules/yaml/browser/dist/schema/yaml-1.1/binary.js
var binary = {
  identify: (value) => value instanceof Uint8Array,
  // Buffer inherits from Uint8Array
  default: false,
  tag: "tag:yaml.org,2002:binary",
  /**
   * Returns a Buffer in node and an Uint8Array in browsers
   *
   * To use the resulting buffer as an image, you'll want to do something like:
   *
   *   const blob = new Blob([buffer], { type: 'image/jpeg' })
   *   document.querySelector('#photo').src = URL.createObjectURL(blob)
   */
  resolve(src, onError) {
    if (typeof atob === "function") {
      const str2 = atob(src.replace(/[\n\r]/g, ""));
      const buffer = new Uint8Array(str2.length);
      for (let i = 0; i < str2.length; ++i)
        buffer[i] = str2.charCodeAt(i);
      return buffer;
    } else {
      onError("This environment does not support reading binary tags; either Buffer or atob is required");
      return src;
    }
  },
  stringify({ comment, type, value }, ctx, onComment, onChompKeep) {
    if (!value)
      return "";
    const buf = value;
    let str2;
    if (typeof btoa === "function") {
      let s = "";
      for (let i = 0; i < buf.length; ++i)
        s += String.fromCharCode(buf[i]);
      str2 = btoa(s);
    } else {
      throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
    }
    type ?? (type = Scalar.BLOCK_LITERAL);
    if (type !== Scalar.QUOTE_DOUBLE) {
      const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
      const n = Math.ceil(str2.length / lineWidth);
      const lines = new Array(n);
      for (let i = 0, o = 0; i < n; ++i, o += lineWidth) {
        lines[i] = str2.substr(o, lineWidth);
      }
      str2 = lines.join(type === Scalar.BLOCK_LITERAL ? "\n" : " ");
    }
    return stringifyString({ comment, type, value: str2 }, ctx, onComment, onChompKeep);
  }
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/pairs.js
function resolvePairs(seq2, onError) {
  if (isSeq(seq2)) {
    for (let i = 0; i < seq2.items.length; ++i) {
      let item = seq2.items[i];
      if (isPair(item))
        continue;
      else if (isMap(item)) {
        if (item.items.length > 1)
          onError("Each pair must have its own sequence indicator");
        const pair = item.items[0] || new Pair(new Scalar(null));
        if (item.commentBefore)
          pair.key.commentBefore = pair.key.commentBefore ? `${item.commentBefore}
${pair.key.commentBefore}` : item.commentBefore;
        if (item.comment) {
          const cn = pair.value ?? pair.key;
          cn.comment = cn.comment ? `${item.comment}
${cn.comment}` : item.comment;
        }
        item = pair;
      }
      seq2.items[i] = isPair(item) ? item : new Pair(item);
    }
  } else
    onError("Expected a sequence for this tag");
  return seq2;
}
function createPairs(schema4, iterable, ctx) {
  const { replacer } = ctx;
  const pairs2 = new YAMLSeq(schema4);
  pairs2.tag = "tag:yaml.org,2002:pairs";
  let i = 0;
  if (iterable && Symbol.iterator in Object(iterable))
    for (let it of iterable) {
      if (typeof replacer === "function")
        it = replacer.call(iterable, String(i++), it);
      let key, value;
      if (Array.isArray(it)) {
        if (it.length === 2) {
          key = it[0];
          value = it[1];
        } else
          throw new TypeError(`Expected [key, value] tuple: ${it}`);
      } else if (it && it instanceof Object) {
        const keys = Object.keys(it);
        if (keys.length === 1) {
          key = keys[0];
          value = it[key];
        } else {
          throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
        }
      } else {
        key = it;
      }
      pairs2.items.push(createPair(key, value, ctx));
    }
  return pairs2;
}
var pairs = {
  collection: "seq",
  default: false,
  tag: "tag:yaml.org,2002:pairs",
  resolve: resolvePairs,
  createNode: createPairs
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/omap.js
var YAMLOMap = class _YAMLOMap extends YAMLSeq {
  constructor() {
    super();
    this.add = YAMLMap.prototype.add.bind(this);
    this.delete = YAMLMap.prototype.delete.bind(this);
    this.get = YAMLMap.prototype.get.bind(this);
    this.has = YAMLMap.prototype.has.bind(this);
    this.set = YAMLMap.prototype.set.bind(this);
    this.tag = _YAMLOMap.tag;
  }
  /**
   * If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
   * but TypeScript won't allow widening the signature of a child method.
   */
  toJSON(_, ctx) {
    if (!ctx)
      return super.toJSON(_);
    const map2 = /* @__PURE__ */ new Map();
    if (ctx?.onCreate)
      ctx.onCreate(map2);
    for (const pair of this.items) {
      let key, value;
      if (isPair(pair)) {
        key = toJS(pair.key, "", ctx);
        value = toJS(pair.value, key, ctx);
      } else {
        key = toJS(pair, "", ctx);
      }
      if (map2.has(key))
        throw new Error("Ordered maps must not include duplicate keys");
      map2.set(key, value);
    }
    return map2;
  }
  static from(schema4, iterable, ctx) {
    const pairs2 = createPairs(schema4, iterable, ctx);
    const omap2 = new this();
    omap2.items = pairs2.items;
    return omap2;
  }
};
YAMLOMap.tag = "tag:yaml.org,2002:omap";
var omap = {
  collection: "seq",
  identify: (value) => value instanceof Map,
  nodeClass: YAMLOMap,
  default: false,
  tag: "tag:yaml.org,2002:omap",
  resolve(seq2, onError) {
    const pairs2 = resolvePairs(seq2, onError);
    const seenKeys = [];
    for (const { key } of pairs2.items) {
      if (isScalar(key)) {
        if (seenKeys.includes(key.value)) {
          onError(`Ordered maps must not include duplicate keys: ${key.value}`);
        } else {
          seenKeys.push(key.value);
        }
      }
    }
    return Object.assign(new YAMLOMap(), pairs2);
  },
  createNode: (schema4, iterable, ctx) => YAMLOMap.from(schema4, iterable, ctx)
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/bool.js
function boolStringify({ value, source }, ctx) {
  const boolObj = value ? trueTag : falseTag;
  if (source && boolObj.test.test(source))
    return source;
  return value ? ctx.options.trueStr : ctx.options.falseStr;
}
var trueTag = {
  identify: (value) => value === true,
  default: true,
  tag: "tag:yaml.org,2002:bool",
  test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
  resolve: () => new Scalar(true),
  stringify: boolStringify
};
var falseTag = {
  identify: (value) => value === false,
  default: true,
  tag: "tag:yaml.org,2002:bool",
  test: /^(?:N|n|[Nn]o|NO|[Ff]alse|FALSE|[Oo]ff|OFF)$/,
  resolve: () => new Scalar(false),
  stringify: boolStringify
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/float.js
var floatNaN2 = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
  resolve: (str2) => str2.slice(-3).toLowerCase() === "nan" ? NaN : str2[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
  stringify: stringifyNumber
};
var floatExp2 = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  format: "EXP",
  test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
  resolve: (str2) => parseFloat(str2.replace(/_/g, "")),
  stringify(node) {
    const num = Number(node.value);
    return isFinite(num) ? num.toExponential() : stringifyNumber(node);
  }
};
var float2 = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*$/,
  resolve(str2) {
    const node = new Scalar(parseFloat(str2.replace(/_/g, "")));
    const dot = str2.indexOf(".");
    if (dot !== -1) {
      const f = str2.substring(dot + 1).replace(/_/g, "");
      if (f[f.length - 1] === "0")
        node.minFractionDigits = f.length;
    }
    return node;
  },
  stringify: stringifyNumber
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/int.js
var intIdentify3 = (value) => typeof value === "bigint" || Number.isInteger(value);
function intResolve2(str2, offset, radix, { intAsBigInt }) {
  const sign = str2[0];
  if (sign === "-" || sign === "+")
    offset += 1;
  str2 = str2.substring(offset).replace(/_/g, "");
  if (intAsBigInt) {
    switch (radix) {
      case 2:
        str2 = `0b${str2}`;
        break;
      case 8:
        str2 = `0o${str2}`;
        break;
      case 16:
        str2 = `0x${str2}`;
        break;
    }
    const n2 = BigInt(str2);
    return sign === "-" ? BigInt(-1) * n2 : n2;
  }
  const n = parseInt(str2, radix);
  return sign === "-" ? -1 * n : n;
}
function intStringify2(node, radix, prefix) {
  const { value } = node;
  if (intIdentify3(value)) {
    const str2 = value.toString(radix);
    return value < 0 ? "-" + prefix + str2.substr(1) : prefix + str2;
  }
  return stringifyNumber(node);
}
var intBin = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "BIN",
  test: /^[-+]?0b[0-1_]+$/,
  resolve: (str2, _onError, opt) => intResolve2(str2, 2, 2, opt),
  stringify: (node) => intStringify2(node, 2, "0b")
};
var intOct2 = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "OCT",
  test: /^[-+]?0[0-7_]+$/,
  resolve: (str2, _onError, opt) => intResolve2(str2, 1, 8, opt),
  stringify: (node) => intStringify2(node, 8, "0")
};
var int2 = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  test: /^[-+]?[0-9][0-9_]*$/,
  resolve: (str2, _onError, opt) => intResolve2(str2, 0, 10, opt),
  stringify: stringifyNumber
};
var intHex2 = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "HEX",
  test: /^[-+]?0x[0-9a-fA-F_]+$/,
  resolve: (str2, _onError, opt) => intResolve2(str2, 2, 16, opt),
  stringify: (node) => intStringify2(node, 16, "0x")
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/set.js
var YAMLSet = class _YAMLSet extends YAMLMap {
  constructor(schema4) {
    super(schema4);
    this.tag = _YAMLSet.tag;
  }
  add(key) {
    let pair;
    if (isPair(key))
      pair = key;
    else if (key && typeof key === "object" && "key" in key && "value" in key && key.value === null)
      pair = new Pair(key.key, null);
    else
      pair = new Pair(key, null);
    const prev = findPair(this.items, pair.key);
    if (!prev)
      this.items.push(pair);
  }
  /**
   * If `keepPair` is `true`, returns the Pair matching `key`.
   * Otherwise, returns the value of that Pair's key.
   */
  get(key, keepPair) {
    const pair = findPair(this.items, key);
    return !keepPair && isPair(pair) ? isScalar(pair.key) ? pair.key.value : pair.key : pair;
  }
  set(key, value) {
    if (typeof value !== "boolean")
      throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
    const prev = findPair(this.items, key);
    if (prev && !value) {
      this.items.splice(this.items.indexOf(prev), 1);
    } else if (!prev && value) {
      this.items.push(new Pair(key));
    }
  }
  toJSON(_, ctx) {
    return super.toJSON(_, ctx, Set);
  }
  toString(ctx, onComment, onChompKeep) {
    if (!ctx)
      return JSON.stringify(this);
    if (this.hasAllNullValues(true))
      return super.toString(Object.assign({}, ctx, { allNullValues: true }), onComment, onChompKeep);
    else
      throw new Error("Set items must all have null values");
  }
  static from(schema4, iterable, ctx) {
    const { replacer } = ctx;
    const set2 = new this(schema4);
    if (iterable && Symbol.iterator in Object(iterable))
      for (let value of iterable) {
        if (typeof replacer === "function")
          value = replacer.call(iterable, value, value);
        set2.items.push(createPair(value, null, ctx));
      }
    return set2;
  }
};
YAMLSet.tag = "tag:yaml.org,2002:set";
var set = {
  collection: "map",
  identify: (value) => value instanceof Set,
  nodeClass: YAMLSet,
  default: false,
  tag: "tag:yaml.org,2002:set",
  createNode: (schema4, iterable, ctx) => YAMLSet.from(schema4, iterable, ctx),
  resolve(map2, onError) {
    if (isMap(map2)) {
      if (map2.hasAllNullValues(true))
        return Object.assign(new YAMLSet(), map2);
      else
        onError("Set items must all have null values");
    } else
      onError("Expected a mapping for this tag");
    return map2;
  }
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/timestamp.js
function parseSexagesimal(str2, asBigInt) {
  const sign = str2[0];
  const parts = sign === "-" || sign === "+" ? str2.substring(1) : str2;
  const num = (n) => asBigInt ? BigInt(n) : Number(n);
  const res = parts.replace(/_/g, "").split(":").reduce((res2, p) => res2 * num(60) + num(p), num(0));
  return sign === "-" ? num(-1) * res : res;
}
function stringifySexagesimal(node) {
  let { value } = node;
  let num = (n) => n;
  if (typeof value === "bigint")
    num = (n) => BigInt(n);
  else if (isNaN(value) || !isFinite(value))
    return stringifyNumber(node);
  let sign = "";
  if (value < 0) {
    sign = "-";
    value *= num(-1);
  }
  const _60 = num(60);
  const parts = [value % _60];
  if (value < 60) {
    parts.unshift(0);
  } else {
    value = (value - parts[0]) / _60;
    parts.unshift(value % _60);
    if (value >= 60) {
      value = (value - parts[0]) / _60;
      parts.unshift(value);
    }
  }
  return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
}
var intTime = {
  identify: (value) => typeof value === "bigint" || Number.isInteger(value),
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "TIME",
  test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
  resolve: (str2, _onError, { intAsBigInt }) => parseSexagesimal(str2, intAsBigInt),
  stringify: stringifySexagesimal
};
var floatTime = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  format: "TIME",
  test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
  resolve: (str2) => parseSexagesimal(str2, false),
  stringify: stringifySexagesimal
};
var timestamp = {
  identify: (value) => value instanceof Date,
  default: true,
  tag: "tag:yaml.org,2002:timestamp",
  // If the time zone is omitted, the timestamp is assumed to be specified in UTC. The time part
  // may be omitted altogether, resulting in a date format. In such a case, the time part is
  // assumed to be 00:00:00Z (start of day, UTC).
  test: RegExp("^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?:(?:t|T|[ \\t]+)([0-9]{1,2}):([0-9]{1,2}):([0-9]{1,2}(\\.[0-9]+)?)(?:[ \\t]*(Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?$"),
  resolve(str2) {
    const match = str2.match(timestamp.test);
    if (!match)
      throw new Error("!!timestamp expects a date, starting with yyyy-mm-dd");
    const [, year, month, day, hour, minute, second] = match.map(Number);
    const millisec = match[7] ? Number((match[7] + "00").substr(1, 3)) : 0;
    let date2 = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0, millisec);
    const tz = match[8];
    if (tz && tz !== "Z") {
      let d = parseSexagesimal(tz, false);
      if (Math.abs(d) < 30)
        d *= 60;
      date2 -= 6e4 * d;
    }
    return new Date(date2);
  },
  stringify: ({ value }) => value?.toISOString().replace(/(T00:00:00)?\.000Z$/, "") ?? ""
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/schema.js
var schema3 = [
  map,
  seq,
  string,
  nullTag,
  trueTag,
  falseTag,
  intBin,
  intOct2,
  int2,
  intHex2,
  floatNaN2,
  floatExp2,
  float2,
  binary,
  merge,
  omap,
  pairs,
  set,
  intTime,
  floatTime,
  timestamp
];

// node_modules/yaml/browser/dist/schema/tags.js
var schemas = /* @__PURE__ */ new Map([
  ["core", schema],
  ["failsafe", [map, seq, string]],
  ["json", schema2],
  ["yaml11", schema3],
  ["yaml-1.1", schema3]
]);
var tagsByName = {
  binary,
  bool: boolTag,
  float,
  floatExp,
  floatNaN,
  floatTime,
  int,
  intHex,
  intOct,
  intTime,
  map,
  merge,
  null: nullTag,
  omap,
  pairs,
  seq,
  set,
  timestamp
};
var coreKnownTags = {
  "tag:yaml.org,2002:binary": binary,
  "tag:yaml.org,2002:merge": merge,
  "tag:yaml.org,2002:omap": omap,
  "tag:yaml.org,2002:pairs": pairs,
  "tag:yaml.org,2002:set": set,
  "tag:yaml.org,2002:timestamp": timestamp
};
function getTags(customTags, schemaName, addMergeTag) {
  const schemaTags = schemas.get(schemaName);
  if (schemaTags && !customTags) {
    return addMergeTag && !schemaTags.includes(merge) ? schemaTags.concat(merge) : schemaTags.slice();
  }
  let tags = schemaTags;
  if (!tags) {
    if (Array.isArray(customTags))
      tags = [];
    else {
      const keys = Array.from(schemas.keys()).filter((key) => key !== "yaml11").map((key) => JSON.stringify(key)).join(", ");
      throw new Error(`Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`);
    }
  }
  if (Array.isArray(customTags)) {
    for (const tag of customTags)
      tags = tags.concat(tag);
  } else if (typeof customTags === "function") {
    tags = customTags(tags.slice());
  }
  if (addMergeTag)
    tags = tags.concat(merge);
  return tags.reduce((tags2, tag) => {
    const tagObj = typeof tag === "string" ? tagsByName[tag] : tag;
    if (!tagObj) {
      const tagName = JSON.stringify(tag);
      const keys = Object.keys(tagsByName).map((key) => JSON.stringify(key)).join(", ");
      throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`);
    }
    if (!tags2.includes(tagObj))
      tags2.push(tagObj);
    return tags2;
  }, []);
}

// node_modules/yaml/browser/dist/schema/Schema.js
var sortMapEntriesByKey = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
var Schema = class _Schema {
  constructor({ compat, customTags, merge: merge2, resolveKnownTags, schema: schema4, sortMapEntries, toStringDefaults }) {
    this.compat = Array.isArray(compat) ? getTags(compat, "compat") : compat ? getTags(null, compat) : null;
    this.name = typeof schema4 === "string" && schema4 || "core";
    this.knownTags = resolveKnownTags ? coreKnownTags : {};
    this.tags = getTags(customTags, this.name, merge2);
    this.toStringOptions = toStringDefaults ?? null;
    Object.defineProperty(this, MAP, { value: map });
    Object.defineProperty(this, SCALAR, { value: string });
    Object.defineProperty(this, SEQ, { value: seq });
    this.sortMapEntries = typeof sortMapEntries === "function" ? sortMapEntries : sortMapEntries === true ? sortMapEntriesByKey : null;
  }
  clone() {
    const copy = Object.create(_Schema.prototype, Object.getOwnPropertyDescriptors(this));
    copy.tags = this.tags.slice();
    return copy;
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyDocument.js
function stringifyDocument(doc, options) {
  const lines = [];
  let hasDirectives = options.directives === true;
  if (options.directives !== false && doc.directives) {
    const dir = doc.directives.toString(doc);
    if (dir) {
      lines.push(dir);
      hasDirectives = true;
    } else if (doc.directives.docStart)
      hasDirectives = true;
  }
  if (hasDirectives)
    lines.push("---");
  const ctx = createStringifyContext(doc, options);
  const { commentString } = ctx.options;
  if (doc.commentBefore) {
    if (lines.length !== 1)
      lines.unshift("");
    const cs = commentString(doc.commentBefore);
    lines.unshift(indentComment(cs, ""));
  }
  let chompKeep = false;
  let contentComment = null;
  if (doc.contents) {
    if (isNode(doc.contents)) {
      if (doc.contents.spaceBefore && hasDirectives)
        lines.push("");
      if (doc.contents.commentBefore) {
        const cs = commentString(doc.contents.commentBefore);
        lines.push(indentComment(cs, ""));
      }
      ctx.forceBlockIndent = !!doc.comment;
      contentComment = doc.contents.comment;
    }
    const onChompKeep = contentComment ? void 0 : () => chompKeep = true;
    let body = stringify(doc.contents, ctx, () => contentComment = null, onChompKeep);
    if (contentComment)
      body += lineComment(body, "", commentString(contentComment));
    if ((body[0] === "|" || body[0] === ">") && lines[lines.length - 1] === "---") {
      lines[lines.length - 1] = `--- ${body}`;
    } else
      lines.push(body);
  } else {
    lines.push(stringify(doc.contents, ctx));
  }
  if (doc.directives?.docEnd) {
    if (doc.comment) {
      const cs = commentString(doc.comment);
      if (cs.includes("\n")) {
        lines.push("...");
        lines.push(indentComment(cs, ""));
      } else {
        lines.push(`... ${cs}`);
      }
    } else {
      lines.push("...");
    }
  } else {
    let dc = doc.comment;
    if (dc && chompKeep)
      dc = dc.replace(/^\n+/, "");
    if (dc) {
      if ((!chompKeep || contentComment) && lines[lines.length - 1] !== "")
        lines.push("");
      lines.push(indentComment(commentString(dc), ""));
    }
  }
  return lines.join("\n") + "\n";
}

// node_modules/yaml/browser/dist/doc/Document.js
var Document = class _Document {
  constructor(value, replacer, options) {
    this.commentBefore = null;
    this.comment = null;
    this.errors = [];
    this.warnings = [];
    Object.defineProperty(this, NODE_TYPE, { value: DOC });
    let _replacer = null;
    if (typeof replacer === "function" || Array.isArray(replacer)) {
      _replacer = replacer;
    } else if (options === void 0 && replacer) {
      options = replacer;
      replacer = void 0;
    }
    const opt = Object.assign({
      intAsBigInt: false,
      keepSourceTokens: false,
      logLevel: "warn",
      prettyErrors: true,
      strict: true,
      stringKeys: false,
      uniqueKeys: true,
      version: "1.2"
    }, options);
    this.options = opt;
    let { version } = opt;
    if (options?._directives) {
      this.directives = options._directives.atDocument();
      if (this.directives.yaml.explicit)
        version = this.directives.yaml.version;
    } else
      this.directives = new Directives({ version });
    this.setSchema(version, options);
    this.contents = value === void 0 ? null : this.createNode(value, _replacer, options);
  }
  /**
   * Create a deep copy of this Document and its contents.
   *
   * Custom Node values that inherit from `Object` still refer to their original instances.
   */
  clone() {
    const copy = Object.create(_Document.prototype, {
      [NODE_TYPE]: { value: DOC }
    });
    copy.commentBefore = this.commentBefore;
    copy.comment = this.comment;
    copy.errors = this.errors.slice();
    copy.warnings = this.warnings.slice();
    copy.options = Object.assign({}, this.options);
    if (this.directives)
      copy.directives = this.directives.clone();
    copy.schema = this.schema.clone();
    copy.contents = isNode(this.contents) ? this.contents.clone(copy.schema) : this.contents;
    if (this.range)
      copy.range = this.range.slice();
    return copy;
  }
  /** Adds a value to the document. */
  add(value) {
    if (assertCollection(this.contents))
      this.contents.add(value);
  }
  /** Adds a value to the document. */
  addIn(path, value) {
    if (assertCollection(this.contents))
      this.contents.addIn(path, value);
  }
  /**
   * Create a new `Alias` node, ensuring that the target `node` has the required anchor.
   *
   * If `node` already has an anchor, `name` is ignored.
   * Otherwise, the `node.anchor` value will be set to `name`,
   * or if an anchor with that name is already present in the document,
   * `name` will be used as a prefix for a new unique anchor.
   * If `name` is undefined, the generated anchor will use 'a' as a prefix.
   */
  createAlias(node, name) {
    if (!node.anchor) {
      const prev = anchorNames(this);
      node.anchor = // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      !name || prev.has(name) ? findNewAnchor(name || "a", prev) : name;
    }
    return new Alias(node.anchor);
  }
  createNode(value, replacer, options) {
    let _replacer = void 0;
    if (typeof replacer === "function") {
      value = replacer.call({ "": value }, "", value);
      _replacer = replacer;
    } else if (Array.isArray(replacer)) {
      const keyToStr = (v) => typeof v === "number" || v instanceof String || v instanceof Number;
      const asStr = replacer.filter(keyToStr).map(String);
      if (asStr.length > 0)
        replacer = replacer.concat(asStr);
      _replacer = replacer;
    } else if (options === void 0 && replacer) {
      options = replacer;
      replacer = void 0;
    }
    const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options ?? {};
    const { onAnchor, setAnchors, sourceObjects } = createNodeAnchors(
      this,
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      anchorPrefix || "a"
    );
    const ctx = {
      aliasDuplicateObjects: aliasDuplicateObjects ?? true,
      keepUndefined: keepUndefined ?? false,
      onAnchor,
      onTagObj,
      replacer: _replacer,
      schema: this.schema,
      sourceObjects
    };
    const node = createNode(value, tag, ctx);
    if (flow && isCollection(node))
      node.flow = true;
    setAnchors();
    return node;
  }
  /**
   * Convert a key and a value into a `Pair` using the current schema,
   * recursively wrapping all values as `Scalar` or `Collection` nodes.
   */
  createPair(key, value, options = {}) {
    const k = this.createNode(key, null, options);
    const v = this.createNode(value, null, options);
    return new Pair(k, v);
  }
  /**
   * Removes a value from the document.
   * @returns `true` if the item was found and removed.
   */
  delete(key) {
    return assertCollection(this.contents) ? this.contents.delete(key) : false;
  }
  /**
   * Removes a value from the document.
   * @returns `true` if the item was found and removed.
   */
  deleteIn(path) {
    if (isEmptyPath(path)) {
      if (this.contents == null)
        return false;
      this.contents = null;
      return true;
    }
    return assertCollection(this.contents) ? this.contents.deleteIn(path) : false;
  }
  /**
   * Returns item at `key`, or `undefined` if not found. By default unwraps
   * scalar values from their surrounding node; to disable set `keepScalar` to
   * `true` (collections are always returned intact).
   */
  get(key, keepScalar) {
    return isCollection(this.contents) ? this.contents.get(key, keepScalar) : void 0;
  }
  /**
   * Returns item at `path`, or `undefined` if not found. By default unwraps
   * scalar values from their surrounding node; to disable set `keepScalar` to
   * `true` (collections are always returned intact).
   */
  getIn(path, keepScalar) {
    if (isEmptyPath(path))
      return !keepScalar && isScalar(this.contents) ? this.contents.value : this.contents;
    return isCollection(this.contents) ? this.contents.getIn(path, keepScalar) : void 0;
  }
  /**
   * Checks if the document includes a value with the key `key`.
   */
  has(key) {
    return isCollection(this.contents) ? this.contents.has(key) : false;
  }
  /**
   * Checks if the document includes a value at `path`.
   */
  hasIn(path) {
    if (isEmptyPath(path))
      return this.contents !== void 0;
    return isCollection(this.contents) ? this.contents.hasIn(path) : false;
  }
  /**
   * Sets a value in this document. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   */
  set(key, value) {
    if (this.contents == null) {
      this.contents = collectionFromPath(this.schema, [key], value);
    } else if (assertCollection(this.contents)) {
      this.contents.set(key, value);
    }
  }
  /**
   * Sets a value in this document. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   */
  setIn(path, value) {
    if (isEmptyPath(path)) {
      this.contents = value;
    } else if (this.contents == null) {
      this.contents = collectionFromPath(this.schema, Array.from(path), value);
    } else if (assertCollection(this.contents)) {
      this.contents.setIn(path, value);
    }
  }
  /**
   * Change the YAML version and schema used by the document.
   * A `null` version disables support for directives, explicit tags, anchors, and aliases.
   * It also requires the `schema` option to be given as a `Schema` instance value.
   *
   * Overrides all previously set schema options.
   */
  setSchema(version, options = {}) {
    if (typeof version === "number")
      version = String(version);
    let opt;
    switch (version) {
      case "1.1":
        if (this.directives)
          this.directives.yaml.version = "1.1";
        else
          this.directives = new Directives({ version: "1.1" });
        opt = { resolveKnownTags: false, schema: "yaml-1.1" };
        break;
      case "1.2":
      case "next":
        if (this.directives)
          this.directives.yaml.version = version;
        else
          this.directives = new Directives({ version });
        opt = { resolveKnownTags: true, schema: "core" };
        break;
      case null:
        if (this.directives)
          delete this.directives;
        opt = null;
        break;
      default: {
        const sv = JSON.stringify(version);
        throw new Error(`Expected '1.1', '1.2' or null as first argument, but found: ${sv}`);
      }
    }
    if (options.schema instanceof Object)
      this.schema = options.schema;
    else if (opt)
      this.schema = new Schema(Object.assign(opt, options));
    else
      throw new Error(`With a null YAML version, the { schema: Schema } option is required`);
  }
  // json & jsonArg are only used from toJSON()
  toJS({ json, jsonArg, mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
    const ctx = {
      anchors: /* @__PURE__ */ new Map(),
      doc: this,
      keep: !json,
      mapAsMap: mapAsMap === true,
      mapKeyWarned: false,
      maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
    };
    const res = toJS(this.contents, jsonArg ?? "", ctx);
    if (typeof onAnchor === "function")
      for (const { count, res: res2 } of ctx.anchors.values())
        onAnchor(res2, count);
    return typeof reviver === "function" ? applyReviver(reviver, { "": res }, "", res) : res;
  }
  /**
   * A JSON representation of the document `contents`.
   *
   * @param jsonArg Used by `JSON.stringify` to indicate the array index or
   *   property name.
   */
  toJSON(jsonArg, onAnchor) {
    return this.toJS({ json: true, jsonArg, mapAsMap: false, onAnchor });
  }
  /** A YAML representation of the document. */
  toString(options = {}) {
    if (this.errors.length > 0)
      throw new Error("Document with errors cannot be stringified");
    if ("indent" in options && (!Number.isInteger(options.indent) || Number(options.indent) <= 0)) {
      const s = JSON.stringify(options.indent);
      throw new Error(`"indent" option must be a positive integer, not ${s}`);
    }
    return stringifyDocument(this, options);
  }
};
function assertCollection(contents) {
  if (isCollection(contents))
    return true;
  throw new Error("Expected a YAML collection as document contents");
}

// node_modules/yaml/browser/dist/errors.js
var YAMLError = class extends Error {
  constructor(name, pos, code, message) {
    super();
    this.name = name;
    this.code = code;
    this.message = message;
    this.pos = pos;
  }
};
var YAMLParseError = class extends YAMLError {
  constructor(pos, code, message) {
    super("YAMLParseError", pos, code, message);
  }
};
var YAMLWarning = class extends YAMLError {
  constructor(pos, code, message) {
    super("YAMLWarning", pos, code, message);
  }
};
var prettifyError = (src, lc) => (error) => {
  if (error.pos[0] === -1)
    return;
  error.linePos = error.pos.map((pos) => lc.linePos(pos));
  const { line, col } = error.linePos[0];
  error.message += ` at line ${line}, column ${col}`;
  let ci = col - 1;
  let lineStr = src.substring(lc.lineStarts[line - 1], lc.lineStarts[line]).replace(/[\n\r]+$/, "");
  if (ci >= 60 && lineStr.length > 80) {
    const trimStart = Math.min(ci - 39, lineStr.length - 79);
    lineStr = "\u2026" + lineStr.substring(trimStart);
    ci -= trimStart - 1;
  }
  if (lineStr.length > 80)
    lineStr = lineStr.substring(0, 79) + "\u2026";
  if (line > 1 && /^ *$/.test(lineStr.substring(0, ci))) {
    let prev = src.substring(lc.lineStarts[line - 2], lc.lineStarts[line - 1]);
    if (prev.length > 80)
      prev = prev.substring(0, 79) + "\u2026\n";
    lineStr = prev + lineStr;
  }
  if (/[^ ]/.test(lineStr)) {
    let count = 1;
    const end = error.linePos[1];
    if (end?.line === line && end.col > col) {
      count = Math.max(1, Math.min(end.col - col, 80 - ci));
    }
    const pointer = " ".repeat(ci) + "^".repeat(count);
    error.message += `:

${lineStr}
${pointer}
`;
  }
};

// node_modules/yaml/browser/dist/compose/resolve-props.js
function resolveProps(tokens, { flow, indicator, next, offset, onError, parentIndent, startOnNewline }) {
  let spaceBefore = false;
  let atNewline = startOnNewline;
  let hasSpace = startOnNewline;
  let comment = "";
  let commentSep = "";
  let hasNewline = false;
  let reqSpace = false;
  let tab = null;
  let anchor = null;
  let tag = null;
  let newlineAfterProp = null;
  let comma = null;
  let found = null;
  let start = null;
  for (const token of tokens) {
    if (reqSpace) {
      if (token.type !== "space" && token.type !== "newline" && token.type !== "comma")
        onError(token.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
      reqSpace = false;
    }
    if (tab) {
      if (atNewline && token.type !== "comment" && token.type !== "newline") {
        onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
      }
      tab = null;
    }
    switch (token.type) {
      case "space":
        if (!flow && (indicator !== "doc-start" || next?.type !== "flow-collection") && token.source.includes("	")) {
          tab = token;
        }
        hasSpace = true;
        break;
      case "comment": {
        if (!hasSpace)
          onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
        const cb = token.source.substring(1) || " ";
        if (!comment)
          comment = cb;
        else
          comment += commentSep + cb;
        commentSep = "";
        atNewline = false;
        break;
      }
      case "newline":
        if (atNewline) {
          if (comment)
            comment += token.source;
          else if (!found || indicator !== "seq-item-ind")
            spaceBefore = true;
        } else
          commentSep += token.source;
        atNewline = true;
        hasNewline = true;
        if (anchor || tag)
          newlineAfterProp = token;
        hasSpace = true;
        break;
      case "anchor":
        if (anchor)
          onError(token, "MULTIPLE_ANCHORS", "A node can have at most one anchor");
        if (token.source.endsWith(":"))
          onError(token.offset + token.source.length - 1, "BAD_ALIAS", "Anchor ending in : is ambiguous", true);
        anchor = token;
        start ?? (start = token.offset);
        atNewline = false;
        hasSpace = false;
        reqSpace = true;
        break;
      case "tag": {
        if (tag)
          onError(token, "MULTIPLE_TAGS", "A node can have at most one tag");
        tag = token;
        start ?? (start = token.offset);
        atNewline = false;
        hasSpace = false;
        reqSpace = true;
        break;
      }
      case indicator:
        if (anchor || tag)
          onError(token, "BAD_PROP_ORDER", `Anchors and tags must be after the ${token.source} indicator`);
        if (found)
          onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.source} in ${flow ?? "collection"}`);
        found = token;
        atNewline = indicator === "seq-item-ind" || indicator === "explicit-key-ind";
        hasSpace = false;
        break;
      case "comma":
        if (flow) {
          if (comma)
            onError(token, "UNEXPECTED_TOKEN", `Unexpected , in ${flow}`);
          comma = token;
          atNewline = false;
          hasSpace = false;
          break;
        }
      // else fallthrough
      default:
        onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.type} token`);
        atNewline = false;
        hasSpace = false;
    }
  }
  const last2 = tokens[tokens.length - 1];
  const end = last2 ? last2.offset + last2.source.length : offset;
  if (reqSpace && next && next.type !== "space" && next.type !== "newline" && next.type !== "comma" && (next.type !== "scalar" || next.source !== "")) {
    onError(next.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
  }
  if (tab && (atNewline && tab.indent <= parentIndent || next?.type === "block-map" || next?.type === "block-seq"))
    onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
  return {
    comma,
    found,
    spaceBefore,
    comment,
    hasNewline,
    anchor,
    tag,
    newlineAfterProp,
    end,
    start: start ?? end
  };
}

// node_modules/yaml/browser/dist/compose/util-contains-newline.js
function containsNewline(key) {
  if (!key)
    return null;
  switch (key.type) {
    case "alias":
    case "scalar":
    case "double-quoted-scalar":
    case "single-quoted-scalar":
      if (key.source.includes("\n"))
        return true;
      if (key.end) {
        for (const st of key.end)
          if (st.type === "newline")
            return true;
      }
      return false;
    case "flow-collection":
      for (const it of key.items) {
        for (const st of it.start)
          if (st.type === "newline")
            return true;
        if (it.sep) {
          for (const st of it.sep)
            if (st.type === "newline")
              return true;
        }
        if (containsNewline(it.key) || containsNewline(it.value))
          return true;
      }
      return false;
    default:
      return true;
  }
}

// node_modules/yaml/browser/dist/compose/util-flow-indent-check.js
function flowIndentCheck(indent, fc, onError) {
  if (fc?.type === "flow-collection") {
    const end = fc.end[0];
    if (end.indent === indent && (end.source === "]" || end.source === "}") && containsNewline(fc)) {
      const msg = "Flow end indicator should be more indented than parent";
      onError(end, "BAD_INDENT", msg, true);
    }
  }
}

// node_modules/yaml/browser/dist/compose/util-map-includes.js
function mapIncludes(ctx, items, search) {
  const { uniqueKeys } = ctx.options;
  if (uniqueKeys === false)
    return false;
  const isEqual = typeof uniqueKeys === "function" ? uniqueKeys : (a, b) => a === b || isScalar(a) && isScalar(b) && a.value === b.value;
  return items.some((pair) => isEqual(pair.key, search));
}

// node_modules/yaml/browser/dist/compose/resolve-block-map.js
var startColMsg = "All mapping items must start at the same column";
function resolveBlockMap({ composeNode: composeNode2, composeEmptyNode: composeEmptyNode2 }, ctx, bm, onError, tag) {
  const NodeClass = tag?.nodeClass ?? YAMLMap;
  const map2 = new NodeClass(ctx.schema);
  if (ctx.atRoot)
    ctx.atRoot = false;
  let offset = bm.offset;
  let commentEnd = null;
  for (const collItem of bm.items) {
    const { start, key, sep, value } = collItem;
    const keyProps = resolveProps(start, {
      indicator: "explicit-key-ind",
      next: key ?? sep?.[0],
      offset,
      onError,
      parentIndent: bm.indent,
      startOnNewline: true
    });
    const implicitKey = !keyProps.found;
    if (implicitKey) {
      if (key) {
        if (key.type === "block-seq")
          onError(offset, "BLOCK_AS_IMPLICIT_KEY", "A block sequence may not be used as an implicit map key");
        else if ("indent" in key && key.indent !== bm.indent)
          onError(offset, "BAD_INDENT", startColMsg);
      }
      if (!keyProps.anchor && !keyProps.tag && !sep) {
        commentEnd = keyProps.end;
        if (keyProps.comment) {
          if (map2.comment)
            map2.comment += "\n" + keyProps.comment;
          else
            map2.comment = keyProps.comment;
        }
        continue;
      }
      if (keyProps.newlineAfterProp || containsNewline(key)) {
        onError(key ?? start[start.length - 1], "MULTILINE_IMPLICIT_KEY", "Implicit keys need to be on a single line");
      }
    } else if (keyProps.found?.indent !== bm.indent) {
      onError(offset, "BAD_INDENT", startColMsg);
    }
    ctx.atKey = true;
    const keyStart = keyProps.end;
    const keyNode = key ? composeNode2(ctx, key, keyProps, onError) : composeEmptyNode2(ctx, keyStart, start, null, keyProps, onError);
    if (ctx.schema.compat)
      flowIndentCheck(bm.indent, key, onError);
    ctx.atKey = false;
    if (mapIncludes(ctx, map2.items, keyNode))
      onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
    const valueProps = resolveProps(sep ?? [], {
      indicator: "map-value-ind",
      next: value,
      offset: keyNode.range[2],
      onError,
      parentIndent: bm.indent,
      startOnNewline: !key || key.type === "block-scalar"
    });
    offset = valueProps.end;
    if (valueProps.found) {
      if (implicitKey) {
        if (value?.type === "block-map" && !valueProps.hasNewline)
          onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
        if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024)
          onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
      }
      const valueNode = value ? composeNode2(ctx, value, valueProps, onError) : composeEmptyNode2(ctx, offset, sep, null, valueProps, onError);
      if (ctx.schema.compat)
        flowIndentCheck(bm.indent, value, onError);
      offset = valueNode.range[2];
      const pair = new Pair(keyNode, valueNode);
      if (ctx.options.keepSourceTokens)
        pair.srcToken = collItem;
      map2.items.push(pair);
    } else {
      if (implicitKey)
        onError(keyNode.range, "MISSING_CHAR", "Implicit map keys need to be followed by map values");
      if (valueProps.comment) {
        if (keyNode.comment)
          keyNode.comment += "\n" + valueProps.comment;
        else
          keyNode.comment = valueProps.comment;
      }
      const pair = new Pair(keyNode);
      if (ctx.options.keepSourceTokens)
        pair.srcToken = collItem;
      map2.items.push(pair);
    }
  }
  if (commentEnd && commentEnd < offset)
    onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
  map2.range = [bm.offset, offset, commentEnd ?? offset];
  return map2;
}

// node_modules/yaml/browser/dist/compose/resolve-block-seq.js
function resolveBlockSeq({ composeNode: composeNode2, composeEmptyNode: composeEmptyNode2 }, ctx, bs, onError, tag) {
  const NodeClass = tag?.nodeClass ?? YAMLSeq;
  const seq2 = new NodeClass(ctx.schema);
  if (ctx.atRoot)
    ctx.atRoot = false;
  if (ctx.atKey)
    ctx.atKey = false;
  let offset = bs.offset;
  let commentEnd = null;
  for (const { start, value } of bs.items) {
    const props = resolveProps(start, {
      indicator: "seq-item-ind",
      next: value,
      offset,
      onError,
      parentIndent: bs.indent,
      startOnNewline: true
    });
    if (!props.found) {
      if (props.anchor || props.tag || value) {
        if (value?.type === "block-seq")
          onError(props.end, "BAD_INDENT", "All sequence items must start at the same column");
        else
          onError(offset, "MISSING_CHAR", "Sequence item without - indicator");
      } else {
        commentEnd = props.end;
        if (props.comment)
          seq2.comment = props.comment;
        continue;
      }
    }
    const node = value ? composeNode2(ctx, value, props, onError) : composeEmptyNode2(ctx, props.end, start, null, props, onError);
    if (ctx.schema.compat)
      flowIndentCheck(bs.indent, value, onError);
    offset = node.range[2];
    seq2.items.push(node);
  }
  seq2.range = [bs.offset, offset, commentEnd ?? offset];
  return seq2;
}

// node_modules/yaml/browser/dist/compose/resolve-end.js
function resolveEnd(end, offset, reqSpace, onError) {
  let comment = "";
  if (end) {
    let hasSpace = false;
    let sep = "";
    for (const token of end) {
      const { source, type } = token;
      switch (type) {
        case "space":
          hasSpace = true;
          break;
        case "comment": {
          if (reqSpace && !hasSpace)
            onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
          const cb = source.substring(1) || " ";
          if (!comment)
            comment = cb;
          else
            comment += sep + cb;
          sep = "";
          break;
        }
        case "newline":
          if (comment)
            sep += source;
          hasSpace = true;
          break;
        default:
          onError(token, "UNEXPECTED_TOKEN", `Unexpected ${type} at node end`);
      }
      offset += source.length;
    }
  }
  return { comment, offset };
}

// node_modules/yaml/browser/dist/compose/resolve-flow-collection.js
var blockMsg = "Block collections are not allowed within flow collections";
var isBlock = (token) => token && (token.type === "block-map" || token.type === "block-seq");
function resolveFlowCollection({ composeNode: composeNode2, composeEmptyNode: composeEmptyNode2 }, ctx, fc, onError, tag) {
  const isMap2 = fc.start.source === "{";
  const fcName = isMap2 ? "flow map" : "flow sequence";
  const NodeClass = tag?.nodeClass ?? (isMap2 ? YAMLMap : YAMLSeq);
  const coll = new NodeClass(ctx.schema);
  coll.flow = true;
  const atRoot = ctx.atRoot;
  if (atRoot)
    ctx.atRoot = false;
  if (ctx.atKey)
    ctx.atKey = false;
  let offset = fc.offset + fc.start.source.length;
  for (let i = 0; i < fc.items.length; ++i) {
    const collItem = fc.items[i];
    const { start, key, sep, value } = collItem;
    const props = resolveProps(start, {
      flow: fcName,
      indicator: "explicit-key-ind",
      next: key ?? sep?.[0],
      offset,
      onError,
      parentIndent: fc.indent,
      startOnNewline: false
    });
    if (!props.found) {
      if (!props.anchor && !props.tag && !sep && !value) {
        if (i === 0 && props.comma)
          onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
        else if (i < fc.items.length - 1)
          onError(props.start, "UNEXPECTED_TOKEN", `Unexpected empty item in ${fcName}`);
        if (props.comment) {
          if (coll.comment)
            coll.comment += "\n" + props.comment;
          else
            coll.comment = props.comment;
        }
        offset = props.end;
        continue;
      }
      if (!isMap2 && ctx.options.strict && containsNewline(key))
        onError(
          key,
          // checked by containsNewline()
          "MULTILINE_IMPLICIT_KEY",
          "Implicit keys of flow sequence pairs need to be on a single line"
        );
    }
    if (i === 0) {
      if (props.comma)
        onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
    } else {
      if (!props.comma)
        onError(props.start, "MISSING_CHAR", `Missing , between ${fcName} items`);
      if (props.comment) {
        let prevItemComment = "";
        loop: for (const st of start) {
          switch (st.type) {
            case "comma":
            case "space":
              break;
            case "comment":
              prevItemComment = st.source.substring(1);
              break loop;
            default:
              break loop;
          }
        }
        if (prevItemComment) {
          let prev = coll.items[coll.items.length - 1];
          if (isPair(prev))
            prev = prev.value ?? prev.key;
          if (prev.comment)
            prev.comment += "\n" + prevItemComment;
          else
            prev.comment = prevItemComment;
          props.comment = props.comment.substring(prevItemComment.length + 1);
        }
      }
    }
    if (!isMap2 && !sep && !props.found) {
      const valueNode = value ? composeNode2(ctx, value, props, onError) : composeEmptyNode2(ctx, props.end, sep, null, props, onError);
      coll.items.push(valueNode);
      offset = valueNode.range[2];
      if (isBlock(value))
        onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
    } else {
      ctx.atKey = true;
      const keyStart = props.end;
      const keyNode = key ? composeNode2(ctx, key, props, onError) : composeEmptyNode2(ctx, keyStart, start, null, props, onError);
      if (isBlock(key))
        onError(keyNode.range, "BLOCK_IN_FLOW", blockMsg);
      ctx.atKey = false;
      const valueProps = resolveProps(sep ?? [], {
        flow: fcName,
        indicator: "map-value-ind",
        next: value,
        offset: keyNode.range[2],
        onError,
        parentIndent: fc.indent,
        startOnNewline: false
      });
      if (valueProps.found) {
        if (!isMap2 && !props.found && ctx.options.strict) {
          if (sep)
            for (const st of sep) {
              if (st === valueProps.found)
                break;
              if (st.type === "newline") {
                onError(st, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
                break;
              }
            }
          if (props.start < valueProps.found.offset - 1024)
            onError(valueProps.found, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit flow sequence key");
        }
      } else if (value) {
        if ("source" in value && value.source?.[0] === ":")
          onError(value, "MISSING_CHAR", `Missing space after : in ${fcName}`);
        else
          onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
      }
      const valueNode = value ? composeNode2(ctx, value, valueProps, onError) : valueProps.found ? composeEmptyNode2(ctx, valueProps.end, sep, null, valueProps, onError) : null;
      if (valueNode) {
        if (isBlock(value))
          onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
      } else if (valueProps.comment) {
        if (keyNode.comment)
          keyNode.comment += "\n" + valueProps.comment;
        else
          keyNode.comment = valueProps.comment;
      }
      const pair = new Pair(keyNode, valueNode);
      if (ctx.options.keepSourceTokens)
        pair.srcToken = collItem;
      if (isMap2) {
        const map2 = coll;
        if (mapIncludes(ctx, map2.items, keyNode))
          onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
        map2.items.push(pair);
      } else {
        const map2 = new YAMLMap(ctx.schema);
        map2.flow = true;
        map2.items.push(pair);
        const endRange = (valueNode ?? keyNode).range;
        map2.range = [keyNode.range[0], endRange[1], endRange[2]];
        coll.items.push(map2);
      }
      offset = valueNode ? valueNode.range[2] : valueProps.end;
    }
  }
  const expectedEnd = isMap2 ? "}" : "]";
  const [ce, ...ee] = fc.end;
  let cePos = offset;
  if (ce?.source === expectedEnd)
    cePos = ce.offset + ce.source.length;
  else {
    const name = fcName[0].toUpperCase() + fcName.substring(1);
    const msg = atRoot ? `${name} must end with a ${expectedEnd}` : `${name} in block collection must be sufficiently indented and end with a ${expectedEnd}`;
    onError(offset, atRoot ? "MISSING_CHAR" : "BAD_INDENT", msg);
    if (ce && ce.source.length !== 1)
      ee.unshift(ce);
  }
  if (ee.length > 0) {
    const end = resolveEnd(ee, cePos, ctx.options.strict, onError);
    if (end.comment) {
      if (coll.comment)
        coll.comment += "\n" + end.comment;
      else
        coll.comment = end.comment;
    }
    coll.range = [fc.offset, cePos, end.offset];
  } else {
    coll.range = [fc.offset, cePos, cePos];
  }
  return coll;
}

// node_modules/yaml/browser/dist/compose/compose-collection.js
function resolveCollection(CN2, ctx, token, onError, tagName, tag) {
  const coll = token.type === "block-map" ? resolveBlockMap(CN2, ctx, token, onError, tag) : token.type === "block-seq" ? resolveBlockSeq(CN2, ctx, token, onError, tag) : resolveFlowCollection(CN2, ctx, token, onError, tag);
  const Coll = coll.constructor;
  if (tagName === "!" || tagName === Coll.tagName) {
    coll.tag = Coll.tagName;
    return coll;
  }
  if (tagName)
    coll.tag = tagName;
  return coll;
}
function composeCollection(CN2, ctx, token, props, onError) {
  const tagToken = props.tag;
  const tagName = !tagToken ? null : ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg));
  if (token.type === "block-seq") {
    const { anchor, newlineAfterProp: nl } = props;
    const lastProp = anchor && tagToken ? anchor.offset > tagToken.offset ? anchor : tagToken : anchor ?? tagToken;
    if (lastProp && (!nl || nl.offset < lastProp.offset)) {
      const message = "Missing newline after block sequence props";
      onError(lastProp, "MISSING_CHAR", message);
    }
  }
  const expType = token.type === "block-map" ? "map" : token.type === "block-seq" ? "seq" : token.start.source === "{" ? "map" : "seq";
  if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap.tagName && expType === "map" || tagName === YAMLSeq.tagName && expType === "seq") {
    return resolveCollection(CN2, ctx, token, onError, tagName);
  }
  let tag = ctx.schema.tags.find((t) => t.tag === tagName && t.collection === expType);
  if (!tag) {
    const kt = ctx.schema.knownTags[tagName];
    if (kt?.collection === expType) {
      ctx.schema.tags.push(Object.assign({}, kt, { default: false }));
      tag = kt;
    } else {
      if (kt) {
        onError(tagToken, "BAD_COLLECTION_TYPE", `${kt.tag} used for ${expType} collection, but expects ${kt.collection ?? "scalar"}`, true);
      } else {
        onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, true);
      }
      return resolveCollection(CN2, ctx, token, onError, tagName);
    }
  }
  const coll = resolveCollection(CN2, ctx, token, onError, tagName, tag);
  const res = tag.resolve?.(coll, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg), ctx.options) ?? coll;
  const node = isNode(res) ? res : new Scalar(res);
  node.range = coll.range;
  node.tag = tagName;
  if (tag?.format)
    node.format = tag.format;
  return node;
}

// node_modules/yaml/browser/dist/compose/resolve-block-scalar.js
function resolveBlockScalar(ctx, scalar, onError) {
  const start = scalar.offset;
  const header = parseBlockScalarHeader(scalar, ctx.options.strict, onError);
  if (!header)
    return { value: "", type: null, comment: "", range: [start, start, start] };
  const type = header.mode === ">" ? Scalar.BLOCK_FOLDED : Scalar.BLOCK_LITERAL;
  const lines = scalar.source ? splitLines(scalar.source) : [];
  let chompStart = lines.length;
  for (let i = lines.length - 1; i >= 0; --i) {
    const content = lines[i][1];
    if (content === "" || content === "\r")
      chompStart = i;
    else
      break;
  }
  if (chompStart === 0) {
    const value2 = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
    let end2 = start + header.length;
    if (scalar.source)
      end2 += scalar.source.length;
    return { value: value2, type, comment: header.comment, range: [start, end2, end2] };
  }
  let trimIndent = scalar.indent + header.indent;
  let offset = scalar.offset + header.length;
  let contentStart = 0;
  for (let i = 0; i < chompStart; ++i) {
    const [indent, content] = lines[i];
    if (content === "" || content === "\r") {
      if (header.indent === 0 && indent.length > trimIndent)
        trimIndent = indent.length;
    } else {
      if (indent.length < trimIndent) {
        const message = "Block scalars with more-indented leading empty lines must use an explicit indentation indicator";
        onError(offset + indent.length, "MISSING_CHAR", message);
      }
      if (header.indent === 0)
        trimIndent = indent.length;
      contentStart = i;
      if (trimIndent === 0 && !ctx.atRoot) {
        const message = "Block scalar values in collections must be indented";
        onError(offset, "BAD_INDENT", message);
      }
      break;
    }
    offset += indent.length + content.length + 1;
  }
  for (let i = lines.length - 1; i >= chompStart; --i) {
    if (lines[i][0].length > trimIndent)
      chompStart = i + 1;
  }
  let value = "";
  let sep = "";
  let prevMoreIndented = false;
  for (let i = 0; i < contentStart; ++i)
    value += lines[i][0].slice(trimIndent) + "\n";
  for (let i = contentStart; i < chompStart; ++i) {
    let [indent, content] = lines[i];
    offset += indent.length + content.length + 1;
    const crlf = content[content.length - 1] === "\r";
    if (crlf)
      content = content.slice(0, -1);
    if (content && indent.length < trimIndent) {
      const src = header.indent ? "explicit indentation indicator" : "first line";
      const message = `Block scalar lines must not be less indented than their ${src}`;
      onError(offset - content.length - (crlf ? 2 : 1), "BAD_INDENT", message);
      indent = "";
    }
    if (type === Scalar.BLOCK_LITERAL) {
      value += sep + indent.slice(trimIndent) + content;
      sep = "\n";
    } else if (indent.length > trimIndent || content[0] === "	") {
      if (sep === " ")
        sep = "\n";
      else if (!prevMoreIndented && sep === "\n")
        sep = "\n\n";
      value += sep + indent.slice(trimIndent) + content;
      sep = "\n";
      prevMoreIndented = true;
    } else if (content === "") {
      if (sep === "\n")
        value += "\n";
      else
        sep = "\n";
    } else {
      value += sep + content;
      sep = " ";
      prevMoreIndented = false;
    }
  }
  switch (header.chomp) {
    case "-":
      break;
    case "+":
      for (let i = chompStart; i < lines.length; ++i)
        value += "\n" + lines[i][0].slice(trimIndent);
      if (value[value.length - 1] !== "\n")
        value += "\n";
      break;
    default:
      value += "\n";
  }
  const end = start + header.length + scalar.source.length;
  return { value, type, comment: header.comment, range: [start, end, end] };
}
function parseBlockScalarHeader({ offset, props }, strict, onError) {
  if (props[0].type !== "block-scalar-header") {
    onError(props[0], "IMPOSSIBLE", "Block scalar header not found");
    return null;
  }
  const { source } = props[0];
  const mode = source[0];
  let indent = 0;
  let chomp = "";
  let error = -1;
  for (let i = 1; i < source.length; ++i) {
    const ch = source[i];
    if (!chomp && (ch === "-" || ch === "+"))
      chomp = ch;
    else {
      const n = Number(ch);
      if (!indent && n)
        indent = n;
      else if (error === -1)
        error = offset + i;
    }
  }
  if (error !== -1)
    onError(error, "UNEXPECTED_TOKEN", `Block scalar header includes extra characters: ${source}`);
  let hasSpace = false;
  let comment = "";
  let length = source.length;
  for (let i = 1; i < props.length; ++i) {
    const token = props[i];
    switch (token.type) {
      case "space":
        hasSpace = true;
      // fallthrough
      case "newline":
        length += token.source.length;
        break;
      case "comment":
        if (strict && !hasSpace) {
          const message = "Comments must be separated from other tokens by white space characters";
          onError(token, "MISSING_CHAR", message);
        }
        length += token.source.length;
        comment = token.source.substring(1);
        break;
      case "error":
        onError(token, "UNEXPECTED_TOKEN", token.message);
        length += token.source.length;
        break;
      /* istanbul ignore next should not happen */
      default: {
        const message = `Unexpected token in block scalar header: ${token.type}`;
        onError(token, "UNEXPECTED_TOKEN", message);
        const ts = token.source;
        if (ts && typeof ts === "string")
          length += ts.length;
      }
    }
  }
  return { mode, indent, chomp, comment, length };
}
function splitLines(source) {
  const split = source.split(/\n( *)/);
  const first = split[0];
  const m = first.match(/^( *)/);
  const line0 = m?.[1] ? [m[1], first.slice(m[1].length)] : ["", first];
  const lines = [line0];
  for (let i = 1; i < split.length; i += 2)
    lines.push([split[i], split[i + 1]]);
  return lines;
}

// node_modules/yaml/browser/dist/compose/resolve-flow-scalar.js
function resolveFlowScalar(scalar, strict, onError) {
  const { offset, type, source, end } = scalar;
  let _type;
  let value;
  const _onError = (rel, code, msg) => onError(offset + rel, code, msg);
  switch (type) {
    case "scalar":
      _type = Scalar.PLAIN;
      value = plainValue(source, _onError);
      break;
    case "single-quoted-scalar":
      _type = Scalar.QUOTE_SINGLE;
      value = singleQuotedValue(source, _onError);
      break;
    case "double-quoted-scalar":
      _type = Scalar.QUOTE_DOUBLE;
      value = doubleQuotedValue(source, _onError);
      break;
    /* istanbul ignore next should not happen */
    default:
      onError(scalar, "UNEXPECTED_TOKEN", `Expected a flow scalar value, but found: ${type}`);
      return {
        value: "",
        type: null,
        comment: "",
        range: [offset, offset + source.length, offset + source.length]
      };
  }
  const valueEnd = offset + source.length;
  const re = resolveEnd(end, valueEnd, strict, onError);
  return {
    value,
    type: _type,
    comment: re.comment,
    range: [offset, valueEnd, re.offset]
  };
}
function plainValue(source, onError) {
  let badChar = "";
  switch (source[0]) {
    /* istanbul ignore next should not happen */
    case "	":
      badChar = "a tab character";
      break;
    case ",":
      badChar = "flow indicator character ,";
      break;
    case "%":
      badChar = "directive indicator character %";
      break;
    case "|":
    case ">": {
      badChar = `block scalar indicator ${source[0]}`;
      break;
    }
    case "@":
    case "`": {
      badChar = `reserved character ${source[0]}`;
      break;
    }
  }
  if (badChar)
    onError(0, "BAD_SCALAR_START", `Plain value cannot start with ${badChar}`);
  return foldLines(source);
}
function singleQuotedValue(source, onError) {
  if (source[source.length - 1] !== "'" || source.length === 1)
    onError(source.length, "MISSING_CHAR", "Missing closing 'quote");
  return foldLines(source.slice(1, -1)).replace(/''/g, "'");
}
function foldLines(source) {
  let first, line;
  try {
    first = new RegExp("(.*?)(?<![ 	])[ 	]*\r?\n", "sy");
    line = new RegExp("[ 	]*(.*?)(?:(?<![ 	])[ 	]*)?\r?\n", "sy");
  } catch {
    first = /(.*?)[ \t]*\r?\n/sy;
    line = /[ \t]*(.*?)[ \t]*\r?\n/sy;
  }
  let match = first.exec(source);
  if (!match)
    return source;
  let res = match[1];
  let sep = " ";
  let pos = first.lastIndex;
  line.lastIndex = pos;
  while (match = line.exec(source)) {
    if (match[1] === "") {
      if (sep === "\n")
        res += sep;
      else
        sep = "\n";
    } else {
      res += sep + match[1];
      sep = " ";
    }
    pos = line.lastIndex;
  }
  const last2 = /[ \t]*(.*)/sy;
  last2.lastIndex = pos;
  match = last2.exec(source);
  return res + sep + (match?.[1] ?? "");
}
function doubleQuotedValue(source, onError) {
  let res = "";
  for (let i = 1; i < source.length - 1; ++i) {
    const ch = source[i];
    if (ch === "\r" && source[i + 1] === "\n")
      continue;
    if (ch === "\n") {
      const { fold, offset } = foldNewline(source, i);
      res += fold;
      i = offset;
    } else if (ch === "\\") {
      let next = source[++i];
      const cc = escapeCodes[next];
      if (cc)
        res += cc;
      else if (next === "\n") {
        next = source[i + 1];
        while (next === " " || next === "	")
          next = source[++i + 1];
      } else if (next === "\r" && source[i + 1] === "\n") {
        next = source[++i + 1];
        while (next === " " || next === "	")
          next = source[++i + 1];
      } else if (next === "x" || next === "u" || next === "U") {
        const length = next === "x" ? 2 : next === "u" ? 4 : 8;
        res += parseCharCode(source, i + 1, length, onError);
        i += length;
      } else {
        const raw = source.substr(i - 1, 2);
        onError(i - 1, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
        res += raw;
      }
    } else if (ch === " " || ch === "	") {
      const wsStart = i;
      let next = source[i + 1];
      while (next === " " || next === "	")
        next = source[++i + 1];
      if (next !== "\n" && !(next === "\r" && source[i + 2] === "\n"))
        res += i > wsStart ? source.slice(wsStart, i + 1) : ch;
    } else {
      res += ch;
    }
  }
  if (source[source.length - 1] !== '"' || source.length === 1)
    onError(source.length, "MISSING_CHAR", 'Missing closing "quote');
  return res;
}
function foldNewline(source, offset) {
  let fold = "";
  let ch = source[offset + 1];
  while (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
    if (ch === "\r" && source[offset + 2] !== "\n")
      break;
    if (ch === "\n")
      fold += "\n";
    offset += 1;
    ch = source[offset + 1];
  }
  if (!fold)
    fold = " ";
  return { fold, offset };
}
var escapeCodes = {
  "0": "\0",
  // null character
  a: "\x07",
  // bell character
  b: "\b",
  // backspace
  e: "\x1B",
  // escape character
  f: "\f",
  // form feed
  n: "\n",
  // line feed
  r: "\r",
  // carriage return
  t: "	",
  // horizontal tab
  v: "\v",
  // vertical tab
  N: "\x85",
  // Unicode next line
  _: "\xA0",
  // Unicode non-breaking space
  L: "\u2028",
  // Unicode line separator
  P: "\u2029",
  // Unicode paragraph separator
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  "	": "	"
};
function parseCharCode(source, offset, length, onError) {
  const cc = source.substr(offset, length);
  const ok = cc.length === length && /^[0-9a-fA-F]+$/.test(cc);
  const code = ok ? parseInt(cc, 16) : NaN;
  try {
    return String.fromCodePoint(code);
  } catch {
    const raw = source.substr(offset - 2, length + 2);
    onError(offset - 2, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
    return raw;
  }
}

// node_modules/yaml/browser/dist/compose/compose-scalar.js
function composeScalar(ctx, token, tagToken, onError) {
  const { value, type, comment, range } = token.type === "block-scalar" ? resolveBlockScalar(ctx, token, onError) : resolveFlowScalar(token, ctx.options.strict, onError);
  const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
  let tag;
  if (ctx.options.stringKeys && ctx.atKey) {
    tag = ctx.schema[SCALAR];
  } else if (tagName)
    tag = findScalarTagByName(ctx.schema, value, tagName, tagToken, onError);
  else if (token.type === "scalar")
    tag = findScalarTagByTest(ctx, value, token, onError);
  else
    tag = ctx.schema[SCALAR];
  let scalar;
  try {
    const res = tag.resolve(value, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
    scalar = isScalar(res) ? res : new Scalar(res);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
    scalar = new Scalar(value);
  }
  scalar.range = range;
  scalar.source = value;
  if (type)
    scalar.type = type;
  if (tagName)
    scalar.tag = tagName;
  if (tag.format)
    scalar.format = tag.format;
  if (comment)
    scalar.comment = comment;
  return scalar;
}
function findScalarTagByName(schema4, value, tagName, tagToken, onError) {
  if (tagName === "!")
    return schema4[SCALAR];
  const matchWithTest = [];
  for (const tag of schema4.tags) {
    if (!tag.collection && tag.tag === tagName) {
      if (tag.default && tag.test)
        matchWithTest.push(tag);
      else
        return tag;
    }
  }
  for (const tag of matchWithTest)
    if (tag.test?.test(value))
      return tag;
  const kt = schema4.knownTags[tagName];
  if (kt && !kt.collection) {
    schema4.tags.push(Object.assign({}, kt, { default: false, test: void 0 }));
    return kt;
  }
  onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, tagName !== "tag:yaml.org,2002:str");
  return schema4[SCALAR];
}
function findScalarTagByTest({ atKey, directives, schema: schema4 }, value, token, onError) {
  const tag = schema4.tags.find((tag2) => (tag2.default === true || atKey && tag2.default === "key") && tag2.test?.test(value)) || schema4[SCALAR];
  if (schema4.compat) {
    const compat = schema4.compat.find((tag2) => tag2.default && tag2.test?.test(value)) ?? schema4[SCALAR];
    if (tag.tag !== compat.tag) {
      const ts = directives.tagString(tag.tag);
      const cs = directives.tagString(compat.tag);
      const msg = `Value may be parsed as either ${ts} or ${cs}`;
      onError(token, "TAG_RESOLVE_FAILED", msg, true);
    }
  }
  return tag;
}

// node_modules/yaml/browser/dist/compose/util-empty-scalar-position.js
function emptyScalarPosition(offset, before, pos) {
  if (before) {
    pos ?? (pos = before.length);
    for (let i = pos - 1; i >= 0; --i) {
      let st = before[i];
      switch (st.type) {
        case "space":
        case "comment":
        case "newline":
          offset -= st.source.length;
          continue;
      }
      st = before[++i];
      while (st?.type === "space") {
        offset += st.source.length;
        st = before[++i];
      }
      break;
    }
  }
  return offset;
}

// node_modules/yaml/browser/dist/compose/compose-node.js
var CN = { composeNode, composeEmptyNode };
function composeNode(ctx, token, props, onError) {
  const atKey = ctx.atKey;
  const { spaceBefore, comment, anchor, tag } = props;
  let node;
  let isSrcToken = true;
  switch (token.type) {
    case "alias":
      node = composeAlias(ctx, token, onError);
      if (anchor || tag)
        onError(token, "ALIAS_PROPS", "An alias node must not specify any properties");
      break;
    case "scalar":
    case "single-quoted-scalar":
    case "double-quoted-scalar":
    case "block-scalar":
      node = composeScalar(ctx, token, tag, onError);
      if (anchor)
        node.anchor = anchor.source.substring(1);
      break;
    case "block-map":
    case "block-seq":
    case "flow-collection":
      try {
        node = composeCollection(CN, ctx, token, props, onError);
        if (anchor)
          node.anchor = anchor.source.substring(1);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onError(token, "RESOURCE_EXHAUSTION", message);
      }
      break;
    default: {
      const message = token.type === "error" ? token.message : `Unsupported token (type: ${token.type})`;
      onError(token, "UNEXPECTED_TOKEN", message);
      isSrcToken = false;
    }
  }
  node ?? (node = composeEmptyNode(ctx, token.offset, void 0, null, props, onError));
  if (anchor && node.anchor === "")
    onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
  if (atKey && ctx.options.stringKeys && (!isScalar(node) || typeof node.value !== "string" || node.tag && node.tag !== "tag:yaml.org,2002:str")) {
    const msg = "With stringKeys, all keys must be strings";
    onError(tag ?? token, "NON_STRING_KEY", msg);
  }
  if (spaceBefore)
    node.spaceBefore = true;
  if (comment) {
    if (token.type === "scalar" && token.source === "")
      node.comment = comment;
    else
      node.commentBefore = comment;
  }
  if (ctx.options.keepSourceTokens && isSrcToken)
    node.srcToken = token;
  return node;
}
function composeEmptyNode(ctx, offset, before, pos, { spaceBefore, comment, anchor, tag, end }, onError) {
  const token = {
    type: "scalar",
    offset: emptyScalarPosition(offset, before, pos),
    indent: -1,
    source: ""
  };
  const node = composeScalar(ctx, token, tag, onError);
  if (anchor) {
    node.anchor = anchor.source.substring(1);
    if (node.anchor === "")
      onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
  }
  if (spaceBefore)
    node.spaceBefore = true;
  if (comment) {
    node.comment = comment;
    node.range[2] = end;
  }
  return node;
}
function composeAlias({ options }, { offset, source, end }, onError) {
  const alias = new Alias(source.substring(1));
  if (alias.source === "")
    onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
  if (alias.source.endsWith(":"))
    onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
  const valueEnd = offset + source.length;
  const re = resolveEnd(end, valueEnd, options.strict, onError);
  alias.range = [offset, valueEnd, re.offset];
  if (re.comment)
    alias.comment = re.comment;
  return alias;
}

// node_modules/yaml/browser/dist/compose/compose-doc.js
function composeDoc(options, directives, { offset, start, value, end }, onError) {
  const opts = Object.assign({ _directives: directives }, options);
  const doc = new Document(void 0, opts);
  const ctx = {
    atKey: false,
    atRoot: true,
    directives: doc.directives,
    options: doc.options,
    schema: doc.schema
  };
  const props = resolveProps(start, {
    indicator: "doc-start",
    next: value ?? end?.[0],
    offset,
    onError,
    parentIndent: 0,
    startOnNewline: true
  });
  if (props.found) {
    doc.directives.docStart = true;
    if (value && (value.type === "block-map" || value.type === "block-seq") && !props.hasNewline)
      onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
  }
  doc.contents = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
  const contentEnd = doc.contents.range[2];
  const re = resolveEnd(end, contentEnd, false, onError);
  if (re.comment)
    doc.comment = re.comment;
  doc.range = [offset, contentEnd, re.offset];
  return doc;
}

// node_modules/yaml/browser/dist/compose/composer.js
function getErrorPos(src) {
  if (typeof src === "number")
    return [src, src + 1];
  if (Array.isArray(src))
    return src.length === 2 ? src : [src[0], src[1]];
  const { offset, source } = src;
  return [offset, offset + (typeof source === "string" ? source.length : 1)];
}
function parsePrelude(prelude) {
  let comment = "";
  let atComment = false;
  let afterEmptyLine = false;
  for (let i = 0; i < prelude.length; ++i) {
    const source = prelude[i];
    switch (source[0]) {
      case "#":
        comment += (comment === "" ? "" : afterEmptyLine ? "\n\n" : "\n") + (source.substring(1) || " ");
        atComment = true;
        afterEmptyLine = false;
        break;
      case "%":
        if (prelude[i + 1]?.[0] !== "#")
          i += 1;
        atComment = false;
        break;
      default:
        if (!atComment)
          afterEmptyLine = true;
        atComment = false;
    }
  }
  return { comment, afterEmptyLine };
}
var Composer = class {
  constructor(options = {}) {
    this.doc = null;
    this.atDirectives = false;
    this.prelude = [];
    this.errors = [];
    this.warnings = [];
    this.onError = (source, code, message, warning) => {
      const pos = getErrorPos(source);
      if (warning)
        this.warnings.push(new YAMLWarning(pos, code, message));
      else
        this.errors.push(new YAMLParseError(pos, code, message));
    };
    this.directives = new Directives({ version: options.version || "1.2" });
    this.options = options;
  }
  decorate(doc, afterDoc) {
    const { comment, afterEmptyLine } = parsePrelude(this.prelude);
    if (comment) {
      const dc = doc.contents;
      if (afterDoc) {
        doc.comment = doc.comment ? `${doc.comment}
${comment}` : comment;
      } else if (afterEmptyLine || doc.directives.docStart || !dc) {
        doc.commentBefore = comment;
      } else if (isCollection(dc) && !dc.flow && dc.items.length > 0) {
        let it = dc.items[0];
        if (isPair(it))
          it = it.key;
        const cb = it.commentBefore;
        it.commentBefore = cb ? `${comment}
${cb}` : comment;
      } else {
        const cb = dc.commentBefore;
        dc.commentBefore = cb ? `${comment}
${cb}` : comment;
      }
    }
    if (afterDoc) {
      for (let i = 0; i < this.errors.length; ++i)
        doc.errors.push(this.errors[i]);
      for (let i = 0; i < this.warnings.length; ++i)
        doc.warnings.push(this.warnings[i]);
    } else {
      doc.errors = this.errors;
      doc.warnings = this.warnings;
    }
    this.prelude = [];
    this.errors = [];
    this.warnings = [];
  }
  /**
   * Current stream status information.
   *
   * Mostly useful at the end of input for an empty stream.
   */
  streamInfo() {
    return {
      comment: parsePrelude(this.prelude).comment,
      directives: this.directives,
      errors: this.errors,
      warnings: this.warnings
    };
  }
  /**
   * Compose tokens into documents.
   *
   * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
   * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
   */
  *compose(tokens, forceDoc = false, endOffset = -1) {
    for (const token of tokens)
      yield* this.next(token);
    yield* this.end(forceDoc, endOffset);
  }
  /** Advance the composer by one CST token. */
  *next(token) {
    switch (token.type) {
      case "directive":
        this.directives.add(token.source, (offset, message, warning) => {
          const pos = getErrorPos(token);
          pos[0] += offset;
          this.onError(pos, "BAD_DIRECTIVE", message, warning);
        });
        this.prelude.push(token.source);
        this.atDirectives = true;
        break;
      case "document": {
        const doc = composeDoc(this.options, this.directives, token, this.onError);
        if (this.atDirectives && !doc.directives.docStart)
          this.onError(token, "MISSING_CHAR", "Missing directives-end/doc-start indicator line");
        this.decorate(doc, false);
        if (this.doc)
          yield this.doc;
        this.doc = doc;
        this.atDirectives = false;
        break;
      }
      case "byte-order-mark":
      case "space":
        break;
      case "comment":
      case "newline":
        this.prelude.push(token.source);
        break;
      case "error": {
        const msg = token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message;
        const error = new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg);
        if (this.atDirectives || !this.doc)
          this.errors.push(error);
        else
          this.doc.errors.push(error);
        break;
      }
      case "doc-end": {
        if (!this.doc) {
          const msg = "Unexpected doc-end without preceding document";
          this.errors.push(new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg));
          break;
        }
        this.doc.directives.docEnd = true;
        const end = resolveEnd(token.end, token.offset + token.source.length, this.doc.options.strict, this.onError);
        this.decorate(this.doc, true);
        if (end.comment) {
          const dc = this.doc.comment;
          this.doc.comment = dc ? `${dc}
${end.comment}` : end.comment;
        }
        this.doc.range[2] = end.offset;
        break;
      }
      default:
        this.errors.push(new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", `Unsupported token ${token.type}`));
    }
  }
  /**
   * Call at end of input to yield any remaining document.
   *
   * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
   * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
   */
  *end(forceDoc = false, endOffset = -1) {
    if (this.doc) {
      this.decorate(this.doc, true);
      yield this.doc;
      this.doc = null;
    } else if (forceDoc) {
      const opts = Object.assign({ _directives: this.directives }, this.options);
      const doc = new Document(void 0, opts);
      if (this.atDirectives)
        this.onError(endOffset, "MISSING_CHAR", "Missing directives-end indicator line");
      doc.range = [0, endOffset, endOffset];
      this.decorate(doc, false);
      yield doc;
    }
  }
};

// node_modules/yaml/browser/dist/parse/cst-visit.js
var BREAK2 = /* @__PURE__ */ Symbol("break visit");
var SKIP2 = /* @__PURE__ */ Symbol("skip children");
var REMOVE2 = /* @__PURE__ */ Symbol("remove item");
function visit2(cst, visitor) {
  if ("type" in cst && cst.type === "document")
    cst = { start: cst.start, value: cst.value };
  _visit(Object.freeze([]), cst, visitor);
}
visit2.BREAK = BREAK2;
visit2.SKIP = SKIP2;
visit2.REMOVE = REMOVE2;
visit2.itemAtPath = (cst, path) => {
  let item = cst;
  for (const [field, index] of path) {
    const tok = item?.[field];
    if (tok && "items" in tok) {
      item = tok.items[index];
    } else
      return void 0;
  }
  return item;
};
visit2.parentCollection = (cst, path) => {
  const parent = visit2.itemAtPath(cst, path.slice(0, -1));
  const field = path[path.length - 1][0];
  const coll = parent?.[field];
  if (coll && "items" in coll)
    return coll;
  throw new Error("Parent collection not found");
};
function _visit(path, item, visitor) {
  let ctrl = visitor(item, path);
  if (typeof ctrl === "symbol")
    return ctrl;
  for (const field of ["key", "value"]) {
    const token = item[field];
    if (token && "items" in token) {
      for (let i = 0; i < token.items.length; ++i) {
        const ci = _visit(Object.freeze(path.concat([[field, i]])), token.items[i], visitor);
        if (typeof ci === "number")
          i = ci - 1;
        else if (ci === BREAK2)
          return BREAK2;
        else if (ci === REMOVE2) {
          token.items.splice(i, 1);
          i -= 1;
        }
      }
      if (typeof ctrl === "function" && field === "key")
        ctrl = ctrl(item, path);
    }
  }
  return typeof ctrl === "function" ? ctrl(item, path) : ctrl;
}

// node_modules/yaml/browser/dist/parse/cst.js
var BOM = "\uFEFF";
var DOCUMENT = "";
var FLOW_END = "";
var SCALAR2 = "";
function tokenType(source) {
  switch (source) {
    case BOM:
      return "byte-order-mark";
    case DOCUMENT:
      return "doc-mode";
    case FLOW_END:
      return "flow-error-end";
    case SCALAR2:
      return "scalar";
    case "---":
      return "doc-start";
    case "...":
      return "doc-end";
    case "":
    case "\n":
    case "\r\n":
      return "newline";
    case "-":
      return "seq-item-ind";
    case "?":
      return "explicit-key-ind";
    case ":":
      return "map-value-ind";
    case "{":
      return "flow-map-start";
    case "}":
      return "flow-map-end";
    case "[":
      return "flow-seq-start";
    case "]":
      return "flow-seq-end";
    case ",":
      return "comma";
  }
  switch (source[0]) {
    case " ":
    case "	":
      return "space";
    case "#":
      return "comment";
    case "%":
      return "directive-line";
    case "*":
      return "alias";
    case "&":
      return "anchor";
    case "!":
      return "tag";
    case "'":
      return "single-quoted-scalar";
    case '"':
      return "double-quoted-scalar";
    case "|":
    case ">":
      return "block-scalar-header";
  }
  return null;
}

// node_modules/yaml/browser/dist/parse/lexer.js
function isEmpty(ch) {
  switch (ch) {
    case void 0:
    case " ":
    case "\n":
    case "\r":
    case "	":
      return true;
    default:
      return false;
  }
}
var hexDigits = new Set("0123456789ABCDEFabcdef");
var tagChars = new Set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-#;/?:@&=+$_.!~*'()");
var flowIndicatorChars = new Set(",[]{}");
var invalidAnchorChars = new Set(" ,[]{}\n\r	");
var isNotAnchorChar = (ch) => !ch || invalidAnchorChars.has(ch);
var Lexer = class {
  constructor() {
    this.atEnd = false;
    this.blockScalarIndent = -1;
    this.blockScalarKeep = false;
    this.buffer = "";
    this.flowKey = false;
    this.flowLevel = 0;
    this.indentNext = 0;
    this.indentValue = 0;
    this.lineEndPos = null;
    this.next = null;
    this.pos = 0;
  }
  /**
   * Generate YAML tokens from the `source` string. If `incomplete`,
   * a part of the last line may be left as a buffer for the next call.
   *
   * @returns A generator of lexical tokens
   */
  *lex(source, incomplete = false) {
    if (source) {
      if (typeof source !== "string")
        throw TypeError("source is not a string");
      this.buffer = this.buffer ? this.buffer + source : source;
      this.lineEndPos = null;
    }
    this.atEnd = !incomplete;
    let next = this.next ?? "stream";
    while (next && (incomplete || this.hasChars(1)))
      next = yield* this.parseNext(next);
  }
  atLineEnd() {
    let i = this.pos;
    let ch = this.buffer[i];
    while (ch === " " || ch === "	")
      ch = this.buffer[++i];
    if (!ch || ch === "#" || ch === "\n")
      return true;
    if (ch === "\r")
      return this.buffer[i + 1] === "\n";
    return false;
  }
  charAt(n) {
    return this.buffer[this.pos + n];
  }
  continueScalar(offset) {
    let ch = this.buffer[offset];
    if (this.indentNext > 0) {
      let indent = 0;
      while (ch === " ")
        ch = this.buffer[++indent + offset];
      if (ch === "\r") {
        const next = this.buffer[indent + offset + 1];
        if (next === "\n" || !next && !this.atEnd)
          return offset + indent + 1;
      }
      return ch === "\n" || indent >= this.indentNext || !ch && !this.atEnd ? offset + indent : -1;
    }
    if (ch === "-" || ch === ".") {
      const dt = this.buffer.substr(offset, 3);
      if ((dt === "---" || dt === "...") && isEmpty(this.buffer[offset + 3]))
        return -1;
    }
    return offset;
  }
  getLine() {
    let end = this.lineEndPos;
    if (typeof end !== "number" || end !== -1 && end < this.pos) {
      end = this.buffer.indexOf("\n", this.pos);
      this.lineEndPos = end;
    }
    if (end === -1)
      return this.atEnd ? this.buffer.substring(this.pos) : null;
    if (this.buffer[end - 1] === "\r")
      end -= 1;
    return this.buffer.substring(this.pos, end);
  }
  hasChars(n) {
    return this.pos + n <= this.buffer.length;
  }
  setNext(state) {
    this.buffer = this.buffer.substring(this.pos);
    this.pos = 0;
    this.lineEndPos = null;
    this.next = state;
    return null;
  }
  peek(n) {
    return this.buffer.substr(this.pos, n);
  }
  *parseNext(next) {
    switch (next) {
      case "stream":
        return yield* this.parseStream();
      case "line-start":
        return yield* this.parseLineStart();
      case "block-start":
        return yield* this.parseBlockStart();
      case "doc":
        return yield* this.parseDocument();
      case "flow":
        return yield* this.parseFlowCollection();
      case "quoted-scalar":
        return yield* this.parseQuotedScalar();
      case "block-scalar":
        return yield* this.parseBlockScalar();
      case "plain-scalar":
        return yield* this.parsePlainScalar();
    }
  }
  *parseStream() {
    let line = this.getLine();
    if (line === null)
      return this.setNext("stream");
    if (line[0] === BOM) {
      yield* this.pushCount(1);
      line = line.substring(1);
    }
    if (line[0] === "%") {
      let dirEnd = line.length;
      let cs = line.indexOf("#");
      while (cs !== -1) {
        const ch = line[cs - 1];
        if (ch === " " || ch === "	") {
          dirEnd = cs - 1;
          break;
        } else {
          cs = line.indexOf("#", cs + 1);
        }
      }
      while (true) {
        const ch = line[dirEnd - 1];
        if (ch === " " || ch === "	")
          dirEnd -= 1;
        else
          break;
      }
      const n = (yield* this.pushCount(dirEnd)) + (yield* this.pushSpaces(true));
      yield* this.pushCount(line.length - n);
      this.pushNewline();
      return "stream";
    }
    if (this.atLineEnd()) {
      const sp = yield* this.pushSpaces(true);
      yield* this.pushCount(line.length - sp);
      yield* this.pushNewline();
      return "stream";
    }
    yield DOCUMENT;
    return yield* this.parseLineStart();
  }
  *parseLineStart() {
    const ch = this.charAt(0);
    if (!ch && !this.atEnd)
      return this.setNext("line-start");
    if (ch === "-" || ch === ".") {
      if (!this.atEnd && !this.hasChars(4))
        return this.setNext("line-start");
      const s = this.peek(3);
      if ((s === "---" || s === "...") && isEmpty(this.charAt(3))) {
        yield* this.pushCount(3);
        this.indentValue = 0;
        this.indentNext = 0;
        return s === "---" ? "doc" : "stream";
      }
    }
    this.indentValue = yield* this.pushSpaces(false);
    if (this.indentNext > this.indentValue && !isEmpty(this.charAt(1)))
      this.indentNext = this.indentValue;
    return yield* this.parseBlockStart();
  }
  *parseBlockStart() {
    const [ch0, ch1] = this.peek(2);
    if (!ch1 && !this.atEnd)
      return this.setNext("block-start");
    if ((ch0 === "-" || ch0 === "?" || ch0 === ":") && isEmpty(ch1)) {
      const n = (yield* this.pushCount(1)) + (yield* this.pushSpaces(true));
      this.indentNext = this.indentValue + 1;
      this.indentValue += n;
      return "block-start";
    }
    return "doc";
  }
  *parseDocument() {
    yield* this.pushSpaces(true);
    const line = this.getLine();
    if (line === null)
      return this.setNext("doc");
    let n = yield* this.pushIndicators();
    switch (line[n]) {
      case "#":
        yield* this.pushCount(line.length - n);
      // fallthrough
      case void 0:
        yield* this.pushNewline();
        return yield* this.parseLineStart();
      case "{":
      case "[":
        yield* this.pushCount(1);
        this.flowKey = false;
        this.flowLevel = 1;
        return "flow";
      case "}":
      case "]":
        yield* this.pushCount(1);
        return "doc";
      case "*":
        yield* this.pushUntil(isNotAnchorChar);
        return "doc";
      case '"':
      case "'":
        return yield* this.parseQuotedScalar();
      case "|":
      case ">":
        n += yield* this.parseBlockScalarHeader();
        n += yield* this.pushSpaces(true);
        yield* this.pushCount(line.length - n);
        yield* this.pushNewline();
        return yield* this.parseBlockScalar();
      default:
        return yield* this.parsePlainScalar();
    }
  }
  *parseFlowCollection() {
    let nl, sp;
    let indent = -1;
    do {
      nl = yield* this.pushNewline();
      if (nl > 0) {
        sp = yield* this.pushSpaces(false);
        this.indentValue = indent = sp;
      } else {
        sp = 0;
      }
      sp += yield* this.pushSpaces(true);
    } while (nl + sp > 0);
    const line = this.getLine();
    if (line === null)
      return this.setNext("flow");
    if (indent !== -1 && indent < this.indentNext && line[0] !== "#" || indent === 0 && (line.startsWith("---") || line.startsWith("...")) && isEmpty(line[3])) {
      const atFlowEndMarker = indent === this.indentNext - 1 && this.flowLevel === 1 && (line[0] === "]" || line[0] === "}");
      if (!atFlowEndMarker) {
        this.flowLevel = 0;
        yield FLOW_END;
        return yield* this.parseLineStart();
      }
    }
    let n = 0;
    while (line[n] === ",") {
      n += yield* this.pushCount(1);
      n += yield* this.pushSpaces(true);
      this.flowKey = false;
    }
    n += yield* this.pushIndicators();
    switch (line[n]) {
      case void 0:
        return "flow";
      case "#":
        yield* this.pushCount(line.length - n);
        return "flow";
      case "{":
      case "[":
        yield* this.pushCount(1);
        this.flowKey = false;
        this.flowLevel += 1;
        return "flow";
      case "}":
      case "]":
        yield* this.pushCount(1);
        this.flowKey = true;
        this.flowLevel -= 1;
        return this.flowLevel ? "flow" : "doc";
      case "*":
        yield* this.pushUntil(isNotAnchorChar);
        return "flow";
      case '"':
      case "'":
        this.flowKey = true;
        return yield* this.parseQuotedScalar();
      case ":": {
        const next = this.charAt(1);
        if (this.flowKey || isEmpty(next) || next === ",") {
          this.flowKey = false;
          yield* this.pushCount(1);
          yield* this.pushSpaces(true);
          return "flow";
        }
      }
      // fallthrough
      default:
        this.flowKey = false;
        return yield* this.parsePlainScalar();
    }
  }
  *parseQuotedScalar() {
    const quote = this.charAt(0);
    let end = this.buffer.indexOf(quote, this.pos + 1);
    if (quote === "'") {
      while (end !== -1 && this.buffer[end + 1] === "'")
        end = this.buffer.indexOf("'", end + 2);
    } else {
      while (end !== -1) {
        let n = 0;
        while (this.buffer[end - 1 - n] === "\\")
          n += 1;
        if (n % 2 === 0)
          break;
        end = this.buffer.indexOf('"', end + 1);
      }
    }
    const qb = this.buffer.substring(0, end);
    let nl = qb.indexOf("\n", this.pos);
    if (nl !== -1) {
      while (nl !== -1) {
        const cs = this.continueScalar(nl + 1);
        if (cs === -1)
          break;
        nl = qb.indexOf("\n", cs);
      }
      if (nl !== -1) {
        end = nl - (qb[nl - 1] === "\r" ? 2 : 1);
      }
    }
    if (end === -1) {
      if (!this.atEnd)
        return this.setNext("quoted-scalar");
      end = this.buffer.length;
    }
    yield* this.pushToIndex(end + 1, false);
    return this.flowLevel ? "flow" : "doc";
  }
  *parseBlockScalarHeader() {
    this.blockScalarIndent = -1;
    this.blockScalarKeep = false;
    let i = this.pos;
    while (true) {
      const ch = this.buffer[++i];
      if (ch === "+")
        this.blockScalarKeep = true;
      else if (ch > "0" && ch <= "9")
        this.blockScalarIndent = Number(ch) - 1;
      else if (ch !== "-")
        break;
    }
    return yield* this.pushUntil((ch) => isEmpty(ch) || ch === "#");
  }
  *parseBlockScalar() {
    let nl = this.pos - 1;
    let indent = 0;
    let ch;
    loop: for (let i2 = this.pos; ch = this.buffer[i2]; ++i2) {
      switch (ch) {
        case " ":
          indent += 1;
          break;
        case "\n":
          nl = i2;
          indent = 0;
          break;
        case "\r": {
          const next = this.buffer[i2 + 1];
          if (!next && !this.atEnd)
            return this.setNext("block-scalar");
          if (next === "\n")
            break;
        }
        // fallthrough
        default:
          break loop;
      }
    }
    if (!ch && !this.atEnd)
      return this.setNext("block-scalar");
    if (indent >= this.indentNext) {
      if (this.blockScalarIndent === -1)
        this.indentNext = indent;
      else {
        this.indentNext = this.blockScalarIndent + (this.indentNext === 0 ? 1 : this.indentNext);
      }
      do {
        const cs = this.continueScalar(nl + 1);
        if (cs === -1)
          break;
        nl = this.buffer.indexOf("\n", cs);
      } while (nl !== -1);
      if (nl === -1) {
        if (!this.atEnd)
          return this.setNext("block-scalar");
        nl = this.buffer.length;
      }
    }
    let i = nl + 1;
    ch = this.buffer[i];
    while (ch === " ")
      ch = this.buffer[++i];
    if (ch === "	") {
      while (ch === "	" || ch === " " || ch === "\r" || ch === "\n")
        ch = this.buffer[++i];
      nl = i - 1;
    } else if (!this.blockScalarKeep) {
      do {
        let i2 = nl - 1;
        let ch2 = this.buffer[i2];
        if (ch2 === "\r")
          ch2 = this.buffer[--i2];
        const lastChar = i2;
        while (ch2 === " ")
          ch2 = this.buffer[--i2];
        if (ch2 === "\n" && i2 >= this.pos && i2 + 1 + indent > lastChar)
          nl = i2;
        else
          break;
      } while (true);
    }
    yield SCALAR2;
    yield* this.pushToIndex(nl + 1, true);
    return yield* this.parseLineStart();
  }
  *parsePlainScalar() {
    const inFlow = this.flowLevel > 0;
    let end = this.pos - 1;
    let i = this.pos - 1;
    let ch;
    while (ch = this.buffer[++i]) {
      if (ch === ":") {
        const next = this.buffer[i + 1];
        if (isEmpty(next) || inFlow && flowIndicatorChars.has(next))
          break;
        end = i;
      } else if (isEmpty(ch)) {
        let next = this.buffer[i + 1];
        if (ch === "\r") {
          if (next === "\n") {
            i += 1;
            ch = "\n";
            next = this.buffer[i + 1];
          } else
            end = i;
        }
        if (next === "#" || inFlow && flowIndicatorChars.has(next))
          break;
        if (ch === "\n") {
          const cs = this.continueScalar(i + 1);
          if (cs === -1)
            break;
          i = Math.max(i, cs - 2);
        }
      } else {
        if (inFlow && flowIndicatorChars.has(ch))
          break;
        end = i;
      }
    }
    if (!ch && !this.atEnd)
      return this.setNext("plain-scalar");
    yield SCALAR2;
    yield* this.pushToIndex(end + 1, true);
    return inFlow ? "flow" : "doc";
  }
  *pushCount(n) {
    if (n > 0) {
      yield this.buffer.substr(this.pos, n);
      this.pos += n;
      return n;
    }
    return 0;
  }
  *pushToIndex(i, allowEmpty) {
    const s = this.buffer.slice(this.pos, i);
    if (s) {
      yield s;
      this.pos += s.length;
      return s.length;
    } else if (allowEmpty)
      yield "";
    return 0;
  }
  *pushIndicators() {
    let n = 0;
    loop: while (true) {
      switch (this.charAt(0)) {
        case "!":
          n += yield* this.pushTag();
          n += yield* this.pushSpaces(true);
          continue loop;
        case "&":
          n += yield* this.pushUntil(isNotAnchorChar);
          n += yield* this.pushSpaces(true);
          continue loop;
        case "-":
        // this is an error
        case "?":
        // this is an error outside flow collections
        case ":": {
          const inFlow = this.flowLevel > 0;
          const ch1 = this.charAt(1);
          if (isEmpty(ch1) || inFlow && flowIndicatorChars.has(ch1)) {
            if (!inFlow)
              this.indentNext = this.indentValue + 1;
            else if (this.flowKey)
              this.flowKey = false;
            n += yield* this.pushCount(1);
            n += yield* this.pushSpaces(true);
            continue loop;
          }
        }
      }
      break loop;
    }
    return n;
  }
  *pushTag() {
    if (this.charAt(1) === "<") {
      let i = this.pos + 2;
      let ch = this.buffer[i];
      while (!isEmpty(ch) && ch !== ">")
        ch = this.buffer[++i];
      return yield* this.pushToIndex(ch === ">" ? i + 1 : i, false);
    } else {
      let i = this.pos + 1;
      let ch = this.buffer[i];
      while (ch) {
        if (tagChars.has(ch))
          ch = this.buffer[++i];
        else if (ch === "%" && hexDigits.has(this.buffer[i + 1]) && hexDigits.has(this.buffer[i + 2])) {
          ch = this.buffer[i += 3];
        } else
          break;
      }
      return yield* this.pushToIndex(i, false);
    }
  }
  *pushNewline() {
    const ch = this.buffer[this.pos];
    if (ch === "\n")
      return yield* this.pushCount(1);
    else if (ch === "\r" && this.charAt(1) === "\n")
      return yield* this.pushCount(2);
    else
      return 0;
  }
  *pushSpaces(allowTabs) {
    let i = this.pos - 1;
    let ch;
    do {
      ch = this.buffer[++i];
    } while (ch === " " || allowTabs && ch === "	");
    const n = i - this.pos;
    if (n > 0) {
      yield this.buffer.substr(this.pos, n);
      this.pos = i;
    }
    return n;
  }
  *pushUntil(test) {
    let i = this.pos;
    let ch = this.buffer[i];
    while (!test(ch))
      ch = this.buffer[++i];
    return yield* this.pushToIndex(i, false);
  }
};

// node_modules/yaml/browser/dist/parse/line-counter.js
var LineCounter = class {
  constructor() {
    this.lineStarts = [];
    this.addNewLine = (offset) => this.lineStarts.push(offset);
    this.linePos = (offset) => {
      let low = 0;
      let high = this.lineStarts.length;
      while (low < high) {
        const mid = low + high >> 1;
        if (this.lineStarts[mid] < offset)
          low = mid + 1;
        else
          high = mid;
      }
      if (this.lineStarts[low] === offset)
        return { line: low + 1, col: 1 };
      if (low === 0)
        return { line: 0, col: offset };
      const start = this.lineStarts[low - 1];
      return { line: low, col: offset - start + 1 };
    };
  }
};

// node_modules/yaml/browser/dist/parse/parser.js
function includesToken(list, type) {
  for (let i = 0; i < list.length; ++i)
    if (list[i].type === type)
      return true;
  return false;
}
function findNonEmptyIndex(list) {
  for (let i = 0; i < list.length; ++i) {
    switch (list[i].type) {
      case "space":
      case "comment":
      case "newline":
        break;
      default:
        return i;
    }
  }
  return -1;
}
function isFlowToken(token) {
  switch (token?.type) {
    case "alias":
    case "scalar":
    case "single-quoted-scalar":
    case "double-quoted-scalar":
    case "flow-collection":
      return true;
    default:
      return false;
  }
}
function getPrevProps(parent) {
  switch (parent.type) {
    case "document":
      return parent.start;
    case "block-map": {
      const it = parent.items[parent.items.length - 1];
      return it.sep ?? it.start;
    }
    case "block-seq":
      return parent.items[parent.items.length - 1].start;
    /* istanbul ignore next should not happen */
    default:
      return [];
  }
}
function getFirstKeyStartProps(prev) {
  if (prev.length === 0)
    return [];
  let i = prev.length;
  loop: while (--i >= 0) {
    switch (prev[i].type) {
      case "doc-start":
      case "explicit-key-ind":
      case "map-value-ind":
      case "seq-item-ind":
      case "newline":
        break loop;
    }
  }
  while (prev[++i]?.type === "space") {
  }
  return prev.splice(i, prev.length);
}
function arrayPushArray(target, source) {
  if (source.length < 1e5)
    Array.prototype.push.apply(target, source);
  else
    for (let i = 0; i < source.length; ++i)
      target.push(source[i]);
}
function fixFlowSeqItems(fc) {
  if (fc.start.type === "flow-seq-start") {
    for (const it of fc.items) {
      if (it.sep && !it.value && !includesToken(it.start, "explicit-key-ind") && !includesToken(it.sep, "map-value-ind")) {
        if (it.key)
          it.value = it.key;
        delete it.key;
        if (isFlowToken(it.value)) {
          if (it.value.end)
            arrayPushArray(it.value.end, it.sep);
          else
            it.value.end = it.sep;
        } else
          arrayPushArray(it.start, it.sep);
        delete it.sep;
      }
    }
  }
}
var Parser = class {
  /**
   * @param onNewLine - If defined, called separately with the start position of
   *   each new line (in `parse()`, including the start of input).
   */
  constructor(onNewLine) {
    this.atNewLine = true;
    this.atScalar = false;
    this.indent = 0;
    this.offset = 0;
    this.onKeyLine = false;
    this.stack = [];
    this.source = "";
    this.type = "";
    this.lexer = new Lexer();
    this.onNewLine = onNewLine;
  }
  /**
   * Parse `source` as a YAML stream.
   * If `incomplete`, a part of the last line may be left as a buffer for the next call.
   *
   * Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
   *
   * @returns A generator of tokens representing each directive, document, and other structure.
   */
  *parse(source, incomplete = false) {
    if (this.onNewLine && this.offset === 0)
      this.onNewLine(0);
    for (const lexeme of this.lexer.lex(source, incomplete))
      yield* this.next(lexeme);
    if (!incomplete)
      yield* this.end();
  }
  /**
   * Advance the parser by the `source` of one lexical token.
   */
  *next(source) {
    this.source = source;
    if (this.atScalar) {
      this.atScalar = false;
      yield* this.step();
      this.offset += source.length;
      return;
    }
    const type = tokenType(source);
    if (!type) {
      const message = `Not a YAML token: ${source}`;
      yield* this.pop({ type: "error", offset: this.offset, message, source });
      this.offset += source.length;
    } else if (type === "scalar") {
      this.atNewLine = false;
      this.atScalar = true;
      this.type = "scalar";
    } else {
      this.type = type;
      yield* this.step();
      switch (type) {
        case "newline":
          this.atNewLine = true;
          this.indent = 0;
          if (this.onNewLine)
            this.onNewLine(this.offset + source.length);
          break;
        case "space":
          if (this.atNewLine && source[0] === " ")
            this.indent += source.length;
          break;
        case "explicit-key-ind":
        case "map-value-ind":
        case "seq-item-ind":
          if (this.atNewLine)
            this.indent += source.length;
          break;
        case "doc-mode":
        case "flow-error-end":
          return;
        default:
          this.atNewLine = false;
      }
      this.offset += source.length;
    }
  }
  /** Call at end of input to push out any remaining constructions */
  *end() {
    while (this.stack.length > 0)
      yield* this.pop();
  }
  get sourceToken() {
    const st = {
      type: this.type,
      offset: this.offset,
      indent: this.indent,
      source: this.source
    };
    return st;
  }
  *step() {
    const top = this.peek(1);
    if (this.type === "doc-end" && top?.type !== "doc-end") {
      while (this.stack.length > 0)
        yield* this.pop();
      this.stack.push({
        type: "doc-end",
        offset: this.offset,
        source: this.source
      });
      return;
    }
    if (!top)
      return yield* this.stream();
    switch (top.type) {
      case "document":
        return yield* this.document(top);
      case "alias":
      case "scalar":
      case "single-quoted-scalar":
      case "double-quoted-scalar":
        return yield* this.scalar(top);
      case "block-scalar":
        return yield* this.blockScalar(top);
      case "block-map":
        return yield* this.blockMap(top);
      case "block-seq":
        return yield* this.blockSequence(top);
      case "flow-collection":
        return yield* this.flowCollection(top);
      case "doc-end":
        return yield* this.documentEnd(top);
    }
    yield* this.pop();
  }
  peek(n) {
    return this.stack[this.stack.length - n];
  }
  *pop(error) {
    const token = error ?? this.stack.pop();
    if (!token) {
      const message = "Tried to pop an empty stack";
      yield { type: "error", offset: this.offset, source: "", message };
    } else if (this.stack.length === 0) {
      yield token;
    } else {
      const top = this.peek(1);
      if (token.type === "block-scalar") {
        token.indent = "indent" in top ? top.indent : 0;
      } else if (token.type === "flow-collection" && top.type === "document") {
        token.indent = 0;
      }
      if (token.type === "flow-collection")
        fixFlowSeqItems(token);
      switch (top.type) {
        case "document":
          top.value = token;
          break;
        case "block-scalar":
          top.props.push(token);
          break;
        case "block-map": {
          const it = top.items[top.items.length - 1];
          if (it.value) {
            top.items.push({ start: [], key: token, sep: [] });
            this.onKeyLine = true;
            return;
          } else if (it.sep) {
            it.value = token;
          } else {
            Object.assign(it, { key: token, sep: [] });
            this.onKeyLine = !it.explicitKey;
            return;
          }
          break;
        }
        case "block-seq": {
          const it = top.items[top.items.length - 1];
          if (it.value)
            top.items.push({ start: [], value: token });
          else
            it.value = token;
          break;
        }
        case "flow-collection": {
          const it = top.items[top.items.length - 1];
          if (!it || it.value)
            top.items.push({ start: [], key: token, sep: [] });
          else if (it.sep)
            it.value = token;
          else
            Object.assign(it, { key: token, sep: [] });
          return;
        }
        /* istanbul ignore next should not happen */
        default:
          yield* this.pop();
          yield* this.pop(token);
      }
      if ((top.type === "document" || top.type === "block-map" || top.type === "block-seq") && (token.type === "block-map" || token.type === "block-seq")) {
        const last2 = token.items[token.items.length - 1];
        if (last2 && !last2.sep && !last2.value && last2.start.length > 0 && findNonEmptyIndex(last2.start) === -1 && (token.indent === 0 || last2.start.every((st) => st.type !== "comment" || st.indent < token.indent))) {
          if (top.type === "document")
            top.end = last2.start;
          else
            top.items.push({ start: last2.start });
          token.items.splice(-1, 1);
        }
      }
    }
  }
  *stream() {
    switch (this.type) {
      case "directive-line":
        yield { type: "directive", offset: this.offset, source: this.source };
        return;
      case "byte-order-mark":
      case "space":
      case "comment":
      case "newline":
        yield this.sourceToken;
        return;
      case "doc-mode":
      case "doc-start": {
        const doc = {
          type: "document",
          offset: this.offset,
          start: []
        };
        if (this.type === "doc-start")
          doc.start.push(this.sourceToken);
        this.stack.push(doc);
        return;
      }
    }
    yield {
      type: "error",
      offset: this.offset,
      message: `Unexpected ${this.type} token in YAML stream`,
      source: this.source
    };
  }
  *document(doc) {
    if (doc.value)
      return yield* this.lineEnd(doc);
    switch (this.type) {
      case "doc-start": {
        if (findNonEmptyIndex(doc.start) !== -1) {
          yield* this.pop();
          yield* this.step();
        } else
          doc.start.push(this.sourceToken);
        return;
      }
      case "anchor":
      case "tag":
      case "space":
      case "comment":
      case "newline":
        doc.start.push(this.sourceToken);
        return;
    }
    const bv = this.startBlockValue(doc);
    if (bv)
      this.stack.push(bv);
    else {
      yield {
        type: "error",
        offset: this.offset,
        message: `Unexpected ${this.type} token in YAML document`,
        source: this.source
      };
    }
  }
  *scalar(scalar) {
    if (this.type === "map-value-ind") {
      const prev = getPrevProps(this.peek(2));
      const start = getFirstKeyStartProps(prev);
      let sep;
      if (scalar.end) {
        sep = scalar.end;
        sep.push(this.sourceToken);
        delete scalar.end;
      } else
        sep = [this.sourceToken];
      const map2 = {
        type: "block-map",
        offset: scalar.offset,
        indent: scalar.indent,
        items: [{ start, key: scalar, sep }]
      };
      this.onKeyLine = true;
      this.stack[this.stack.length - 1] = map2;
    } else
      yield* this.lineEnd(scalar);
  }
  *blockScalar(scalar) {
    switch (this.type) {
      case "space":
      case "comment":
      case "newline":
        scalar.props.push(this.sourceToken);
        return;
      case "scalar":
        scalar.source = this.source;
        this.atNewLine = true;
        this.indent = 0;
        if (this.onNewLine) {
          let nl = this.source.indexOf("\n") + 1;
          while (nl !== 0) {
            this.onNewLine(this.offset + nl);
            nl = this.source.indexOf("\n", nl) + 1;
          }
        }
        yield* this.pop();
        break;
      /* istanbul ignore next should not happen */
      default:
        yield* this.pop();
        yield* this.step();
    }
  }
  *blockMap(map2) {
    const it = map2.items[map2.items.length - 1];
    switch (this.type) {
      case "newline":
        this.onKeyLine = false;
        if (it.value) {
          const end = "end" in it.value ? it.value.end : void 0;
          const last2 = Array.isArray(end) ? end[end.length - 1] : void 0;
          if (last2?.type === "comment")
            end?.push(this.sourceToken);
          else
            map2.items.push({ start: [this.sourceToken] });
        } else if (it.sep) {
          it.sep.push(this.sourceToken);
        } else {
          it.start.push(this.sourceToken);
        }
        return;
      case "space":
      case "comment":
        if (it.value) {
          map2.items.push({ start: [this.sourceToken] });
        } else if (it.sep) {
          it.sep.push(this.sourceToken);
        } else {
          if (this.atIndentedComment(it.start, map2.indent)) {
            const prev = map2.items[map2.items.length - 2];
            const end = prev?.value?.end;
            if (Array.isArray(end)) {
              arrayPushArray(end, it.start);
              end.push(this.sourceToken);
              map2.items.pop();
              return;
            }
          }
          it.start.push(this.sourceToken);
        }
        return;
    }
    if (this.indent >= map2.indent) {
      const atMapIndent = !this.onKeyLine && this.indent === map2.indent;
      const atNextItem = atMapIndent && (it.sep || it.explicitKey) && this.type !== "seq-item-ind";
      let start = [];
      if (atNextItem && it.sep && !it.value) {
        const nl = [];
        for (let i = 0; i < it.sep.length; ++i) {
          const st = it.sep[i];
          switch (st.type) {
            case "newline":
              nl.push(i);
              break;
            case "space":
              break;
            case "comment":
              if (st.indent > map2.indent)
                nl.length = 0;
              break;
            default:
              nl.length = 0;
          }
        }
        if (nl.length >= 2)
          start = it.sep.splice(nl[1]);
      }
      switch (this.type) {
        case "anchor":
        case "tag":
          if (atNextItem || it.value) {
            start.push(this.sourceToken);
            map2.items.push({ start });
            this.onKeyLine = true;
          } else if (it.sep) {
            it.sep.push(this.sourceToken);
          } else {
            it.start.push(this.sourceToken);
          }
          return;
        case "explicit-key-ind":
          if (!it.sep && !it.explicitKey) {
            it.start.push(this.sourceToken);
            it.explicitKey = true;
          } else if (atNextItem || it.value) {
            start.push(this.sourceToken);
            map2.items.push({ start, explicitKey: true });
          } else {
            this.stack.push({
              type: "block-map",
              offset: this.offset,
              indent: this.indent,
              items: [{ start: [this.sourceToken], explicitKey: true }]
            });
          }
          this.onKeyLine = true;
          return;
        case "map-value-ind":
          if (it.explicitKey) {
            if (!it.sep) {
              if (includesToken(it.start, "newline")) {
                Object.assign(it, { key: null, sep: [this.sourceToken] });
              } else {
                const start2 = getFirstKeyStartProps(it.start);
                this.stack.push({
                  type: "block-map",
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start: start2, key: null, sep: [this.sourceToken] }]
                });
              }
            } else if (it.value) {
              map2.items.push({ start: [], key: null, sep: [this.sourceToken] });
            } else if (includesToken(it.sep, "map-value-ind")) {
              this.stack.push({
                type: "block-map",
                offset: this.offset,
                indent: this.indent,
                items: [{ start, key: null, sep: [this.sourceToken] }]
              });
            } else if (isFlowToken(it.key) && !includesToken(it.sep, "newline")) {
              const start2 = getFirstKeyStartProps(it.start);
              const key = it.key;
              const sep = it.sep;
              sep.push(this.sourceToken);
              delete it.key;
              delete it.sep;
              this.stack.push({
                type: "block-map",
                offset: this.offset,
                indent: this.indent,
                items: [{ start: start2, key, sep }]
              });
            } else if (start.length > 0) {
              it.sep = it.sep.concat(start, this.sourceToken);
            } else {
              it.sep.push(this.sourceToken);
            }
          } else {
            if (!it.sep) {
              Object.assign(it, { key: null, sep: [this.sourceToken] });
            } else if (it.value || atNextItem) {
              map2.items.push({ start, key: null, sep: [this.sourceToken] });
            } else if (includesToken(it.sep, "map-value-ind")) {
              this.stack.push({
                type: "block-map",
                offset: this.offset,
                indent: this.indent,
                items: [{ start: [], key: null, sep: [this.sourceToken] }]
              });
            } else {
              it.sep.push(this.sourceToken);
            }
          }
          this.onKeyLine = true;
          return;
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar": {
          const fs = this.flowScalar(this.type);
          if (atNextItem || it.value) {
            map2.items.push({ start, key: fs, sep: [] });
            this.onKeyLine = true;
          } else if (it.sep) {
            this.stack.push(fs);
          } else {
            Object.assign(it, { key: fs, sep: [] });
            this.onKeyLine = true;
          }
          return;
        }
        default: {
          const bv = this.startBlockValue(map2);
          if (bv) {
            if (bv.type === "block-seq") {
              if (!it.explicitKey && it.sep && !includesToken(it.sep, "newline")) {
                yield* this.pop({
                  type: "error",
                  offset: this.offset,
                  message: "Unexpected block-seq-ind on same line with key",
                  source: this.source
                });
                return;
              }
            } else if (atMapIndent) {
              map2.items.push({ start });
            }
            this.stack.push(bv);
            return;
          }
        }
      }
    }
    yield* this.pop();
    yield* this.step();
  }
  *blockSequence(seq2) {
    const it = seq2.items[seq2.items.length - 1];
    switch (this.type) {
      case "newline":
        if (it.value) {
          const end = "end" in it.value ? it.value.end : void 0;
          const last2 = Array.isArray(end) ? end[end.length - 1] : void 0;
          if (last2?.type === "comment")
            end?.push(this.sourceToken);
          else
            seq2.items.push({ start: [this.sourceToken] });
        } else
          it.start.push(this.sourceToken);
        return;
      case "space":
      case "comment":
        if (it.value)
          seq2.items.push({ start: [this.sourceToken] });
        else {
          if (this.atIndentedComment(it.start, seq2.indent)) {
            const prev = seq2.items[seq2.items.length - 2];
            const end = prev?.value?.end;
            if (Array.isArray(end)) {
              arrayPushArray(end, it.start);
              end.push(this.sourceToken);
              seq2.items.pop();
              return;
            }
          }
          it.start.push(this.sourceToken);
        }
        return;
      case "anchor":
      case "tag":
        if (it.value || this.indent <= seq2.indent)
          break;
        it.start.push(this.sourceToken);
        return;
      case "seq-item-ind":
        if (this.indent !== seq2.indent)
          break;
        if (it.value || includesToken(it.start, "seq-item-ind"))
          seq2.items.push({ start: [this.sourceToken] });
        else
          it.start.push(this.sourceToken);
        return;
    }
    if (this.indent > seq2.indent) {
      const bv = this.startBlockValue(seq2);
      if (bv) {
        this.stack.push(bv);
        return;
      }
    }
    yield* this.pop();
    yield* this.step();
  }
  *flowCollection(fc) {
    const it = fc.items[fc.items.length - 1];
    if (this.type === "flow-error-end") {
      let top;
      do {
        yield* this.pop();
        top = this.peek(1);
      } while (top?.type === "flow-collection");
    } else if (fc.end.length === 0) {
      switch (this.type) {
        case "comma":
        case "explicit-key-ind":
          if (!it || it.sep)
            fc.items.push({ start: [this.sourceToken] });
          else
            it.start.push(this.sourceToken);
          return;
        case "map-value-ind":
          if (!it || it.value)
            fc.items.push({ start: [], key: null, sep: [this.sourceToken] });
          else if (it.sep)
            it.sep.push(this.sourceToken);
          else
            Object.assign(it, { key: null, sep: [this.sourceToken] });
          return;
        case "space":
        case "comment":
        case "newline":
        case "anchor":
        case "tag":
          if (!it || it.value)
            fc.items.push({ start: [this.sourceToken] });
          else if (it.sep)
            it.sep.push(this.sourceToken);
          else
            it.start.push(this.sourceToken);
          return;
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar": {
          const fs = this.flowScalar(this.type);
          if (!it || it.value)
            fc.items.push({ start: [], key: fs, sep: [] });
          else if (it.sep)
            this.stack.push(fs);
          else
            Object.assign(it, { key: fs, sep: [] });
          return;
        }
        case "flow-map-end":
        case "flow-seq-end":
          fc.end.push(this.sourceToken);
          return;
      }
      const bv = this.startBlockValue(fc);
      if (bv)
        this.stack.push(bv);
      else {
        yield* this.pop();
        yield* this.step();
      }
    } else {
      const parent = this.peek(2);
      if (parent.type === "block-map" && (this.type === "map-value-ind" && parent.indent === fc.indent || this.type === "newline" && !parent.items[parent.items.length - 1].sep)) {
        yield* this.pop();
        yield* this.step();
      } else if (this.type === "map-value-ind" && parent.type !== "flow-collection") {
        const prev = getPrevProps(parent);
        const start = getFirstKeyStartProps(prev);
        fixFlowSeqItems(fc);
        const sep = fc.end.splice(1, fc.end.length);
        sep.push(this.sourceToken);
        const map2 = {
          type: "block-map",
          offset: fc.offset,
          indent: fc.indent,
          items: [{ start, key: fc, sep }]
        };
        this.onKeyLine = true;
        this.stack[this.stack.length - 1] = map2;
      } else {
        yield* this.lineEnd(fc);
      }
    }
  }
  flowScalar(type) {
    if (this.onNewLine) {
      let nl = this.source.indexOf("\n") + 1;
      while (nl !== 0) {
        this.onNewLine(this.offset + nl);
        nl = this.source.indexOf("\n", nl) + 1;
      }
    }
    return {
      type,
      offset: this.offset,
      indent: this.indent,
      source: this.source
    };
  }
  startBlockValue(parent) {
    switch (this.type) {
      case "alias":
      case "scalar":
      case "single-quoted-scalar":
      case "double-quoted-scalar":
        return this.flowScalar(this.type);
      case "block-scalar-header":
        return {
          type: "block-scalar",
          offset: this.offset,
          indent: this.indent,
          props: [this.sourceToken],
          source: ""
        };
      case "flow-map-start":
      case "flow-seq-start":
        return {
          type: "flow-collection",
          offset: this.offset,
          indent: this.indent,
          start: this.sourceToken,
          items: [],
          end: []
        };
      case "seq-item-ind":
        return {
          type: "block-seq",
          offset: this.offset,
          indent: this.indent,
          items: [{ start: [this.sourceToken] }]
        };
      case "explicit-key-ind": {
        this.onKeyLine = true;
        const prev = getPrevProps(parent);
        const start = getFirstKeyStartProps(prev);
        start.push(this.sourceToken);
        return {
          type: "block-map",
          offset: this.offset,
          indent: this.indent,
          items: [{ start, explicitKey: true }]
        };
      }
      case "map-value-ind": {
        this.onKeyLine = true;
        const prev = getPrevProps(parent);
        const start = getFirstKeyStartProps(prev);
        return {
          type: "block-map",
          offset: this.offset,
          indent: this.indent,
          items: [{ start, key: null, sep: [this.sourceToken] }]
        };
      }
    }
    return null;
  }
  atIndentedComment(start, indent) {
    if (this.type !== "comment")
      return false;
    if (this.indent <= indent)
      return false;
    return start.every((st) => st.type === "newline" || st.type === "space");
  }
  *documentEnd(docEnd) {
    if (this.type !== "doc-mode") {
      if (docEnd.end)
        docEnd.end.push(this.sourceToken);
      else
        docEnd.end = [this.sourceToken];
      if (this.type === "newline")
        yield* this.pop();
    }
  }
  *lineEnd(token) {
    switch (this.type) {
      case "comma":
      case "doc-start":
      case "doc-end":
      case "flow-seq-end":
      case "flow-map-end":
      case "map-value-ind":
        yield* this.pop();
        yield* this.step();
        break;
      case "newline":
        this.onKeyLine = false;
      // fallthrough
      case "space":
      case "comment":
      default:
        if (token.end)
          token.end.push(this.sourceToken);
        else
          token.end = [this.sourceToken];
        if (this.type === "newline")
          yield* this.pop();
    }
  }
};

// node_modules/yaml/browser/dist/public-api.js
function parseOptions(options) {
  const prettyErrors = options.prettyErrors !== false;
  const lineCounter = options.lineCounter || prettyErrors && new LineCounter() || null;
  return { lineCounter, prettyErrors };
}
function parseDocument(source, options = {}) {
  const { lineCounter, prettyErrors } = parseOptions(options);
  const parser = new Parser(lineCounter?.addNewLine);
  const composer = new Composer(options);
  let doc = null;
  for (const _doc of composer.compose(parser.parse(source), true, source.length)) {
    if (!doc)
      doc = _doc;
    else if (doc.options.logLevel !== "silent") {
      doc.errors.push(new YAMLParseError(_doc.range.slice(0, 2), "MULTIPLE_DOCS", "Source contains multiple documents; please use YAML.parseAllDocuments()"));
      break;
    }
  }
  if (prettyErrors && lineCounter) {
    doc.errors.forEach(prettifyError(source, lineCounter));
    doc.warnings.forEach(prettifyError(source, lineCounter));
  }
  return doc;
}
function parse(src, reviver, options) {
  let _reviver = void 0;
  if (typeof reviver === "function") {
    _reviver = reviver;
  } else if (options === void 0 && reviver && typeof reviver === "object") {
    options = reviver;
  }
  const doc = parseDocument(src, options);
  if (!doc)
    return null;
  doc.warnings.forEach((warning) => warn(doc.options.logLevel, warning));
  if (doc.errors.length > 0) {
    if (doc.options.logLevel !== "silent")
      throw doc.errors[0];
    else
      doc.errors = [];
  }
  return doc.toJS(Object.assign({ reviver: _reviver }, options));
}
function stringify3(value, replacer, options) {
  let _replacer = null;
  if (typeof replacer === "function" || Array.isArray(replacer)) {
    _replacer = replacer;
  } else if (options === void 0 && replacer) {
    options = replacer;
  }
  if (typeof options === "string")
    options = options.length;
  if (typeof options === "number") {
    const indent = Math.round(options);
    options = indent < 1 ? void 0 : indent > 8 ? { indent: 8 } : { indent };
  }
  if (value === void 0) {
    const { keepUndefined } = options ?? replacer ?? {};
    if (!keepUndefined)
      return void 0;
  }
  if (isDocument(value) && !_replacer)
    return value.toString(options);
  return new Document(value, _replacer, options).toString(options);
}

// src/bounded.ts
function bounded(text, maxBytes) {
  const raw = new TextEncoder().encode(text);
  const total = raw.length;
  if (total <= maxBytes) {
    return { text, truncated: false, totalBytes: total };
  }
  let cut = new TextDecoder("utf-8", { fatal: false }).decode(raw.slice(0, maxBytes)).replace(/�+$/, "");
  const nl = cut.lastIndexOf("\n");
  if (nl !== -1) cut = cut.slice(0, nl);
  return { text: cut, truncated: true, totalBytes: total };
}

// src/pyformat.ts
function pyRepr(s) {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of s) {
    if (ch === "\\" || ch === quote) out += "\\" + ch;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "	") out += "\\t";
    else out += ch;
  }
  return out + quote;
}
function pyList(items) {
  return "[" + items.map(pyRepr).join(", ") + "]";
}
function pySorted(items) {
  return [...items].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

// src/pointer.ts
function resolvePointer(doc, pointer) {
  if (!pointer.startsWith("/")) {
    throw new Error(
      `section must be a JSON pointer starting with '/': ${pyRepr(pointer)}`
    );
  }
  let node = doc;
  let resolved = "";
  for (const rawToken of pointer.slice(1).split("/")) {
    const token = rawToken.replaceAll("~1", "/").replaceAll("~0", "~");
    if (isRecord(node) && Object.hasOwn(node, token)) {
      node = node[token];
    } else if (Array.isArray(node) && /^\d+$/.test(token) && Number(token) < node.length) {
      node = node[Number(token)];
    } else {
      let available;
      if (isRecord(node)) available = pySorted(Object.keys(node));
      else if (Array.isArray(node)) available = [`indexes 0..${node.length - 1}`];
      else available = [];
      throw new Error(
        `${pyRepr(token)} not found at ${pyRepr(resolved || "/")} in this artifact. Available there: ${pyList(available)}`
      );
    }
    resolved += "/" + rawToken;
  }
  return node;
}
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// src/events.ts
var isRecord2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var last = (ref) => String(isRecord2(ref) ? ref.$ref ?? "" : ref ?? "").split("/").pop() ?? "";
function cloudEventsType(doc, message) {
  let payload = message.payload;
  for (let hops = 0; hops < 5 && isRecord2(payload) && typeof payload.$ref === "string" && payload.$ref.startsWith("#/"); hops++) {
    try {
      payload = resolvePointer(doc, payload.$ref.slice(1));
    } catch {
      return null;
    }
  }
  const type = isRecord2(payload) && isRecord2(payload.properties) ? payload.properties.type : void 0;
  if (!isRecord2(type)) return null;
  if (typeof type.const === "string") return type.const;
  return Array.isArray(type.enum) && type.enum.length === 1 && typeof type.enum[0] === "string" ? type.enum[0] : null;
}
async function eventsOf(source, svc) {
  const out = /* @__PURE__ */ new Map();
  for (const a of artifacts(svc).filter((x) => x.kind === "asyncapi")) {
    const doc = await readYaml(source, svc, a.path) ?? {};
    const messages = isRecord2(doc.components) && isRecord2(doc.components.messages) ? doc.components.messages : {};
    const channels = isRecord2(doc.channels) ? doc.channels : {};
    const on = /* @__PURE__ */ new Map();
    for (const [key, channel] of Object.entries(channels)) {
      if (!isRecord2(channel)) continue;
      for (const [name, m] of Object.entries(isRecord2(channel.messages) ? channel.messages : {})) {
        const message = isRecord2(m) && typeof m.$ref === "string" ? last(m) : name;
        on.set(message, [...on.get(message) ?? [], key]);
      }
    }
    const address = (key) => isRecord2(channels[key]) && typeof channels[key].address === "string" ? channels[key].address : null;
    const add = (message, channel, operation, action) => {
      if (!isRecord2(messages[message])) return;
      const entry = {
        service: svc.name,
        message,
        address: channel === null ? null : address(channel),
        operation_id: operation,
        action,
        cloudevents_type: cloudEventsType(doc, messages[message])
      };
      out.set(`${entry.message}
${entry.address}
${entry.operation_id}`, entry);
    };
    const carried = /* @__PURE__ */ new Set();
    for (const [id, op] of Object.entries(isRecord2(doc.operations) ? doc.operations : {})) {
      if (!isRecord2(op)) continue;
      const channel = last(op.channel);
      const names = Array.isArray(op.messages) ? op.messages.map(last) : Object.keys(isRecord2(channels[channel]) && isRecord2(channels[channel].messages) ? channels[channel].messages : {});
      for (const name of names) {
        const at = isRecord2(channels[channel]) && isRecord2(channels[channel].messages) ? channels[channel].messages[name] : void 0;
        const message = isRecord2(at) && typeof at.$ref === "string" ? last(at) : name;
        carried.add(message);
        add(message, channel, id, typeof op.action === "string" ? op.action : null);
      }
    }
    for (const message of Object.keys(messages)) {
      if (carried.has(message)) continue;
      const keys = on.get(message) ?? [];
      if (keys.length === 0) add(message, null, null, null);
      for (const key of keys) add(message, key, null, null);
    }
  }
  return [...out.values()];
}
function eventsNamed(events, name) {
  return events.filter(
    (e) => e.message === name || e.address === name || e.operation_id === name || e.cloudevents_type === name
  );
}
function identifiers(events) {
  return events.map(({ service: _s, ...rest }) => rest);
}
function oneOf(events, name, key, on) {
  const values = pySorted(new Set(eventsNamed(events, name).flatMap((e) => e[key] === null ? [] : [e[key]])));
  if (values.length <= 1) return values[0];
  const what = key === "message" ? "messages" : key === "operation_id" ? "operations" : "channels";
  throw new Error(`${pyRepr(name)} names ${values.length} ${what} on ${on}: ${pyList(values)}. Pass one of them.`);
}

// src/gherkin.ts
var SCENARIO_KEYWORDS = ["Scenario:", "Scenario Outline:", "Scenario Template:", "Example:"];
var STEP_RE = /^(Given|When|Then|And|But|\*)(\s|$)/;
function docstringLines(lines) {
  const data = lines.map(() => false);
  let lastStep = false;
  for (let i = 0; i < lines.length; i++) {
    const stripped = lines[i].trim();
    const fence = stripped.startsWith('"""') ? '"""' : stripped.startsWith("```") ? "```" : null;
    if (fence && lastStep) {
      let close = i + 1;
      while (close < lines.length && !lines[close].trim().startsWith(fence)) close += 1;
      if (close < lines.length) {
        for (let j = i; j <= close; j++) data[j] = true;
        i = close;
        lastStep = false;
        continue;
      }
    }
    if (stripped && !stripped.startsWith("#")) lastStep = STEP_RE.test(stripped);
  }
  return data;
}
function operationTags(block) {
  const ids = [];
  for (const line of block.split("\n")) {
    const stripped = line.trim();
    if (!stripped.startsWith("@")) {
      if (stripped && !stripped.startsWith("#")) break;
      continue;
    }
    for (const m of stripped.matchAll(/@operation:([\w.-]+)/g)) if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}
function splitGherkin(text) {
  const lines = text.match(/[^\n]*\n|[^\n]+/g) ?? [];
  let headerEnd = lines.length;
  const spans = [];
  let rule = null;
  const blockStart = (i) => {
    let start = i;
    while (start > 0) {
      const prev = lines[start - 1].trim();
      if (prev.startsWith("@") || prev.startsWith("#")) start -= 1;
      else break;
    }
    return start;
  };
  const closeRunning = (at) => {
    const last2 = spans[spans.length - 1];
    if (last2) last2.end = Math.min(last2.end, at);
  };
  const text_ = (from, to) => lines.slice(from, to).join("").replace(/\n+$/, "");
  const data = docstringLines(lines);
  for (let i = 0; i < lines.length; i++) {
    if (data[i]) continue;
    const stripped = lines[i].trim();
    if (SCENARIO_KEYWORDS.some((k) => stripped.startsWith(k))) {
      const start = blockStart(i);
      headerEnd = Math.min(headerEnd, start);
      closeRunning(start);
      if (rule && rule.end === null) rule.end = start;
      const name = stripped.slice(stripped.indexOf(":") + 1).trim();
      spans.push({
        name,
        start,
        end: lines.length,
        rule: rule ? text_(rule.start, rule.end) : void 0
      });
    } else if (stripped.startsWith("Rule:")) {
      const start = blockStart(i);
      headerEnd = Math.min(headerEnd, start);
      closeRunning(start);
      rule = { start, end: null };
    } else if (stripped.startsWith("Background:")) {
      if (!rule || rule.end !== null) closeRunning(blockStart(i));
    }
  }
  const header = text_(0, headerEnd);
  const featureTags = operationTags(header);
  return {
    header,
    scenarios: spans.map((s) => {
      const gherkin = text_(s.start, s.end);
      const own = operationTags(gherkin);
      const out = {
        name: s.name,
        gherkin,
        operations: [...featureTags, ...own.filter((id) => !featureTags.includes(id))]
      };
      if (s.rule !== void 0) out.rule = s.rule;
      return out;
    })
  };
}

// src/source/types.ts
var ArtifactMissingError = class extends Error {
};

// src/unreadable.ts
var UnreadableError = class extends Error {
  constructor(path, reason) {
    super(`${path} is not readable YAML: ${reason}`);
    this.path = path;
    this.reason = reason;
  }
  path;
  reason;
};
function reasonOf(err) {
  const text = err instanceof Error ? err.message : String(err);
  return text.split("\n")[0].replace(/:$/, "");
}
function parseNamed(text, path) {
  try {
    return parse(text);
  } catch (err) {
    throw new UnreadableError(path, reasonOf(err));
  }
}
var UnreadableLog = class {
  standing = /* @__PURE__ */ new Map();
  passing = /* @__PURE__ */ new Map();
  /** A manifest or suite file: unreadable until it next reads cleanly. */
  set(path, error) {
    if (error === null) this.standing.delete(path);
    else this.standing.set(path, error);
  }
  /** Forget the standing entries under a prefix, before re-reading them. */
  clear(match) {
    for (const p of [...this.standing.keys()]) if (match(p)) this.standing.delete(p);
  }
  /** An artifact met while answering one call. */
  note(path, error) {
    this.passing.set(path, error);
  }
  /** A new call: what an earlier one met is not this one's to report. */
  begin() {
    this.passing.clear();
  }
  list() {
    return [...this.standing, ...this.passing].map(([path, error]) => ({ path, error })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }
};

// src/core.ts
var GATED_KINDS = /* @__PURE__ */ new Set(["asyncapi", "openapi", "data-contract", "feature", "slo"]);
var SEARCH_KINDS = /* @__PURE__ */ new Set([
  "asyncapi",
  "openapi",
  "data-contract",
  "feature",
  "slo",
  "doc",
  "manifest",
  "concept",
  "client",
  "team",
  "domain",
  "external"
]);
var STOP_WORDS = new Set(
  "a an and are as at be by do does for from how in is it its of on or that the this to what when where which who why with".split(" ")
);
var DEFAULT_MAX_BYTES = 5e4;
function artifacts(svc) {
  return svc.manifest.artifacts ?? [];
}
function artifactMeta(svc, path) {
  for (const a of artifacts(svc)) {
    if (a.path === path) return a;
  }
  const declared = artifacts(svc).map((a) => a.path);
  throw new Error(
    `${pyRepr(path)} is not declared by service ${pyRepr(svc.name)}. Declared artifacts: ${pyList(declared)}`
  );
}
var FEW = 30;
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}
function nearest(wanted, names, count = 5) {
  const w = wanted.toLowerCase();
  return names.map((name) => {
    const n = name.toLowerCase();
    const within = w.length > 1 && (n.includes(w) || w.includes(n)) ? 0 : 1;
    return { name, within, apart: distance(w, n) };
  }).sort((a, b) => a.within - b.within || a.apart - b.apart || (a.name < b.name ? -1 : 1)).slice(0, count).map((x) => x.name);
}
function noSuch(what, wanted, names, label, lister) {
  const all = pySorted(names);
  if (all.length <= FEW) return `No ${what} ${pyRepr(wanted)}. ${label}: ${pyList(all)}`;
  return `No ${what} ${pyRepr(wanted)}. Nearest of ${all.length}: ${pyList(nearest(wanted, all))}. ${lister} names them all.`;
}
function spelled(wanted, names) {
  const all = [...names];
  if (all.includes(wanted)) return wanted;
  const same = all.filter((n) => n.toLowerCase() === wanted.toLowerCase());
  return same.length === 1 ? same[0] : void 0;
}
var GETTER = {
  service: "get_service(service=",
  client: "get_client(client=",
  domain: "get_domain(domain=",
  team: "get_team(team="
};
async function otherKind(source, name, kind) {
  const article = (k2) => k2 === "external system" ? "an" : "a";
  const found = [];
  const hit = (k2, names) => {
    const as2 = k2 === kind ? void 0 : spelled(name, names);
    if (as2) found.push([k2, as2, `${GETTER[k2]}${pyRepr(as2)}) describes it.`]);
  };
  hit("service", (await source.loadServices()).keys());
  hit("client", (await clientIndex(source)).keys());
  hit("domain", (await domainIndex(source))?.keys() ?? []);
  hit("team", (await teamIndex(source))?.keys() ?? []);
  if (found.length === 0) return void 0;
  const [k, as, see] = found[0];
  return `${pyRepr(as)} is ${article(k)} ${k}, not ${article(kind)} ${kind}: ${see}`;
}
async function service(source, wanted) {
  const services = await source.loadServices();
  const name = spelled(wanted, services.keys()) ?? wanted;
  const svc = services.get(name);
  if (!svc) {
    const broken = source.unreadable.list().find((u) => u.path === `${name}/service.yaml`);
    if (broken) throw new UnreadableError(broken.path, broken.error);
    const outside = (await externalList(source)).find((e) => e.name === name);
    if (outside) {
      throw new Error(
        `'${name}' is an external system, not a service: the suite declares that it depends on ${outside.title} and holds no contract of record for it, so there is nothing here to read or change. get_system lists what the services use of it, and who here to talk to.`
      );
    }
    const other = await otherKind(source, name, "service");
    if (other) throw new Error(other);
    throw new Error(noSuch("service", name, services.keys(), "Services", "list_services"));
  }
  return svc;
}
async function readYaml(source, svc, path) {
  return parseNamed(await read(source, svc, path), `${svc.dir}/${path}`);
}
function skippable(source, err) {
  if (err instanceof ArtifactMissingError) return true;
  if (err instanceof UnreadableError) {
    source.unreadable.note(err.path, err.reason);
    return true;
  }
  return false;
}
async function read(source, svc, path) {
  artifactMeta(svc, path);
  return source.readFile(svc, path);
}
function isGated(a) {
  return "gated" in a && a.gated !== void 0 ? a.gated : GATED_KINDS.has(a.kind);
}
function summaryOf(v) {
  return typeof v === "string" ? v.trim() : "";
}
function utf8Len(text) {
  return new TextEncoder().encode(text).length;
}
function splitLines2(text) {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}
function lifecycle(m) {
  const status = m.status === "draft" || m.status === "deprecated" ? m.status : "published";
  return status === "deprecated" ? { status, deprecation: summaryOf(m.deprecation) } : { status };
}
var SERVICES_PAGE = 100;
var SERVICES_PAGE_MAX = 500;
async function listServices(source, args = {}) {
  const { domain = null, team = null, status = null } = args;
  const all = [...(await source.loadServices()).values()];
  if (status !== null && !["draft", "published", "deprecated"].includes(status)) {
    throw new Error(`Unknown status ${pyRepr(status)}. A service is draft, published or deprecated.`);
  }
  const named = (key, value, what, lister) => {
    const inUse = new Set(all.map((s) => String(s.manifest[key] ?? "")).filter(Boolean));
    if (!inUse.has(value)) throw new Error(noSuch(`service with ${what}`, value, inUse, `In use`, lister));
  };
  if (domain !== null) named("domain", domain, "the domain", "list_domains");
  if (team !== null) named("owner", team, "the owner", "list_teams");
  const limit = Math.max(1, Math.min(args.limit ?? SERVICES_PAGE, SERVICES_PAGE_MAX));
  const offset = Math.max(0, args.offset ?? 0);
  const matching = all.filter(
    (s) => (domain === null || s.manifest.domain === domain) && (team === null || s.manifest.owner === team) && (status === null || lifecycle(s.manifest).status === status)
  );
  const out = [];
  for (const svc of matching.slice(offset, offset + limit)) {
    const m = svc.manifest;
    out.push({
      name: svc.name,
      title: m.title ?? svc.name,
      domain: m.domain ?? "",
      owner: m.owner ?? "",
      version: m.version != null ? String(m.version) : null,
      ...lifecycle(m),
      summary: summaryOf(m.summary),
      artifact_count: artifacts(svc).length
    });
  }
  const next = offset + out.length;
  const more = next < matching.length;
  return {
    services: out,
    total: matching.length,
    returned: out.length,
    truncated: more,
    ...offset > 0 ? { offset } : {},
    ...more ? {
      next_offset: next,
      note: `These are ${out.length} of ${matching.length} services. Pass offset=${next} for the next, or narrow with domain=, team= or status=. get_system and list_domains describe the whole in less.`
    } : {}
  };
}
async function serviceSlos(source, svc) {
  const out = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "slo")) {
    let doc;
    try {
      doc = await readYaml(source, svc, a.path);
    } catch (err) {
      skippable(source, err);
      continue;
    }
    const spec = doc?.spec ?? {};
    const label = doc?.metadata?.labels?.operation;
    const operations = label == null ? [] : (Array.isArray(label) ? label : [label]).map(String);
    const w = Array.isArray(spec.timeWindow) ? spec.timeWindow[0] ?? {} : {};
    out.push({
      name: String(doc?.metadata?.name ?? ""),
      path: a.path,
      title: String(doc?.metadata?.displayName ?? doc?.metadata?.name ?? ""),
      about: operations.length ? "operation" : "service",
      operations,
      window: w.duration ? `${w.duration} ${w.isRolling ? "rolling" : "calendar"}` : "",
      objectives: (Array.isArray(spec.objectives) ? spec.objectives : []).map((o) => ({
        title: String(o?.displayName ?? ""),
        target: typeof o?.target === "number" ? o.target : typeof o?.targetPercent === "number" ? Number((o.targetPercent / 100).toPrecision(12)) : null,
        op: typeof o?.op === "string" ? o.op : null,
        value: typeof o?.value === "number" ? o.value : null
      }))
    });
  }
  return out;
}
async function getService(source, name) {
  const svc = await service(source, name);
  const m = svc.manifest;
  const slos = await serviceSlos(source, svc);
  const team = reach(await teamIndex(source), m.owner);
  const declared = typeof m.domain === "string" ? (await domainIndex(source))?.get(m.domain) : void 0;
  const used = await usedBy(source, svc);
  const outside = (await externalList(source)).map((e) => ({
    external: e.name,
    title: e.title,
    consumes: e.channels.map((c) => c.address).filter((a) => (m.consumes ?? []).includes(a)),
    calls: externalCallsOf(m).filter((c) => c.external === e.name).map((c) => c.operation)
  })).filter((e) => e.consumes.length || e.calls.length);
  return {
    name: svc.name,
    title: m.title ?? svc.name,
    domain: m.domain ?? "",
    owner: m.owner ?? "",
    version: m.version != null ? String(m.version) : null,
    ...lifecycle(m),
    summary: summaryOf(m.summary),
    // Where the code is, when the manifest says.
    ...typeof m.implementationRepo === "string" && m.implementationRepo ? { implementation_repo: m.implementationRepo } : {},
    team: team ?? null,
    in_domain: declared ? { name: declared.name, title: declared.title, owner: declared.owner } : null,
    produces: m.produces ?? [],
    consumes: m.consumes ?? [],
    // The HTTP operations it uses of other services, and who uses it.
    calls: callsOf(m),
    // What it takes from, and calls on, systems outside the suite.
    uses_external: outside,
    called_by: used.called_by,
    clients: used.clients,
    artifacts: artifacts(svc).map((a) => ({
      kind: a.kind,
      path: a.path,
      version: a.version ?? null,
      gated: isGated(a),
      summary: summaryOf(a.summary)
    })),
    slos
  };
}
async function teamIndex(source) {
  const doc = await source.loadTeams();
  if (doc === null) return null;
  const out = /* @__PURE__ */ new Map();
  for (const raw of Array.isArray(doc.teams) ? doc.teams : []) {
    if (typeof raw?.name !== "string") continue;
    out.set(raw.name, {
      name: raw.name,
      title: typeof raw.title === "string" ? raw.title : raw.name,
      summary: summaryOf(raw.summary),
      contacts: (Array.isArray(raw.contacts) ? raw.contacts : []).filter((c) => c && typeof c.kind === "string" && c.address != null).map((c) => ({
        kind: c.kind,
        address: String(c.address),
        ...typeof c.url === "string" && /^https?:\/\//.test(c.url) ? { url: c.url } : {}
      })),
      links: (Array.isArray(raw.links) ? raw.links : []).filter((l) => l && typeof l.title === "string" && typeof l.url === "string").map((l) => ({ title: l.title, url: l.url }))
    });
  }
  return out;
}
function reach(teams, owner) {
  const team = typeof owner === "string" ? teams?.get(owner) : void 0;
  return team ? { name: team.name, title: team.title, contacts: team.contacts } : void 0;
}
async function talkTo(source, names, clientNames = []) {
  const teams = await teamIndex(source);
  if (teams === null) return [];
  const services = await source.loadServices();
  const out = [];
  for (const name of names) {
    const team = reach(teams, services.get(name)?.manifest.owner);
    if (team) out.push({ service: name, team });
  }
  if (clientNames.length) {
    const clients = await clientIndex(source);
    for (const name of clientNames) {
      const client = clients.get(name);
      const team = reach(teams, client?.owner);
      if (client && team) {
        out.push({
          client: name,
          ...client.external ? { external: true } : {},
          team
        });
      }
    }
  }
  return out;
}
function journeysOf(raw) {
  const files = raw.journey_files ?? {};
  return (Array.isArray(raw.journeys) ? raw.journeys : []).filter((j) => j && str(j.path)).map((j) => {
    const text = typeof files[j.path] === "string" ? files[j.path] : null;
    return {
      path: j.path,
      version: j.version != null ? String(j.version) : null,
      summary: summaryOf(j.summary),
      text,
      scenarios: text === null ? [] : splitGherkin(text).scenarios.map((s) => ({ name: s.name, operations: s.operations }))
    };
  });
}
var str = (v) => typeof v === "string" && v.trim() !== "";
function callsOf(manifest) {
  return (Array.isArray(manifest.calls) ? manifest.calls : []).filter((c) => c && str(c.service) && str(c.operation)).map((c) => ({ service: c.service, operation: c.operation }));
}
async function externalList(source) {
  const list = (v) => Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  return (await source.loadExternals()).map((raw) => ({
    name: String(raw.name),
    title: str(raw.title) ? raw.title : String(raw.name),
    owner: str(raw.owner) ? raw.owner : "",
    summary: summaryOf(raw.summary),
    contact: str(raw.contact) ? raw.contact : "",
    channels: list(raw.channels).filter((c) => str(c.address)).map((c) => ({ address: String(c.address), summary: summaryOf(c.summary) })),
    operations: list(raw.operations).filter((o) => str(o.id)).map((o) => ({ id: String(o.id), summary: summaryOf(o.summary) }))
  }));
}
function externalCallsOf(manifest) {
  return (Array.isArray(manifest.calls) ? manifest.calls : []).filter((c) => c && str(c.external) && !str(c.service) && str(c.operation)).map((c) => ({ external: c.external, operation: c.operation }));
}
async function clientIndex(source) {
  const out = /* @__PURE__ */ new Map();
  for (const raw of await source.loadClients()) {
    if (!str(raw.name)) continue;
    out.set(raw.name, {
      name: raw.name,
      title: str(raw.title) ? raw.title : raw.name,
      version: raw.version != null ? String(raw.version) : null,
      type: str(raw.type) ? raw.type : "",
      external: raw.external === true,
      owner: str(raw.owner) ? raw.owner : "",
      domain: str(raw.domain) ? raw.domain : "",
      summary: summaryOf(raw.summary),
      calls: callsOf(raw),
      consumes: (Array.isArray(raw.consumes) ? raw.consumes : []).filter(str),
      reads: (Array.isArray(raw.reads) ? raw.reads : []).filter((r) => r && str(r.service) && str(r.path)).map((r) => ({ service: r.service, path: r.path })),
      journeys: journeysOf(raw)
    });
  }
  return out;
}
async function journeysTaking(source, service2, operation) {
  const out = [];
  for (const client of (await clientIndex(source)).values()) {
    if (!client.calls.some((c) => c.service === service2 && c.operation === operation)) continue;
    for (const j of client.journeys) {
      const scenarios = j.scenarios.filter((s) => s.operations.includes(operation)).map((s) => s.name);
      if (scenarios.length) out.push({ client: client.name, path: j.path, scenarios });
    }
  }
  return out;
}
async function callersOf(source, service2, operation) {
  const hit = (calls) => calls.some((c) => c.service === service2 && c.operation === operation);
  return {
    services: pySorted(
      [...(await source.loadServices()).values()].filter((s) => hit(callsOf(s.manifest))).map((s) => s.name)
    ),
    clients: pySorted([...(await clientIndex(source)).values()].filter((c) => hit(c.calls)).map((c) => c.name))
  };
}
async function clientsConsuming(source, address) {
  return pySorted([...(await clientIndex(source)).values()].filter((c) => c.consumes.includes(address)).map((c) => c.name));
}
async function usedBy(source, svc) {
  const produces = svc.manifest.produces ?? [];
  const called_by = pySorted(
    [...(await source.loadServices()).values()].filter((s) => callsOf(s.manifest).some((c) => c.service === svc.name)).map((s) => s.name)
  );
  const clients = pySorted(
    [...(await clientIndex(source)).values()].filter(
      (c) => c.calls.some((x) => x.service === svc.name) || c.reads.some((x) => x.service === svc.name) || c.consumes.some((a) => produces.includes(a))
    ).map((c) => c.name)
  );
  return { called_by, clients };
}
async function listClients(source) {
  const clients = [...(await clientIndex(source)).values()];
  return {
    present: clients.length > 0,
    clients: clients.map((c) => ({
      name: c.name,
      title: c.title,
      version: c.version,
      type: c.type,
      ...c.external ? { external: true } : {},
      owner: c.owner,
      domain: c.domain,
      summary: c.summary,
      uses: pySorted(/* @__PURE__ */ new Set([...c.calls.map((x) => x.service), ...c.reads.map((x) => x.service)]))
    })),
    ...clients.length ? {} : {
      note: "This suite declares no clients (specs/<name>/client.yaml), so only services are known to use its contracts. A UI or partner may still depend on them."
    }
  };
}
async function getClient(source, wanted, journey = null) {
  const clients = await clientIndex(source);
  const name = spelled(wanted, clients.keys()) ?? wanted;
  const client = clients.get(name);
  if (!client) {
    const other = await otherKind(source, name, "client");
    if (other) throw new Error(other);
    throw new Error(noSuch("client", name, clients.keys(), "Clients", "list_clients"));
  }
  if (journey !== null) {
    const found = client.journeys.find((j) => j.path === journey);
    if (!found || found.text === null) {
      throw new Error(
        `No journey ${pyRepr(journey)} on ${pyRepr(name)}. Journeys: ${pyList(client.journeys.map((j) => j.path))}`
      );
    }
    return {
      client: client.name,
      path: found.path,
      version: found.version,
      gated: true,
      authority: "requirement of record",
      summary: found.summary,
      scenarios: found.scenarios,
      gherkin: found.text,
      note: "A journey is what this client's users do, across the services it calls. It is gated: changing it is a versioned change in the spec repo. What each operation promises is in its service's feature files (get_acceptance_criteria)."
    };
  }
  const team = reach(await teamIndex(source), client.owner);
  const services = [...(await source.loadServices()).values()];
  const from = (address) => pySorted(services.filter((s) => (s.manifest.produces ?? []).includes(address)).map((s) => s.name));
  const dependsOn = pySorted(
    /* @__PURE__ */ new Set(
      [
        ...client.calls.map((c) => c.service),
        ...client.reads.map((r) => r.service),
        ...client.consumes.flatMap(from)
      ]
    )
  );
  const talk = await talkTo(source, dependsOn);
  return {
    name: client.name,
    title: client.title,
    // Its release is <name>/v<version>; null when it is not released.
    version: client.version,
    type: client.type,
    external: client.external,
    owner: client.owner,
    domain: client.domain,
    summary: client.summary,
    team: team ?? null,
    calls: client.calls,
    consumes: client.consumes.map((address) => ({ address, produced_by: from(address) })),
    reads: client.reads,
    // Its journeys, by scenario; get_client(client, journey=path) gives one in full.
    journeys: client.journeys.map((j) => ({
      path: j.path,
      version: j.version,
      summary: j.summary,
      scenarios: j.scenarios
    })),
    depends_on: dependsOn,
    // The teams behind what it uses: who it hears from when a contract changes.
    talk_to: talk,
    note: "A client publishes no contract. Everything it uses is listed here; a change to any of it reaches this client." + (client.version ? ` It is released as ${client.name}/v${client.version}: its own repository pins its journeys by that tag.` : "")
  };
}
var NO_TEAMS = "This suite has no teams.yaml, so a service's owner is a bare name. list_services gives each service's owner.";
async function owned(source, team) {
  return pySorted([...(await source.loadServices()).values()].filter((s) => s.manifest.owner === team).map((s) => s.name));
}
async function listTeams(source) {
  const teams = await teamIndex(source);
  if (teams === null) return { present: false, teams: [], note: NO_TEAMS };
  const out = [];
  for (const team of teams.values()) {
    out.push({
      name: team.name,
      title: team.title,
      summary: team.summary,
      contacts: team.contacts,
      services: await owned(source, team.name)
    });
  }
  return { present: true, teams: out };
}
async function getTeam(source, wanted) {
  const teams = await teamIndex(source);
  if (teams === null) throw new Error(NO_TEAMS);
  const name = spelled(wanted, teams.keys()) ?? wanted;
  const team = teams.get(name);
  if (!team) {
    const other = await otherKind(source, name, "team");
    if (other) throw new Error(other);
    throw new Error(noSuch("team", name, teams.keys(), "Teams", "list_teams"));
  }
  const services = await source.loadServices();
  const mine = [...services.values()].filter((s) => s.manifest.owner === team.name);
  const produces = pySorted(new Set(mine.flatMap((s) => s.manifest.produces ?? [])));
  const consumes = pySorted(new Set(mine.flatMap((s) => s.manifest.consumes ?? [])));
  const others = [...services.values()].filter((s) => s.manifest.owner !== team.name);
  const neighbours = (theirs, ours) => pySorted(
    new Set(
      others.filter((s) => (s.manifest[theirs] ?? []).some((a) => ours.includes(a))).map((s) => String(s.manifest.owner ?? "")).filter(Boolean)
    )
  );
  const ownedClients = pySorted([...(await clientIndex(source)).values()].filter((c) => c.owner === team.name).map((c) => c.name));
  const managed = pySorted((await externalList(source)).filter((e) => e.owner === team.name).map((e) => e.name));
  return {
    ...team,
    services: mine.map((s) => ({
      name: s.name,
      title: s.manifest.title ?? s.name,
      version: s.manifest.version != null ? String(s.manifest.version) : null,
      ...lifecycle(s.manifest)
    })),
    clients: ownedClients,
    // The systems outside the suite whose relationship this team manages.
    externals: managed,
    produces,
    consumes,
    // Who reads what this team publishes, and whose events it reads.
    consumed_by_teams: neighbours("consumes", produces),
    depends_on_teams: neighbours("produces", consumes)
  };
}
async function domainIndex(source) {
  const doc = await source.loadDomains();
  if (doc === null) return null;
  const out = /* @__PURE__ */ new Map();
  for (const raw of Array.isArray(doc.domains) ? doc.domains : []) {
    if (typeof raw?.name !== "string") continue;
    out.set(raw.name, {
      name: raw.name,
      title: typeof raw.title === "string" ? raw.title : raw.name,
      summary: summaryOf(raw.summary),
      owner: typeof raw.owner === "string" ? raw.owner : ""
    });
  }
  return out;
}
async function conceptList(source) {
  const out = [];
  const str2 = (v) => typeof v === "string" ? v : "";
  const list = (v) => Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  for (const [domain, doc] of await source.loadConcepts()) {
    for (const raw of list(doc.concepts)) {
      if (typeof raw.name !== "string") continue;
      out.push({
        domain,
        name: raw.name,
        title: str2(raw.title) || raw.name,
        definition: summaryOf(raw.definition),
        owner: typeof raw.owner === "string" ? raw.owner : null,
        external: raw.external === true,
        identified_by: typeof raw.identified_by === "string" ? raw.identified_by : null,
        rules: list(raw.rules).filter((r) => typeof r.id === "string").map((r) => ({ id: `${domain}.${raw.name}.${r.id}`, statement: summaryOf(r.statement) })),
        terms: list(raw.terms).filter((t) => typeof t.name === "string").map((t) => ({ name: t.name, definition: summaryOf(t.definition) })),
        relationships: list(raw.relationships).filter((r) => typeof r.to === "string").map((r) => ({ to: r.to.includes("/") ? r.to : `${domain}/${r.to}`, as: str2(r.as) })),
        represented_by: list(raw.represented_by)
      });
    }
  }
  return out;
}
function conceptEntry(c, teams, services) {
  const team = c.owner ? reach(teams, services.get(c.owner)?.manifest.owner) : void 0;
  return {
    concept: `${c.domain}/${c.name}`,
    domain: c.domain,
    name: c.name,
    title: c.title,
    definition: c.definition,
    ...c.external ? { external: true } : { owner: c.owner },
    team: team ?? null,
    ...c.identified_by ? { identified_by: c.identified_by } : {},
    relationships: c.relationships,
    terms: c.terms,
    rules: c.rules,
    path: `concepts/${c.domain}.yaml`
  };
}
var NO_DOMAINS = "This suite has no domains.yaml, so a service's domain is a bare label. list_services gives each service's domain.";
async function listDomains(source) {
  const domains = await domainIndex(source);
  if (domains === null) return { present: false, domains: [], note: NO_DOMAINS };
  const services = [...(await source.loadServices()).values()];
  return {
    present: true,
    domains: [...domains.values()].map((d) => ({
      ...d,
      services: pySorted(services.filter((s) => s.manifest.domain === d.name).map((s) => s.name))
    }))
  };
}
async function getDomain(source, wanted) {
  const domains = await domainIndex(source);
  if (domains === null) throw new Error(NO_DOMAINS);
  const name = spelled(wanted, domains.keys()) ?? wanted;
  const domain = domains.get(name);
  if (!domain) {
    const other = await otherKind(source, name, "domain");
    if (other) throw new Error(other);
    throw new Error(noSuch("domain", name, domains.keys(), "Domains", "list_domains"));
  }
  const all = [...(await source.loadServices()).values()];
  const inside = all.filter((s) => s.manifest.domain === domain.name);
  const outside = all.filter((s) => s.manifest.domain !== domain.name);
  const produces = pySorted(new Set(inside.flatMap((s) => s.manifest.produces ?? [])));
  const consumes = pySorted(new Set(inside.flatMap((s) => s.manifest.consumes ?? [])));
  const neighbours = (theirs, ours) => pySorted(
    new Set(
      outside.filter((s) => (s.manifest[theirs] ?? []).some((a) => ours.includes(a))).map((s) => String(s.manifest.domain ?? "")).filter(Boolean)
    )
  );
  const team = reach(await teamIndex(source), domain.owner);
  const domainClients = pySorted([...(await clientIndex(source)).values()].filter((c) => c.domain === domain.name).map((c) => c.name));
  const concepts = (await conceptList(source)).filter((c) => c.domain === domain.name);
  return {
    ...domain,
    team: team ?? null,
    services: inside.map((s) => ({
      name: s.name,
      title: s.manifest.title ?? s.name,
      owner: s.manifest.owner ?? "",
      version: s.manifest.version != null ? String(s.manifest.version) : null,
      ...lifecycle(s.manifest)
    })),
    clients: domainClients,
    // The domain's own language, where it has a concepts file:
    // search_specs(kind="concept") gives each in full.
    concepts: concepts.map((c) => ({ name: c.name, title: c.title })),
    produces,
    consumes,
    // Who reads what this domain publishes, and whose events it reads.
    consumed_by_domains: neighbours("consumes", produces),
    depends_on_domains: neighbours("produces", consumes)
  };
}
var EXTERNALS_NOTE = "An external system is declared, not specified: it is not this suite's to change, so it has no version and no contract of record here. What is listed is what the services use of it, and the team that manages the relationship.";
async function externalsInUse(source) {
  const externals = await externalList(source);
  if (!externals.length) return [];
  const services = [...(await source.loadServices()).values()];
  const teams = await teamIndex(source);
  return externals.map((e) => {
    const team = reach(teams, e.owner);
    return {
      name: e.name,
      title: e.title,
      summary: e.summary,
      owner: e.owner,
      ...e.contact ? { contact: e.contact } : {},
      team: team ?? null,
      sends: e.channels.map((c) => ({
        address: c.address,
        summary: c.summary,
        consumed_by: pySorted(services.filter((s) => (s.manifest.consumes ?? []).includes(c.address)).map((s) => s.name))
      })),
      offers: e.operations.map((o) => ({
        operation_id: o.id,
        summary: o.summary,
        called_by: pySorted(
          services.filter((s) => externalCallsOf(s.manifest).some((c) => c.external === e.name && c.operation === o.id)).map((s) => s.name)
        )
      }))
    };
  });
}
async function getSystem(source) {
  const system = await source.loadSystem();
  const services = await source.loadServices();
  const externals = await externalsInUse(source);
  const serving = await source.serving();
  if (system === null) {
    return {
      present: false,
      // A fetch holds one service and no system.yaml: that is not a suite without one.
      ...serving.view === "pin" ? {
        note: "pins" in serving ? `This is the fetch of ${serving.pins.map((p) => p.release).join(", ")}, which holds those and not the suite's system.yaml.` : `This is the fetch of ${serving.release}, which holds that service and not the suite's system.yaml.`
      } : {},
      serving,
      service_count: services.size,
      externals,
      ...externals.length ? { externals_note: EXTERNALS_NOTE } : {},
      ...serving.view === "pin" ? {} : { note: "This suite has no system.yaml. Use list_services for what it contains." }
    };
  }
  return {
    present: true,
    name: system.name ?? null,
    title: system.title ?? null,
    // No longer part of the model (list_domains has the system's domains):
    // what an older system.yaml still says, until the next major drops the key.
    domain: system.domain ?? null,
    org: system.org ?? null,
    mcp: system.mcp ?? null,
    summary: summaryOf(system.summary),
    // Where these specs are read from, and the commit or release they are at.
    serving,
    service_count: services.size,
    externals,
    ...externals.length ? { externals_note: EXTERNALS_NOTE } : {}
  };
}
async function getArtifact(source, args) {
  const { service: serviceName, path, section = null, max_bytes = DEFAULT_MAX_BYTES } = args;
  const svc = await service(source, serviceName);
  const meta = artifactMeta(svc, path);
  const gated = isGated(meta);
  let text = await read(source, svc, path);
  if (section !== null && section !== void 0) {
    if (meta.kind === "feature") {
      throw new Error(
        "section selectors only apply to YAML artifacts; use get_acceptance_criteria(scenario=...) for feature files"
      );
    }
    let doc;
    try {
      doc = parse(text);
    } catch (exc) {
      throw new Error(
        `${path} is not YAML; fetch it without section=: ${exc instanceof Error ? exc.message : exc}`
      );
    }
    const node = resolvePointer(doc, section);
    text = stringify3(node).replace(/\n+$/, "");
  }
  const { text: content, truncated, totalBytes } = bounded(text, max_bytes);
  const out = {
    service: svc.name,
    kind: meta.kind,
    path,
    version: meta.version ?? null,
    gated,
    authority: gated ? "contract of record" : "context, not binding",
    section: section ?? null,
    content,
    truncated,
    total_bytes: totalBytes
  };
  if (truncated) {
    out.note = `Truncated at ${max_bytes} of ${totalBytes} bytes. Narrow with section= (e.g. '/components/messages/order_placed_v2', '/paths/~1orders/post') or raise max_bytes.`;
  }
  return out;
}
function contractMajor(a) {
  const named = /\.v(\d+)\.[a-z]+$/i.exec(a.path);
  if (named) return Number(named[1]);
  const major = Number(String(a.version ?? "").split(".")[0]);
  return Number.isFinite(major) ? major : 0;
}
function versionParts(a) {
  return String(a.version ?? "").split(/[.+-]/).slice(0, 3).map((n) => /^\d+$/.test(n) ? Number(n) : 0);
}
function newestFirst(a, b) {
  if (contractMajor(a) !== contractMajor(b)) return contractMajor(b) - contractMajor(a);
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
}
function chooseContract(candidates, path, what) {
  if (candidates.length === 0) return null;
  if (path !== null && path !== void 0) {
    const hit = candidates.find(([a]) => a.path === path);
    if (!hit) {
      throw new Error(
        `${what} is not declared in ${pyRepr(path)}. It is declared in: ${pyList(candidates.map(([a]) => a.path))}.`
      );
    }
    return { artifact: hit[0], value: hit[1], others: candidates.filter((c) => c !== hit).map(([a]) => a) };
  }
  const events = candidates.filter(([a]) => a.kind === "asyncapi");
  const ordered = [...events.length ? events : candidates].sort(([a], [b]) => newestFirst(a, b));
  const rest = candidates.filter((c) => !ordered.includes(c)).sort(([a], [b]) => newestFirst(a, b));
  return {
    artifact: ordered[0][0],
    value: ordered[0][1],
    others: [...ordered.slice(1), ...rest].map(([a]) => a)
  };
}
function alsoIn(chosen, explicit) {
  if (chosen.others.length === 0) return {};
  return {
    also_in: chosen.others.map((a) => ({ path: a.path, version: a.version ?? null })),
    ...explicit ? {} : {
      note: `This name is declared in ${chosen.others.length + 1} contracts of the service. This answer is from the newest, ${chosen.artifact.path}; pass path= for another.`
    }
  };
}
async function getMessageSchema(source, serviceName, message, path) {
  const svc = await service(source, serviceName);
  const asyncapiMessages = [];
  const openapiSchemas = [];
  for (const a of artifacts(svc)) {
    if (a.kind === "asyncapi") {
      const doc = await readYaml(source, svc, a.path) ?? {};
      for (const [name2, body] of Object.entries(doc.components?.messages ?? {})) {
        asyncapiMessages.push([a, name2, body ?? {}]);
      }
    } else if (a.kind === "openapi") {
      const doc = await readYaml(source, svc, a.path) ?? {};
      for (const [name2, body] of Object.entries(doc.components?.schemas ?? {})) {
        openapiSchemas.push([a, name2, body]);
      }
    }
  }
  if (message === null || message === void 0) {
    return {
      service: svc.name,
      messages: asyncapiMessages.map(([a, name2]) => ({
        name: name2,
        path: a.path,
        version: a.version ?? null
      })),
      schemas: openapiSchemas.map(([a, name2]) => ({
        name: name2,
        path: a.path,
        version: a.version ?? null
      }))
    };
  }
  const labelled = async (a, at, payload) => {
    const doc = await readYaml(source, svc, a.path) ?? {};
    const concepts = await conceptLabels(source, svc, doc, at, payload);
    return concepts.length ? { concepts } : {};
  };
  const explicit = path !== null && path !== void 0;
  const chosen = chooseContract(
    [
      ...asyncapiMessages.filter(([, name2]) => name2 === message).map(([a, , body]) => [a, body.payload ?? {}]),
      ...openapiSchemas.filter(([, name2]) => name2 === message).map(([a, , body]) => [a, body])
    ],
    path,
    `${pyRepr(message)} on service ${pyRepr(serviceName)}`
  );
  if (chosen) {
    const a = chosen.artifact;
    const pool = a.kind === "asyncapi" ? "messages" : "schemas";
    return {
      service: svc.name,
      message,
      source: a.kind,
      path: a.path,
      version: a.version ?? null,
      // The other names an event goes by: its channel, its operation, its CloudEvents type.
      ...a.kind === "asyncapi" ? { identifiers: identifiers((await eventsOf(source, svc)).filter((e) => e.message === message)) } : {},
      payload: chosen.value,
      ...await labelled(a, `/components/${pool}/${message}`, chosen.value),
      ...alsoIn(chosen, explicit)
    };
  }
  const name = oneOf(await eventsOf(source, svc), message, "message", pyRepr(svc.name));
  if (name && name !== message) {
    return { asked_as: message, ...await getMessageSchema(source, serviceName, name, path) };
  }
  throw new Error(
    `No message or schema ${pyRepr(message)} on service ${pyRepr(serviceName)}. Messages: ${pyList(pySorted(asyncapiMessages.map(([, n]) => n)))}. Schemas: ${pyList(pySorted(openapiSchemas.map(([, n]) => n)))}.`
  );
}
async function getAcceptanceCriteria(source, args) {
  const {
    service: serviceName,
    path = null,
    operation = null,
    names_only = false,
    max_bytes = DEFAULT_MAX_BYTES
  } = args;
  const byOperation = operation !== null && operation !== void 0;
  const scenario = args.scenario ?? (byOperation ? "" : null);
  const svc = await service(source, serviceName);
  let features = artifacts(svc).filter((a) => a.kind === "feature");
  if (features.length === 0) {
    throw new Error(`Service ${pyRepr(serviceName)} declares no feature files`);
  }
  if (path !== null && path !== void 0) {
    artifactMeta(svc, path);
    features = features.filter((a) => a.path === path);
    if (features.length === 0) {
      const declared = artifacts(svc).filter((a) => a.kind === "feature").map((a) => a.path);
      throw new Error(`${pyRepr(path)} is not a feature file. Features: ${pyList(declared)}`);
    }
  }
  const out = {
    service: svc.name,
    authority: "binding \u2014 implement toward these, do not amend them",
    truncated: false,
    features: []
  };
  let budget = max_bytes;
  for (const a of features) {
    const text = await read(source, svc, a.path);
    const summary = summaryOf(a.summary);
    const split = splitGherkin(text);
    const header = split.header;
    const scenarios = byOperation ? split.scenarios.filter((x) => x.operations.includes(operation)) : split.scenarios;
    const namesIndex = (extra) => {
      const names = scenarios.map((s) => s.name);
      const size = names.reduce((sum, name) => sum + utf8Len(name), 0);
      if (size > budget) {
        out.truncated = true;
        out.features.push({ path: a.path, summary, scenario_count: names.length, names_omitted: true, ...extra });
      } else {
        budget -= size;
        out.features.push({ path: a.path, summary, scenarios: names, ...extra });
      }
    };
    if (names_only) {
      if (!byOperation || scenarios.length) namesIndex({});
      continue;
    }
    if (scenario !== null && scenario !== void 0) {
      const needle = scenario.toLowerCase();
      const hits = scenarios.filter((s) => s.name.toLowerCase().includes(needle));
      if (hits.length) {
        const entry = { path: a.path, summary };
        const headerSize = utf8Len(header);
        if (headerSize > budget) {
          out.truncated = true;
          entry.header_omitted = true;
        } else {
          budget -= headerSize;
          entry.header = header;
        }
        const rules = [];
        const matched = [];
        let unlisted = 0;
        for (const s of hits) {
          const nameSize = utf8Len(s.name);
          const newRule = s.rule !== void 0 && !rules.includes(s.rule);
          const bodySize = utf8Len(s.gherkin) + (newRule ? utf8Len(s.rule) : 0);
          if (nameSize + bodySize <= budget) {
            budget -= nameSize + bodySize;
            const item = { name: s.name, gherkin: s.gherkin };
            if (s.operations.length) item.operations = s.operations;
            if (s.rule !== void 0) {
              if (newRule) rules.push(s.rule);
              item.rule_index = rules.indexOf(s.rule);
            }
            matched.push(item);
          } else if (nameSize <= budget) {
            budget -= nameSize;
            out.truncated = true;
            matched.push({ name: s.name, gherkin_omitted: true });
          } else {
            out.truncated = true;
            unlisted += 1;
          }
        }
        if (rules.length) entry.rules = rules;
        entry.matched = matched;
        if (unlisted) entry.unlisted_matches = unlisted;
        entry.total_scenarios = scenarios.length;
        out.features.push(entry);
      }
      continue;
    }
    if (byOperation) continue;
    if (utf8Len(text) > budget) {
      out.truncated = true;
      namesIndex({ gherkin_omitted: true });
      continue;
    }
    budget -= utf8Len(text);
    out.features.push({ path: a.path, summary, gherkin: text });
  }
  if (byOperation && out.features.length === 0) {
    const tagged = /* @__PURE__ */ new Set();
    for (const a of features) {
      for (const x of splitGherkin(await read(source, svc, a.path)).scenarios) {
        for (const id of x.operations) tagged.add(id);
      }
    }
    throw new Error(
      `No scenario tagged @operation:${operation}` + (args.scenario ? ` matching ${pyRepr(args.scenario)}` : "") + `. Operations with scenarios: ${pyList(pySorted(tagged))}`
    );
  }
  if (scenario !== null && scenario !== void 0 && out.features.length === 0) {
    const names = [];
    for (const a of features) {
      const { scenarios } = splitGherkin(await read(source, svc, a.path));
      names.push(...scenarios.map((s) => s.name));
    }
    throw new Error(`No scenario matching ${pyRepr(scenario)}. Scenarios: ${pyList(names)}`);
  }
  if (out.truncated) {
    out.note = `Some Gherkin text or names omitted to stay under ${max_bytes} bytes (the budget counts the returned text - bodies, headers, rules, names - not JSON framing). Fetch narrowly with path= or scenario=, or raise max_bytes.`;
  }
  return out;
}
async function addresses(source) {
  const out = /* @__PURE__ */ new Set();
  for (const svc of (await source.loadServices()).values()) {
    for (const a of [...svc.manifest.produces ?? [], ...svc.manifest.consumes ?? []]) out.add(a);
  }
  for (const client of (await clientIndex(source)).values()) for (const a of client.consumes) out.add(a);
  for (const e of await externalList(source)) for (const c of e.channels) out.add(c.address);
  return out;
}
async function traceChannel(source, address) {
  const all = await source.loadServices();
  const known = await addresses(source);
  if (!known.has(address)) {
    const found = /* @__PURE__ */ new Set();
    for (const svc of all.values()) {
      let events;
      try {
        events = await eventsOf(source, svc);
      } catch (err) {
        if (!skippable(source, err)) throw err;
        continue;
      }
      for (const e of eventsNamed(events, address)) if (e.address !== null) found.add(e.address);
    }
    if (found.size === 1) return { asked_as: address, ...await traceChannel(source, [...found][0]) };
    if (found.size > 1) {
      throw new Error(`${pyRepr(address)} names ${found.size} channels: ${pyList(pySorted(found))}. Pass one of them.`);
    }
    throw new Error(noSuch("channel", address, known, "Channels", "list_channels"));
  }
  const producers = [];
  const consumers = [];
  for (const svc of all.values()) {
    if ((svc.manifest.produces ?? []).includes(address)) producers.push(svc.name);
    if ((svc.manifest.consumes ?? []).includes(address)) consumers.push(svc.name);
  }
  let note = "Changing this payload breaks the consumers listed above.";
  const named = [];
  for (const name of pySorted(producers)) {
    try {
      const events = (await eventsOf(source, all.get(name))).filter((e) => e.address === address);
      named.push(...events.map((e) => ({ service: e.service, ...identifiers([e])[0] })));
    } catch (err) {
      if (!skippable(source, err)) throw err;
    }
  }
  const clients = await clientsConsuming(source, address);
  if (clients.length && producers.length) note = "Changing this payload breaks the consumers and clients listed above.";
  const sender = producers.length ? void 0 : (await externalList(source)).find((e) => e.channels.some((c) => c.address === address));
  const senderTeam = sender ? reach(await teamIndex(source), sender.owner) : void 0;
  if (sender) {
    note = `${sender.title} sends this, and it is an external system: the payload is not this suite's to change, and no contract of record for it is held here. ` + (senderTeam ? `${senderTeam.title} manages the relationship.` : "Its owner manages the relationship.");
  }
  const pin = await source.pinned();
  if (pin) {
    const visible = pin.several ? pin.several.map((p) => p.name).join(", ") : pin.service;
    note = `Only ${visible} ${pin.several ? "are" : "is"} visible here, so this is not who produces and consumes the channel: ask the suite itself (its hosted endpoint, or its repository) before changing the payload.`;
  }
  const talk = await talkTo(source, pySorted(/* @__PURE__ */ new Set([...producers, ...consumers])), clients);
  return {
    address,
    produced_by: pySorted(producers),
    ...sender ? {
      sent_by_external: {
        name: sender.name,
        title: sender.title,
        owner: sender.owner,
        summary: sender.channels.find((c) => c.address === address)?.summary ?? "",
        team: senderTeam ?? null
      }
    } : {},
    consumed_by: pySorted(consumers),
    consumed_by_clients: clients,
    // The message, operation and CloudEvents type it is declared under.
    identifiers: named,
    // Who owns each end, and how they are reached.
    talk_to: talk,
    note
  };
}
function normalizeForSearch(text) {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().replace(/[_\-./?!]+/g, " ").replace(/\s+/g, " ").trim();
}
function yamlDocument(text) {
  try {
    const doc = parseDocument(text);
    return doc.errors.length ? null : doc;
  } catch {
    return null;
  }
}
function pointerIn(doc, offset) {
  if (doc === null) return null;
  const tokens = [];
  let node = doc.contents;
  for (; ; ) {
    let next = null;
    if (isMap(node)) {
      for (const pair of node.items) {
        const key = pair.key;
        const value = pair.value;
        const start = key?.range?.[0];
        const end = value?.range?.[2] ?? key?.range?.[2];
        if (start === void 0 || end === void 0) continue;
        if (start <= offset && offset < Math.max(end, start + 1)) {
          tokens.push(String(isScalar(pair.key) ? pair.key.value : pair.key));
          next = pair.value;
          break;
        }
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, i) => {
        const range = item?.range;
        if (next === null && range && range[0] <= offset && offset < range[2]) {
          tokens.push(String(i));
          next = item;
        }
      });
    }
    if (next === null) break;
    node = next;
  }
  if (tokens.length === 0) return null;
  return "/" + tokens.map((t) => t.replaceAll("~", "~0").replaceAll("/", "~1")).join("/");
}
async function searchSpecs(source, args, budget) {
  const { query, kind = null, service: serviceName = null } = args;
  const asked = args.limit ?? 20;
  const limit = Math.max(1, Math.min(asked, 100));
  const offset = Math.max(0, args.offset ?? 0);
  if (!query || !query.trim()) {
    throw new Error("query must not be empty. Search for a message, field, channel or phrase.");
  }
  if (kind !== null && kind !== void 0 && !SEARCH_KINDS.has(kind)) {
    throw new Error(`Unknown kind ${pyRepr(kind)}. Valid kinds: ${pyList(pySorted(SEARCH_KINDS))}`);
  }
  if (serviceName !== null && serviceName !== void 0) {
    await service(source, serviceName);
  }
  const needle = query.trim().toLowerCase();
  const phrase = normalizeForSearch(query);
  const words = [...new Set(phrase.split(" ").filter(Boolean))];
  if (words.length > LIMITS.queryTerms) {
    throw new Error(
      `query has ${words.length} different words, and the most a search takes is ${LIMITS.queryTerms}. Search for a message, field, channel or phrase.`
    );
  }
  const meaning = words.filter((w) => !STOP_WORDS.has(w));
  const terms = meaning.length ? meaning : words;
  const ignored = meaning.length ? words.filter((w) => STOP_WORDS.has(w)) : [];
  const matchers = terms.map((t) => ({
    term: t,
    at: new RegExp(`(?:^| )${t.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}${t.length < 3 ? "(?: |$)" : ""}`)
  }));
  const score = (line) => {
    const norm = normalizeForSearch(line);
    let points = 0;
    for (const m of matchers) if (norm.includes(m.term) && m.at.test(norm)) points += 1;
    if (points === 0) return 0;
    if (terms.length > 1 && norm.includes(phrase)) points += terms.length;
    if (line.toLowerCase().includes(needle)) points += terms.length + 1;
    return points;
  };
  const concepts = [];
  if (!kind || kind === "concept") {
    const teams = await teamIndex(source);
    const services = await source.loadServices();
    const scored = (await conceptList(source)).map((c) => {
      const words2 = new Set(
        [c.name, c.title, ...c.terms.map((t) => t.name)].flatMap((w) => normalizeForSearch(w).split(" "))
      );
      const id = c.identified_by ? normalizeForSearch(c.identified_by) : "";
      const byId = id && ` ${phrase} `.includes(` ${id} `) ? id.split(" ").length : 0;
      return { c, points: Math.max(terms.filter((t) => words2.has(t)).length, byId) };
    }).filter((x) => x.points > 0).filter((x) => !serviceName || x.c.owner === serviceName).sort((a, b) => b.points - a.points);
    for (const { c } of scored) concepts.push(conceptEntry(c, teams, services));
  }
  const entities = [];
  const hits = [];
  if (!serviceName) {
    const named = (what, see, e) => {
      if (kind && kind !== what) return;
      const label = normalizeForSearch(`${e.name} ${e.title}`);
      const words2 = matchers.filter((m) => label.includes(m.term) && m.at.test(label)).length;
      if (words2 > 0) entities.push({ kind: what, name: e.name, title: e.title, summary: e.summary, see, words: words2 });
    };
    for (const c of (await clientIndex(source)).values()) {
      named("client", "get_client", c);
      if (kind && kind !== "client") continue;
      for (const j of c.journeys) {
        splitLines2(j.text ?? "").forEach((line, i) => {
          const points = score(line);
          if (points === 0) return;
          hits.push({
            client: c.name,
            kind: "journey",
            path: j.path,
            line: i + 1,
            text: line.trim().slice(0, 200),
            score: points,
            see: "get_client"
          });
        });
      }
    }
    for (const t of (await teamIndex(source) ?? /* @__PURE__ */ new Map()).values()) named("team", "get_team", t);
    for (const d of (await domainIndex(source) ?? /* @__PURE__ */ new Map()).values()) named("domain", "get_domain", d);
    for (const e of await externalList(source)) named("external", "get_system", e);
    const most = Math.max(0, ...entities.map((e) => e.words));
    entities.splice(0, entities.length, ...entities.filter((e) => e.words === most).map(({ words: _, ...e }) => e));
  }
  const ENTITY_KINDS = /* @__PURE__ */ new Set(["concept", "client", "team", "domain", "external"]);
  for (const svc of (await source.loadServices()).values()) {
    if (kind && ENTITY_KINDS.has(kind)) break;
    if (serviceName && svc.name !== serviceName) continue;
    budget?.check();
    const files = artifacts(svc).map((a) => ({
      kind: a.kind,
      path: a.path
    }));
    files.push({ kind: "manifest", path: "service.yaml" });
    for (const f of files) {
      if (kind && f.kind !== kind) continue;
      let text;
      try {
        text = f.kind === "manifest" ? await source.readFile(svc, f.path) : await read(source, svc, f.path);
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
      const isYaml = /\.ya?ml$/.test(f.path);
      const lines = splitLines2(text);
      let offset2 = 0;
      const offsets = [];
      for (const line of lines) {
        offsets.push(offset2);
        offset2 += line.length + 1;
      }
      for (let i = 0; i < lines.length; i++) {
        const points = score(lines[i]);
        if (points === 0) continue;
        const hit = {
          service: svc.name,
          kind: f.kind,
          path: f.path,
          line: i + 1,
          text: lines[i].trim().slice(0, 200),
          score: points
        };
        if (f.kind === "manifest") hit.see = "get_service";
        else if (isYaml) {
          const indent = lines[i].length - lines[i].trimStart().length;
          hit.at = { text, offset: offsets[i] + indent };
        }
        hits.push(hit);
      }
    }
  }
  const byScore = /* @__PURE__ */ new Map();
  for (const h of hits) {
    let queues = byScore.get(h.score);
    if (!queues) byScore.set(h.score, queues = /* @__PURE__ */ new Map());
    const owner = h.service ?? `client ${h.client}`;
    const queue = queues.get(owner);
    if (queue) queue.push(h);
    else queues.set(owner, [h]);
  }
  const ranked = [];
  for (const points of [...byScore.keys()].sort((a, b) => b - a)) {
    const queues = [...byScore.get(points).values()];
    const longest = Math.max(...queues.map((q) => q.length));
    for (let turn = 0; turn < longest; turn++) {
      for (const q of queues) if (turn < q.length) ranked.push(q[turn]);
    }
  }
  const documents = /* @__PURE__ */ new Map();
  const page2 = ranked.slice(offset, offset + limit).map(({ at, ...hit }) => {
    if (!at) return hit;
    if (!documents.has(at.text)) documents.set(at.text, yamlDocument(at.text));
    return { ...hit, pointer: pointerIn(documents.get(at.text), at.offset) };
  });
  const next = offset + page2.length;
  const truncated = next < hits.length;
  return {
    query,
    kind: kind ?? null,
    service: serviceName ?? null,
    terms,
    ...ignored.length ? { ignored_words: ignored } : {},
    // Only when the query names one, or concepts were asked for.
    ...concepts.length || kind === "concept" ? { concepts } : {},
    ...entities.length || kind && ENTITY_KINDS.has(kind) && kind !== "concept" ? { entities } : {},
    hits: page2,
    total_matches: hits.length,
    returned: page2.length,
    truncated,
    ...offset > 0 ? { offset } : {},
    ...truncated ? { next_offset: next } : {},
    ...asked !== limit ? { limit_note: `limit is 1 to 100: ${asked} was read as ${limit}.` } : {}
  };
}

// src/concepts.ts
var isRecord3 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var CONTRACT_KINDS = /* @__PURE__ */ new Set(["asyncapi", "openapi", "data-contract"]);
function ruleTags(block) {
  const ids = [];
  for (const line of block.split("\n")) {
    const stripped = line.trim();
    if (!stripped.startsWith("@")) {
      if (stripped && !stripped.startsWith("#")) break;
      continue;
    }
    for (const m of stripped.matchAll(/@rule:([\w.-]+)/g)) if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}
async function meanings(source) {
  const concepts = await conceptList(source);
  const byRef = new Map(concepts.map((c) => [`${c.domain}/${c.name}`, c]));
  const services = [...(await source.loadServices()).values()];
  const producerOf = (address) => services.find((s) => (s.manifest.produces ?? []).includes(address));
  const inDomain = (domain, property) => {
    const own = concepts.find((c) => c.domain === domain && c.identified_by === property);
    if (own) return { concept: own, via: "domain" };
    for (const c of concepts.filter((x) => x.domain === domain)) {
      for (const r of c.relationships) {
        const target = byRef.get(r.to);
        if (target && target.domain !== domain && target.identified_by === property) {
          return { concept: target, via: "reference" };
        }
      }
    }
    return null;
  };
  const speaker = (svc, doc, pointer) => {
    const own = { domain: String(svc.manifest.domain ?? ""), copyOf: null };
    const m = /^\/components\/messages\/([^/]+)/.exec(pointer);
    if (!m || !isRecord3(doc.operations)) return own;
    const message = m[1].replace(/~1/g, "/").replace(/~0/g, "~");
    let received = null;
    for (const op of Object.values(doc.operations)) {
      if (!isRecord3(op)) continue;
      const carries = (Array.isArray(op.messages) ? op.messages : []).some(
        (x) => String(x?.$ref ?? "").split("/").pop() === message
      );
      if (!carries) continue;
      if (op.action !== "receive") return own;
      const key = String(op.channel?.$ref ?? "").split("/").pop() ?? "";
      const address = doc.channels?.[key]?.address;
      const producer2 = typeof address === "string" ? producerOf(address) : void 0;
      if (producer2 && producer2.name !== svc.name) received = producer2.name;
    }
    if (received === null) return own;
    const producer = services.find((s) => s.name === received);
    return { domain: String(producer.manifest.domain ?? ""), copyOf: producer.name };
  };
  const meaningOf = (svc, doc, pointer, property) => {
    const who = speaker(svc, doc, pointer);
    const found = inDomain(who.domain, property);
    if (!found) return null;
    return who.copyOf ? { concept: found.concept, via: "copy", from: who.copyOf } : found;
  };
  return { concepts, inDomain, speaker, meaningOf };
}
function propertyPlaces(doc) {
  const out = [];
  const esc = (k) => k.replaceAll("~", "~0").replaceAll("/", "~1");
  const walk = (node, at) => {
    if (Array.isArray(node)) {
      node.forEach((n, i) => walk(n, `${at}/${i}`));
      return;
    }
    if (!isRecord3(node)) return;
    for (const [key, value] of Object.entries(node)) {
      const here = `${at}/${esc(key)}`;
      if (key === "properties" && isRecord3(value)) {
        for (const name of Object.keys(value)) out.push({ name, pointer: `${here}/${esc(name)}` });
      } else if ((key === "properties" || key === "parameters") && Array.isArray(value)) {
        value.forEach((p, i) => {
          if (isRecord3(p) && typeof p.name === "string") out.push({ name: p.name, pointer: `${here}/${i}` });
        });
      }
      walk(value, here);
    }
  };
  walk(doc, "");
  return out;
}
async function conceptLabels(source, svc, doc, at, node) {
  const index = await meanings(source);
  if (index.concepts.length === 0) return [];
  const out = [];
  for (const place of propertyPlaces(node)) {
    const meaning = index.meaningOf(svc, doc, at, place.name);
    if (!meaning) continue;
    out.push({
      property: place.name,
      pointer: place.pointer,
      concept: `${meaning.concept.domain}/${meaning.concept.name}`,
      // domain: this service's own domain says so; copy: the producer's
      // does, of a message this service receives; reference: its domain
      // declares a relationship to another domain's concept.
      via: meaning.via,
      ...meaning.from ? { copy_of: meaning.from } : {}
    });
  }
  return out;
}
async function contractDocs(source) {
  const out = [];
  for (const svc of (await source.loadServices()).values()) {
    for (const a of artifacts(svc).filter((x) => CONTRACT_KINDS.has(x.kind))) {
      try {
        const doc = await readYaml(source, svc, a.path);
        if (isRecord3(doc)) out.push({ svc, path: a.path, doc });
      } catch (err) {
        if (skippable(source, err)) continue;
        throw err;
      }
    }
  }
  return out;
}
async function ruleHolders(source) {
  const out = /* @__PURE__ */ new Map();
  const take = (text, where) => {
    const { header, scenarios } = splitGherkin(text);
    const featureRules = ruleTags(header);
    for (const s of scenarios) {
      for (const id of /* @__PURE__ */ new Set([...featureRules, ...ruleTags(s.gherkin)])) {
        out.set(id, [...out.get(id) ?? [], { ...where, scenario: s.name, operations: s.operations }]);
      }
    }
  };
  for (const svc of (await source.loadServices()).values()) {
    for (const a of artifacts(svc).filter((x) => x.kind === "feature")) {
      try {
        take(await read(source, svc, a.path), { service: svc.name, path: a.path });
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
    }
  }
  for (const client of (await clientIndex(source)).values()) {
    for (const j of client.journeys) if (j.text !== null) take(j.text, { client: client.name, path: j.path });
  }
  return out;
}
var NO_CONCEPTS = "This suite declares no business concepts (specs/concepts/<domain>.yaml), so nothing says what a field means beyond its contract.";
function find(concepts, ref) {
  if (concepts.length === 0) throw new Error(NO_CONCEPTS);
  const known = pySorted(concepts.map((c) => `${c.domain}/${c.name}`));
  const matches = ref.includes("/") ? concepts.filter((c) => `${c.domain}/${c.name}` === ref) : concepts.filter((c) => c.name === ref);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(
      `${pyRepr(ref)} is a concept in more than one domain: name it <domain>/<name> (${matches.map((c) => `${c.domain}/${c.name}`).join(", ")})`
    );
  }
  throw new Error(`No concept ${pyRepr(ref)}. Concepts: ${pyList(known)}`);
}
async function conceptImpact(source, ref) {
  const index = await meanings(source);
  const concept = find(index.concepts, ref);
  const full = `${concept.domain}/${concept.name}`;
  const groups = /* @__PURE__ */ new Map();
  if (concept.identified_by) {
    for (const { svc, path, doc } of await contractDocs(source)) {
      for (const place of propertyPlaces(doc)) {
        if (place.name !== concept.identified_by) continue;
        const meaning = index.meaningOf(svc, doc, place.pointer, place.name);
        if (!meaning || meaning.concept !== concept) continue;
        const key = `${svc.name}
${path}
${meaning.via}
${meaning.from ?? ""}`;
        const group = groups.get(key) ?? {
          service: svc.name,
          path,
          // domain: a contract of its own domain; copy: a consumer's copy
          // of a message that domain produces; reference: another domain
          // that declares a relationship to it.
          via: meaning.via,
          ...meaning.from ? { copy_of: meaning.from } : {},
          pointers: []
        };
        group.pointers.push(place.pointer);
        const col = /^\/schema\/(\d+)\/properties\/\d+$/.exec(place.pointer);
        const table = col ? doc.schema?.[Number(col[1])]?.name : void 0;
        if (typeof table === "string") group.columns = [...group.columns ?? [], `${table}.${place.name}`];
        groups.set(key, group);
      }
    }
  }
  const carriedBy = [...groups.values()];
  const holders = await ruleHolders(source);
  const rules = concept.rules.map((r) => ({
    ...r,
    scenarios: (holders.get(r.id) ?? []).map(({ operations: _ops, ...h }) => h)
  }));
  const relatedFrom = index.concepts.filter((c) => c !== concept).flatMap((c) => c.relationships.filter((r) => r.to === full).map((r) => ({ concept: `${c.domain}/${c.name}`, as: r.as })));
  const carriers = pySorted(new Set(carriedBy.map((g) => g.service)));
  const services = pySorted(/* @__PURE__ */ new Set([...concept.owner ? [concept.owner] : [], ...carriers]));
  const talk = await talkTo(source, services);
  return {
    concept: full,
    title: concept.title,
    definition: concept.definition,
    ...concept.external ? { external: true } : { owner: concept.owner },
    ...concept.identified_by ? { identified_by: concept.identified_by } : {},
    represented_by: concept.represented_by,
    carried_by: carriedBy,
    relationships: concept.relationships,
    related_from: relatedFrom,
    terms: concept.terms,
    rules,
    services,
    talk_to: talk,
    note: (concept.identified_by ? `${carriers.length} service(s) carry ${concept.title} as ${concept.identified_by}: a change to what it is, or to its identifier, reaches each of them.` : `${concept.title} has no identifier, so only what represents it is listed.`) + (rules.length ? " Each rule is held by the scenarios listed with it; impact(rule=<id>) says what a change to one reaches." : "")
  };
}
async function ruleImpact(source, id, operationImpact2) {
  const concepts = await conceptList(source);
  if (concepts.length === 0) throw new Error(NO_CONCEPTS);
  const concept = concepts.find((c) => c.rules.some((r) => r.id === id));
  if (!concept) {
    throw new Error(
      `No rule ${pyRepr(id)}. A rule is <domain>.<concept>.<rule>. Rules: ` + pyList(pySorted(concepts.flatMap((c) => c.rules.map((r) => r.id))))
    );
  }
  const rule = concept.rules.find((r) => r.id === id);
  const scenarios = (await ruleHolders(source)).get(id) ?? [];
  const services = await source.loadServices();
  const clients = await clientIndex(source);
  const wanted = /* @__PURE__ */ new Map();
  for (const s of scenarios) {
    for (const operation of s.operations) {
      const owners = s.service ? [s.service] : (clients.get(s.client)?.calls ?? []).filter((c) => c.operation === operation).map((c) => c.service);
      for (const service2 of owners) wanted.set(`${service2}
${operation}`, { service: service2, operation });
    }
  }
  const operations = [];
  const reached = /* @__PURE__ */ new Set();
  const reachedClients = /* @__PURE__ */ new Set();
  for (const { service: service2, operation } of wanted.values()) {
    const svc = services.get(service2);
    if (!svc) continue;
    let found;
    try {
      found = await operationImpact2(svc, operation);
    } catch {
      continue;
    }
    const { scenarios: _f, slos: _s, note: _n, talk_to: _t, receive_note: _r, ...rest } = found;
    operations.push(rest);
    for (const name of [...found.called_by ?? [], ...found.consumed_by ?? []]) reached.add(name);
    for (const name of [...found.called_by_clients ?? [], ...found.consumed_by_clients ?? []]) reachedClients.add(name);
    for (const j of found.journeys ?? []) if (typeof j?.client === "string") reachedClients.add(j.client);
  }
  const holders = pySorted(new Set(scenarios.flatMap((s) => s.service ? [s.service] : [])));
  for (const s of scenarios) if (s.client) reachedClients.add(s.client);
  const consumers = pySorted([...reached].filter((n) => !holders.includes(n)));
  const talk = await talkTo(source, pySorted(/* @__PURE__ */ new Set([...holders, ...consumers])), pySorted(reachedClients));
  const team = concept.owner ? reach(await teamIndex(source), services.get(concept.owner)?.manifest.owner) : void 0;
  return {
    rule: id,
    statement: rule.statement,
    concept: `${concept.domain}/${concept.name}`,
    ...concept.external ? { external: true } : { owner: concept.owner },
    team: team ?? null,
    // The scenarios that hold it: change the rule and these change.
    scenarios,
    // The operations those scenarios are about, and who is on the far end.
    operations,
    consumers,
    clients: pySorted(reachedClients),
    talk_to: talk,
    note: `${scenarios.length} scenario(s) hold this rule. Changing it changes them - a behaviour change, at least a minor on each feature file - and reaches whoever is listed against their operations.`
  };
}
async function listConcepts(source, domain = null) {
  const all = await conceptList(source);
  if (all.length === 0) return { present: false, concepts: [], note: NO_CONCEPTS };
  const domains = pySorted(new Set(all.map((c) => c.domain)));
  if (domain !== null && !domains.includes(domain)) {
    throw new Error(`No concepts are declared for the domain ${pyRepr(domain)}. Domains with concepts: ${pyList(domains)}`);
  }
  return {
    present: true,
    concepts: all.filter((c) => domain === null || c.domain === domain).map((c) => ({
      concept: `${c.domain}/${c.name}`,
      domain: c.domain,
      name: c.name,
      title: c.title,
      // The first sentence says what it is; get_concept has the rest.
      definition: /^.*?[.!?](?=\s|$)/s.exec(c.definition)?.[0] ?? c.definition,
      ...c.external ? { external: true } : { owner: c.owner },
      ...c.identified_by ? { identified_by: c.identified_by } : {},
      rules: c.rules.length
    }))
  };
}
async function getConcept(source, ref) {
  const all = await conceptList(source);
  if (all.length === 0) throw new Error(NO_CONCEPTS);
  const wanted = ref.trim();
  const fold = (s) => s.toLowerCase();
  let found = all.filter((c2) => `${c2.domain}/${c2.name}` === wanted);
  if (found.length === 0) {
    found = all.filter(
      (c2) => fold(`${c2.domain}/${c2.name}`) === fold(wanted) || fold(c2.name) === fold(wanted) || fold(c2.title) === fold(wanted)
    );
  }
  if (found.length > 1) {
    throw new Error(
      `${pyRepr(ref)} is declared by more than one domain, and each means its own thing by it: ${pyList(found.map((c2) => `${c2.domain}/${c2.name}`))}. Ask for one of those.`
    );
  }
  if (found.length === 0) {
    throw new Error(noSuch("concept", ref, all.map((c2) => `${c2.domain}/${c2.name}`), "Concepts", "list_concepts"));
  }
  const c = found[0];
  return {
    ...conceptEntry(c, await teamIndex(source), await source.loadServices()),
    represented_by: c.represented_by,
    next: `impact(concept='${c.domain}/${c.name}') lists every contract property that means it and the scenarios that hold its rules.`
  };
}

// node_modules/@cfworker/json-schema/dist/esm/deep-compare-strict.js
function deepCompareStrict(a, b) {
  const typeofa = typeof a;
  if (typeofa !== typeof b) {
    return false;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) {
      return false;
    }
    const length = a.length;
    if (length !== b.length) {
      return false;
    }
    for (let i = 0; i < length; i++) {
      if (!deepCompareStrict(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  if (typeofa === "object") {
    if (!a || !b) {
      return a === b;
    }
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    const length = aKeys.length;
    if (length !== bKeys.length) {
      return false;
    }
    for (const k of aKeys) {
      if (!deepCompareStrict(a[k], b[k])) {
        return false;
      }
    }
    return true;
  }
  return a === b;
}

// node_modules/@cfworker/json-schema/dist/esm/pointer.js
function encodePointer(p) {
  return encodeURI(escapePointer(p));
}
function escapePointer(p) {
  return p.replace(/~/g, "~0").replace(/\//g, "~1");
}

// node_modules/@cfworker/json-schema/dist/esm/dereference.js
var schemaArrayKeyword = {
  prefixItems: true,
  items: true,
  allOf: true,
  anyOf: true,
  oneOf: true
};
var schemaMapKeyword = {
  $defs: true,
  definitions: true,
  properties: true,
  patternProperties: true,
  dependentSchemas: true
};
var ignoredKeyword = {
  id: true,
  $id: true,
  $ref: true,
  $schema: true,
  $anchor: true,
  $vocabulary: true,
  $comment: true,
  default: true,
  enum: true,
  const: true,
  required: true,
  type: true,
  maximum: true,
  minimum: true,
  exclusiveMaximum: true,
  exclusiveMinimum: true,
  multipleOf: true,
  maxLength: true,
  minLength: true,
  pattern: true,
  format: true,
  maxItems: true,
  minItems: true,
  uniqueItems: true,
  maxProperties: true,
  minProperties: true
};
var initialBaseURI = typeof self !== "undefined" && self.location && self.location.origin !== "null" ? new URL(self.location.origin + self.location.pathname + location.search) : new URL("https://github.com/cfworker");
function dereference(schema4, lookup = /* @__PURE__ */ Object.create(null), baseURI = initialBaseURI, basePointer = "") {
  if (schema4 && typeof schema4 === "object" && !Array.isArray(schema4)) {
    const id = schema4.$id || schema4.id;
    if (id) {
      const url = new URL(id, baseURI.href);
      if (url.hash.length > 1) {
        lookup[url.href] = schema4;
      } else {
        url.hash = "";
        if (basePointer === "") {
          baseURI = url;
        } else {
          dereference(schema4, lookup, baseURI);
        }
      }
    }
  } else if (schema4 !== true && schema4 !== false) {
    return lookup;
  }
  const schemaURI = baseURI.href + (basePointer ? "#" + basePointer : "");
  if (lookup[schemaURI] !== void 0) {
    throw new Error(`Duplicate schema URI "${schemaURI}".`);
  }
  lookup[schemaURI] = schema4;
  if (schema4 === true || schema4 === false) {
    return lookup;
  }
  if (schema4.__absolute_uri__ === void 0) {
    Object.defineProperty(schema4, "__absolute_uri__", {
      enumerable: false,
      value: schemaURI
    });
  }
  if (schema4.$ref && schema4.__absolute_ref__ === void 0) {
    const url = new URL(schema4.$ref, baseURI.href);
    url.hash = url.hash;
    Object.defineProperty(schema4, "__absolute_ref__", {
      enumerable: false,
      value: url.href
    });
  }
  if (schema4.$recursiveRef && schema4.__absolute_recursive_ref__ === void 0) {
    const url = new URL(schema4.$recursiveRef, baseURI.href);
    url.hash = url.hash;
    Object.defineProperty(schema4, "__absolute_recursive_ref__", {
      enumerable: false,
      value: url.href
    });
  }
  if (schema4.$anchor) {
    const url = new URL("#" + schema4.$anchor, baseURI.href);
    lookup[url.href] = schema4;
  }
  for (let key in schema4) {
    if (ignoredKeyword[key]) {
      continue;
    }
    const keyBase = `${basePointer}/${encodePointer(key)}`;
    const subSchema = schema4[key];
    if (Array.isArray(subSchema)) {
      if (schemaArrayKeyword[key]) {
        const length = subSchema.length;
        for (let i = 0; i < length; i++) {
          dereference(subSchema[i], lookup, baseURI, `${keyBase}/${i}`);
        }
      }
    } else if (schemaMapKeyword[key]) {
      for (let subKey in subSchema) {
        dereference(subSchema[subKey], lookup, baseURI, `${keyBase}/${encodePointer(subKey)}`);
      }
    } else {
      dereference(subSchema, lookup, baseURI, keyBase);
    }
  }
  return lookup;
}

// node_modules/@cfworker/json-schema/dist/esm/format.js
var DATE = /^(\d\d\d\d)-(\d\d)-(\d\d)$/;
var DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
var TIME = /^(\d\d):(\d\d):(\d\d)(\.\d+)?(z|[+-]\d\d(?::?\d\d)?)?$/i;
var HOSTNAME = /^(?=.{1,253}\.?$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[-0-9a-z]{0,61}[0-9a-z])?)*\.?$/i;
var URIREF = /^(?:[a-z][a-z0-9+\-.]*:)?(?:\/?\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:){0,1}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)|[Vv][0-9a-f]+\.[a-z0-9\-._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|(?:[a-z0-9\-._~!$&'"()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*)?(?:\?(?:[a-z0-9\-._~!$&'"()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[a-z0-9\-._~!$&'"()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
var URITEMPLATE = /^(?:(?:[^\x00-\x20"'<>%\\^`{|}]|%[0-9a-f]{2})|\{[+#./;?&=,!@|]?(?:[a-z0-9_]|%[0-9a-f]{2})+(?::[1-9][0-9]{0,3}|\*)?(?:,(?:[a-z0-9_]|%[0-9a-f]{2})+(?::[1-9][0-9]{0,3}|\*)?)*\})*$/i;
var URL_ = /^(?:(?:https?|ftp):\/\/)(?:\S+(?::\S*)?@)?(?:(?!10(?:\.\d{1,3}){3})(?!127(?:\.\d{1,3}){3})(?!169\.254(?:\.\d{1,3}){2})(?!192\.168(?:\.\d{1,3}){2})(?!172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(?:[1-9]\d?|1\d\d|2[01]\d|22[0-3])(?:\.(?:1?\d{1,2}|2[0-4]\d|25[0-5])){2}(?:\.(?:[1-9]\d?|1\d\d|2[0-4]\d|25[0-4]))|(?:(?:[a-z\u{00a1}-\u{ffff}0-9]+-?)*[a-z\u{00a1}-\u{ffff}0-9]+)(?:\.(?:[a-z\u{00a1}-\u{ffff}0-9]+-?)*[a-z\u{00a1}-\u{ffff}0-9]+)*(?:\.(?:[a-z\u{00a1}-\u{ffff}]{2,})))(?::\d{2,5})?(?:\/[^\s]*)?$/iu;
var UUID = /^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
var JSON_POINTER = /^(?:\/(?:[^~/]|~0|~1)*)*$/;
var JSON_POINTER_URI_FRAGMENT = /^#(?:\/(?:[a-z0-9_\-.!$&'()*+,;:=@]|%[0-9a-f]{2}|~0|~1)*)*$/i;
var RELATIVE_JSON_POINTER = /^(?:0|[1-9][0-9]*)(?:#|(?:\/(?:[^~/]|~0|~1)*)*)$/;
var EMAIL = (input) => {
  if (input[0] === '"')
    return false;
  const [name, host, ...rest] = input.split("@");
  if (!name || !host || rest.length !== 0 || name.length > 64 || host.length > 253)
    return false;
  if (name[0] === "." || name.endsWith(".") || name.includes(".."))
    return false;
  if (!/^[a-z0-9.-]+$/i.test(host) || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(name))
    return false;
  return host.split(".").every((part) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
};
var IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/;
var IPV6 = /^((([0-9a-f]{1,4}:){7}([0-9a-f]{1,4}|:))|(([0-9a-f]{1,4}:){6}(:[0-9a-f]{1,4}|((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9a-f]{1,4}:){5}(((:[0-9a-f]{1,4}){1,2})|:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9a-f]{1,4}:){4}(((:[0-9a-f]{1,4}){1,3})|((:[0-9a-f]{1,4})?:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){3}(((:[0-9a-f]{1,4}){1,4})|((:[0-9a-f]{1,4}){0,2}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){2}(((:[0-9a-f]{1,4}){1,5})|((:[0-9a-f]{1,4}){0,3}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){1}(((:[0-9a-f]{1,4}){1,6})|((:[0-9a-f]{1,4}){0,4}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(:(((:[0-9a-f]{1,4}){1,7})|((:[0-9a-f]{1,4}){0,5}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:)))$/i;
var DURATION = (input) => input.length > 1 && input.length < 80 && (/^P\d+([.,]\d+)?W$/.test(input) || /^P[\dYMDTHS]*(\d[.,]\d+)?[YMDHS]$/.test(input) && /^P([.,\d]+Y)?([.,\d]+M)?([.,\d]+D)?(T([.,\d]+H)?([.,\d]+M)?([.,\d]+S)?)?$/.test(input));
function bind(r) {
  return r.test.bind(r);
}
var format = {
  date,
  time: time.bind(void 0, false),
  "date-time": date_time,
  duration: DURATION,
  uri,
  "uri-reference": bind(URIREF),
  "uri-template": bind(URITEMPLATE),
  url: bind(URL_),
  email: EMAIL,
  hostname: bind(HOSTNAME),
  ipv4: bind(IPV4),
  ipv6: bind(IPV6),
  regex,
  uuid: bind(UUID),
  "json-pointer": bind(JSON_POINTER),
  "json-pointer-uri-fragment": bind(JSON_POINTER_URI_FRAGMENT),
  "relative-json-pointer": bind(RELATIVE_JSON_POINTER)
};
function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
function date(str2) {
  const matches = str2.match(DATE);
  if (!matches)
    return false;
  const year = +matches[1];
  const month = +matches[2];
  const day = +matches[3];
  return month >= 1 && month <= 12 && day >= 1 && day <= (month == 2 && isLeapYear(year) ? 29 : DAYS[month]);
}
function time(full, str2) {
  const matches = str2.match(TIME);
  if (!matches)
    return false;
  const hour = +matches[1];
  const minute = +matches[2];
  const second = +matches[3];
  const timeZone = !!matches[5];
  return (hour <= 23 && minute <= 59 && second <= 59 || hour == 23 && minute == 59 && second == 60) && (!full || timeZone);
}
var DATE_TIME_SEPARATOR = /t|\s/i;
function date_time(str2) {
  const dateTime = str2.split(DATE_TIME_SEPARATOR);
  return dateTime.length == 2 && date(dateTime[0]) && time(true, dateTime[1]);
}
var NOT_URI_FRAGMENT = /\/|:/;
var URI_PATTERN = /^(?:[a-z][a-z0-9+\-.]*:)(?:\/?\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:){0,1}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)|[Vv][0-9a-f]+\.[a-z0-9\-._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|(?:[a-z0-9\-._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)(?:\?(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
function uri(str2) {
  return NOT_URI_FRAGMENT.test(str2) && URI_PATTERN.test(str2);
}
var Z_ANCHOR = /[^\\]\\Z/;
function regex(str2) {
  if (Z_ANCHOR.test(str2))
    return false;
  try {
    new RegExp(str2, "u");
    return true;
  } catch (e) {
    return false;
  }
}

// node_modules/@cfworker/json-schema/dist/esm/types.js
var OutputFormat;
(function(OutputFormat2) {
  OutputFormat2[OutputFormat2["Flag"] = 1] = "Flag";
  OutputFormat2[OutputFormat2["Basic"] = 2] = "Basic";
  OutputFormat2[OutputFormat2["Detailed"] = 4] = "Detailed";
})(OutputFormat || (OutputFormat = {}));

// node_modules/@cfworker/json-schema/dist/esm/ucs2-length.js
function ucs2length(s) {
  let result = 0;
  let length = s.length;
  let index = 0;
  let charCode;
  while (index < length) {
    result++;
    charCode = s.charCodeAt(index++);
    if (charCode >= 55296 && charCode <= 56319 && index < length) {
      charCode = s.charCodeAt(index);
      if ((charCode & 64512) == 56320) {
        index++;
      }
    }
  }
  return result;
}

// node_modules/@cfworker/json-schema/dist/esm/validate.js
function validate(instance, schema4, draft = "2019-09", lookup = dereference(schema4), shortCircuit = true, recursiveAnchor = null, instanceLocation = "#", schemaLocation = "#", evaluated = /* @__PURE__ */ Object.create(null)) {
  if (schema4 === true) {
    return { valid: true, errors: [] };
  }
  if (schema4 === false) {
    return {
      valid: false,
      errors: [
        {
          instanceLocation,
          keyword: "false",
          keywordLocation: instanceLocation,
          error: "False boolean schema."
        }
      ]
    };
  }
  const rawInstanceType = typeof instance;
  let instanceType;
  switch (rawInstanceType) {
    case "boolean":
    case "number":
    case "string":
      instanceType = rawInstanceType;
      break;
    case "object":
      if (instance === null) {
        instanceType = "null";
      } else if (Array.isArray(instance)) {
        instanceType = "array";
      } else {
        instanceType = "object";
      }
      break;
    default:
      throw new Error(`Instances of "${rawInstanceType}" type are not supported.`);
  }
  const { $ref, $recursiveRef, $recursiveAnchor, type: $type, const: $const, enum: $enum, required: $required, not: $not, anyOf: $anyOf, allOf: $allOf, oneOf: $oneOf, if: $if, then: $then, else: $else, format: $format, properties: $properties, patternProperties: $patternProperties, additionalProperties: $additionalProperties, unevaluatedProperties: $unevaluatedProperties, minProperties: $minProperties, maxProperties: $maxProperties, propertyNames: $propertyNames, dependentRequired: $dependentRequired, dependentSchemas: $dependentSchemas, dependencies: $dependencies, prefixItems: $prefixItems, items: $items, additionalItems: $additionalItems, unevaluatedItems: $unevaluatedItems, contains: $contains, minContains: $minContains, maxContains: $maxContains, minItems: $minItems, maxItems: $maxItems, uniqueItems: $uniqueItems, minimum: $minimum, maximum: $maximum, exclusiveMinimum: $exclusiveMinimum, exclusiveMaximum: $exclusiveMaximum, multipleOf: $multipleOf, minLength: $minLength, maxLength: $maxLength, pattern: $pattern, __absolute_ref__, __absolute_recursive_ref__ } = schema4;
  const errors = [];
  if ($recursiveAnchor === true && recursiveAnchor === null) {
    recursiveAnchor = schema4;
  }
  if ($recursiveRef === "#") {
    const refSchema = recursiveAnchor === null ? lookup[__absolute_recursive_ref__] : recursiveAnchor;
    const keywordLocation = `${schemaLocation}/$recursiveRef`;
    const result = validate(instance, recursiveAnchor === null ? schema4 : recursiveAnchor, draft, lookup, shortCircuit, refSchema, instanceLocation, keywordLocation, evaluated);
    if (!result.valid) {
      errors.push({
        instanceLocation,
        keyword: "$recursiveRef",
        keywordLocation,
        error: "A subschema had errors."
      }, ...result.errors);
    }
  }
  if ($ref !== void 0) {
    const uri2 = __absolute_ref__ || $ref;
    const refSchema = lookup[uri2];
    if (refSchema === void 0) {
      let message = `Unresolved $ref "${$ref}".`;
      if (__absolute_ref__ && __absolute_ref__ !== $ref) {
        message += `  Absolute URI "${__absolute_ref__}".`;
      }
      message += `
Known schemas:
- ${Object.keys(lookup).join("\n- ")}`;
      throw new Error(message);
    }
    const keywordLocation = `${schemaLocation}/$ref`;
    const result = validate(instance, refSchema, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, keywordLocation, evaluated);
    if (!result.valid) {
      errors.push({
        instanceLocation,
        keyword: "$ref",
        keywordLocation,
        error: "A subschema had errors."
      }, ...result.errors);
    }
    if (draft === "4" || draft === "7") {
      return { valid: errors.length === 0, errors };
    }
  }
  if (Array.isArray($type)) {
    let length = $type.length;
    let valid = false;
    for (let i = 0; i < length; i++) {
      if (instanceType === $type[i] || $type[i] === "integer" && instanceType === "number" && instance % 1 === 0 && instance === instance) {
        valid = true;
        break;
      }
    }
    if (!valid) {
      errors.push({
        instanceLocation,
        keyword: "type",
        keywordLocation: `${schemaLocation}/type`,
        error: `Instance type "${instanceType}" is invalid. Expected "${$type.join('", "')}".`
      });
    }
  } else if ($type === "integer") {
    if (instanceType !== "number" || instance % 1 || instance !== instance) {
      errors.push({
        instanceLocation,
        keyword: "type",
        keywordLocation: `${schemaLocation}/type`,
        error: `Instance type "${instanceType}" is invalid. Expected "${$type}".`
      });
    }
  } else if ($type !== void 0 && instanceType !== $type) {
    errors.push({
      instanceLocation,
      keyword: "type",
      keywordLocation: `${schemaLocation}/type`,
      error: `Instance type "${instanceType}" is invalid. Expected "${$type}".`
    });
  }
  if ($const !== void 0) {
    if (instanceType === "object" || instanceType === "array") {
      if (!deepCompareStrict(instance, $const)) {
        errors.push({
          instanceLocation,
          keyword: "const",
          keywordLocation: `${schemaLocation}/const`,
          error: `Instance does not match ${JSON.stringify($const)}.`
        });
      }
    } else if (instance !== $const) {
      errors.push({
        instanceLocation,
        keyword: "const",
        keywordLocation: `${schemaLocation}/const`,
        error: `Instance does not match ${JSON.stringify($const)}.`
      });
    }
  }
  if ($enum !== void 0) {
    if (instanceType === "object" || instanceType === "array") {
      if (!$enum.some((value) => deepCompareStrict(instance, value))) {
        errors.push({
          instanceLocation,
          keyword: "enum",
          keywordLocation: `${schemaLocation}/enum`,
          error: `Instance does not match any of ${JSON.stringify($enum)}.`
        });
      }
    } else if (!$enum.some((value) => instance === value)) {
      errors.push({
        instanceLocation,
        keyword: "enum",
        keywordLocation: `${schemaLocation}/enum`,
        error: `Instance does not match any of ${JSON.stringify($enum)}.`
      });
    }
  }
  if ($not !== void 0) {
    const keywordLocation = `${schemaLocation}/not`;
    const result = validate(instance, $not, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, keywordLocation);
    if (result.valid) {
      errors.push({
        instanceLocation,
        keyword: "not",
        keywordLocation,
        error: 'Instance matched "not" schema.'
      });
    }
  }
  let subEvaluateds = [];
  if ($anyOf !== void 0) {
    const keywordLocation = `${schemaLocation}/anyOf`;
    const errorsLength = errors.length;
    let anyValid = false;
    for (let i = 0; i < $anyOf.length; i++) {
      const subSchema = $anyOf[i];
      const subEvaluated = Object.create(evaluated);
      const result = validate(instance, subSchema, draft, lookup, shortCircuit, $recursiveAnchor === true ? recursiveAnchor : null, instanceLocation, `${keywordLocation}/${i}`, subEvaluated);
      errors.push(...result.errors);
      anyValid = anyValid || result.valid;
      if (result.valid) {
        subEvaluateds.push(subEvaluated);
      }
    }
    if (anyValid) {
      errors.length = errorsLength;
    } else {
      errors.splice(errorsLength, 0, {
        instanceLocation,
        keyword: "anyOf",
        keywordLocation,
        error: "Instance does not match any subschemas."
      });
    }
  }
  if ($allOf !== void 0) {
    const keywordLocation = `${schemaLocation}/allOf`;
    const errorsLength = errors.length;
    let allValid = true;
    for (let i = 0; i < $allOf.length; i++) {
      const subSchema = $allOf[i];
      const subEvaluated = Object.create(evaluated);
      const result = validate(instance, subSchema, draft, lookup, shortCircuit, $recursiveAnchor === true ? recursiveAnchor : null, instanceLocation, `${keywordLocation}/${i}`, subEvaluated);
      errors.push(...result.errors);
      allValid = allValid && result.valid;
      if (result.valid) {
        subEvaluateds.push(subEvaluated);
      }
    }
    if (allValid) {
      errors.length = errorsLength;
    } else {
      errors.splice(errorsLength, 0, {
        instanceLocation,
        keyword: "allOf",
        keywordLocation,
        error: `Instance does not match every subschema.`
      });
    }
  }
  if ($oneOf !== void 0) {
    const keywordLocation = `${schemaLocation}/oneOf`;
    const errorsLength = errors.length;
    const matches = $oneOf.filter((subSchema, i) => {
      const subEvaluated = Object.create(evaluated);
      const result = validate(instance, subSchema, draft, lookup, shortCircuit, $recursiveAnchor === true ? recursiveAnchor : null, instanceLocation, `${keywordLocation}/${i}`, subEvaluated);
      errors.push(...result.errors);
      if (result.valid) {
        subEvaluateds.push(subEvaluated);
      }
      return result.valid;
    }).length;
    if (matches === 1) {
      errors.length = errorsLength;
    } else {
      errors.splice(errorsLength, 0, {
        instanceLocation,
        keyword: "oneOf",
        keywordLocation,
        error: `Instance does not match exactly one subschema (${matches} matches).`
      });
    }
  }
  if (instanceType === "object" || instanceType === "array") {
    Object.assign(evaluated, ...subEvaluateds);
  }
  if ($if !== void 0) {
    const keywordLocation = `${schemaLocation}/if`;
    const conditionResult = validate(instance, $if, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, keywordLocation, evaluated).valid;
    if (conditionResult) {
      if ($then !== void 0) {
        const thenResult = validate(instance, $then, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${schemaLocation}/then`, evaluated);
        if (!thenResult.valid) {
          errors.push({
            instanceLocation,
            keyword: "if",
            keywordLocation,
            error: `Instance does not match "then" schema.`
          }, ...thenResult.errors);
        }
      }
    } else if ($else !== void 0) {
      const elseResult = validate(instance, $else, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${schemaLocation}/else`, evaluated);
      if (!elseResult.valid) {
        errors.push({
          instanceLocation,
          keyword: "if",
          keywordLocation,
          error: `Instance does not match "else" schema.`
        }, ...elseResult.errors);
      }
    }
  }
  if (instanceType === "object") {
    if ($required !== void 0) {
      for (const key of $required) {
        if (!(key in instance)) {
          errors.push({
            instanceLocation,
            keyword: "required",
            keywordLocation: `${schemaLocation}/required`,
            error: `Instance does not have required property "${key}".`
          });
        }
      }
    }
    const keys = Object.keys(instance);
    if ($minProperties !== void 0 && keys.length < $minProperties) {
      errors.push({
        instanceLocation,
        keyword: "minProperties",
        keywordLocation: `${schemaLocation}/minProperties`,
        error: `Instance does not have at least ${$minProperties} properties.`
      });
    }
    if ($maxProperties !== void 0 && keys.length > $maxProperties) {
      errors.push({
        instanceLocation,
        keyword: "maxProperties",
        keywordLocation: `${schemaLocation}/maxProperties`,
        error: `Instance does not have at least ${$maxProperties} properties.`
      });
    }
    if ($propertyNames !== void 0) {
      const keywordLocation = `${schemaLocation}/propertyNames`;
      for (const key in instance) {
        const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
        const result = validate(key, $propertyNames, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, keywordLocation);
        if (!result.valid) {
          errors.push({
            instanceLocation,
            keyword: "propertyNames",
            keywordLocation,
            error: `Property name "${key}" does not match schema.`
          }, ...result.errors);
        }
      }
    }
    if ($dependentRequired !== void 0) {
      const keywordLocation = `${schemaLocation}/dependantRequired`;
      for (const key in $dependentRequired) {
        if (key in instance) {
          const required = $dependentRequired[key];
          for (const dependantKey of required) {
            if (!(dependantKey in instance)) {
              errors.push({
                instanceLocation,
                keyword: "dependentRequired",
                keywordLocation,
                error: `Instance has "${key}" but does not have "${dependantKey}".`
              });
            }
          }
        }
      }
    }
    if ($dependentSchemas !== void 0) {
      for (const key in $dependentSchemas) {
        const keywordLocation = `${schemaLocation}/dependentSchemas`;
        if (key in instance) {
          const result = validate(instance, $dependentSchemas[key], draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${keywordLocation}/${encodePointer(key)}`, evaluated);
          if (!result.valid) {
            errors.push({
              instanceLocation,
              keyword: "dependentSchemas",
              keywordLocation,
              error: `Instance has "${key}" but does not match dependant schema.`
            }, ...result.errors);
          }
        }
      }
    }
    if ($dependencies !== void 0) {
      const keywordLocation = `${schemaLocation}/dependencies`;
      for (const key in $dependencies) {
        if (key in instance) {
          const propsOrSchema = $dependencies[key];
          if (Array.isArray(propsOrSchema)) {
            for (const dependantKey of propsOrSchema) {
              if (!(dependantKey in instance)) {
                errors.push({
                  instanceLocation,
                  keyword: "dependencies",
                  keywordLocation,
                  error: `Instance has "${key}" but does not have "${dependantKey}".`
                });
              }
            }
          } else {
            const result = validate(instance, propsOrSchema, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${keywordLocation}/${encodePointer(key)}`);
            if (!result.valid) {
              errors.push({
                instanceLocation,
                keyword: "dependencies",
                keywordLocation,
                error: `Instance has "${key}" but does not match dependant schema.`
              }, ...result.errors);
            }
          }
        }
      }
    }
    const thisEvaluated = /* @__PURE__ */ Object.create(null);
    let stop = false;
    if ($properties !== void 0) {
      const keywordLocation = `${schemaLocation}/properties`;
      for (const key in $properties) {
        if (!(key in instance)) {
          continue;
        }
        const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
        const result = validate(instance[key], $properties[key], draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, `${keywordLocation}/${encodePointer(key)}`);
        if (result.valid) {
          evaluated[key] = thisEvaluated[key] = true;
        } else {
          stop = shortCircuit;
          errors.push({
            instanceLocation,
            keyword: "properties",
            keywordLocation,
            error: `Property "${key}" does not match schema.`
          }, ...result.errors);
          if (stop)
            break;
        }
      }
    }
    if (!stop && $patternProperties !== void 0) {
      const keywordLocation = `${schemaLocation}/patternProperties`;
      for (const pattern in $patternProperties) {
        const regex2 = new RegExp(pattern, "u");
        const subSchema = $patternProperties[pattern];
        for (const key in instance) {
          if (!regex2.test(key)) {
            continue;
          }
          const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
          const result = validate(instance[key], subSchema, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, `${keywordLocation}/${encodePointer(pattern)}`);
          if (result.valid) {
            evaluated[key] = thisEvaluated[key] = true;
          } else {
            stop = shortCircuit;
            errors.push({
              instanceLocation,
              keyword: "patternProperties",
              keywordLocation,
              error: `Property "${key}" matches pattern "${pattern}" but does not match associated schema.`
            }, ...result.errors);
          }
        }
      }
    }
    if (!stop && $additionalProperties !== void 0) {
      const keywordLocation = `${schemaLocation}/additionalProperties`;
      for (const key in instance) {
        if (thisEvaluated[key]) {
          continue;
        }
        const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
        const result = validate(instance[key], $additionalProperties, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, keywordLocation);
        if (result.valid) {
          evaluated[key] = true;
        } else {
          stop = shortCircuit;
          errors.push({
            instanceLocation,
            keyword: "additionalProperties",
            keywordLocation,
            error: `Property "${key}" does not match additional properties schema.`
          }, ...result.errors);
        }
      }
    } else if (!stop && $unevaluatedProperties !== void 0) {
      const keywordLocation = `${schemaLocation}/unevaluatedProperties`;
      for (const key in instance) {
        if (!evaluated[key]) {
          const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
          const result = validate(instance[key], $unevaluatedProperties, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, keywordLocation);
          if (result.valid) {
            evaluated[key] = true;
          } else {
            errors.push({
              instanceLocation,
              keyword: "unevaluatedProperties",
              keywordLocation,
              error: `Property "${key}" does not match unevaluated properties schema.`
            }, ...result.errors);
          }
        }
      }
    }
  } else if (instanceType === "array") {
    if ($maxItems !== void 0 && instance.length > $maxItems) {
      errors.push({
        instanceLocation,
        keyword: "maxItems",
        keywordLocation: `${schemaLocation}/maxItems`,
        error: `Array has too many items (${instance.length} > ${$maxItems}).`
      });
    }
    if ($minItems !== void 0 && instance.length < $minItems) {
      errors.push({
        instanceLocation,
        keyword: "minItems",
        keywordLocation: `${schemaLocation}/minItems`,
        error: `Array has too few items (${instance.length} < ${$minItems}).`
      });
    }
    const length = instance.length;
    let i = 0;
    let stop = false;
    if ($prefixItems !== void 0) {
      const keywordLocation = `${schemaLocation}/prefixItems`;
      const length2 = Math.min($prefixItems.length, length);
      for (; i < length2; i++) {
        const result = validate(instance[i], $prefixItems[i], draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, `${keywordLocation}/${i}`);
        evaluated[i] = true;
        if (!result.valid) {
          stop = shortCircuit;
          errors.push({
            instanceLocation,
            keyword: "prefixItems",
            keywordLocation,
            error: `Items did not match schema.`
          }, ...result.errors);
          if (stop)
            break;
        }
      }
    }
    if ($items !== void 0) {
      const keywordLocation = `${schemaLocation}/items`;
      if (Array.isArray($items)) {
        const length2 = Math.min($items.length, length);
        for (; i < length2; i++) {
          const result = validate(instance[i], $items[i], draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, `${keywordLocation}/${i}`);
          evaluated[i] = true;
          if (!result.valid) {
            stop = shortCircuit;
            errors.push({
              instanceLocation,
              keyword: "items",
              keywordLocation,
              error: `Items did not match schema.`
            }, ...result.errors);
            if (stop)
              break;
          }
        }
      } else {
        for (; i < length; i++) {
          const result = validate(instance[i], $items, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, keywordLocation);
          evaluated[i] = true;
          if (!result.valid) {
            stop = shortCircuit;
            errors.push({
              instanceLocation,
              keyword: "items",
              keywordLocation,
              error: `Items did not match schema.`
            }, ...result.errors);
            if (stop)
              break;
          }
        }
      }
      if (!stop && $additionalItems !== void 0) {
        const keywordLocation2 = `${schemaLocation}/additionalItems`;
        for (; i < length; i++) {
          const result = validate(instance[i], $additionalItems, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, keywordLocation2);
          evaluated[i] = true;
          if (!result.valid) {
            stop = shortCircuit;
            errors.push({
              instanceLocation,
              keyword: "additionalItems",
              keywordLocation: keywordLocation2,
              error: `Items did not match additional items schema.`
            }, ...result.errors);
          }
        }
      }
    }
    if ($contains !== void 0) {
      if (length === 0 && $minContains === void 0) {
        errors.push({
          instanceLocation,
          keyword: "contains",
          keywordLocation: `${schemaLocation}/contains`,
          error: `Array is empty. It must contain at least one item matching the schema.`
        });
      } else if ($minContains !== void 0 && length < $minContains) {
        errors.push({
          instanceLocation,
          keyword: "minContains",
          keywordLocation: `${schemaLocation}/minContains`,
          error: `Array has less items (${length}) than minContains (${$minContains}).`
        });
      } else {
        const keywordLocation = `${schemaLocation}/contains`;
        const errorsLength = errors.length;
        let contained = 0;
        for (let j = 0; j < length; j++) {
          const result = validate(instance[j], $contains, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${j}`, keywordLocation);
          if (result.valid) {
            evaluated[j] = true;
            contained++;
          } else {
            errors.push(...result.errors);
          }
        }
        if (contained >= ($minContains || 0)) {
          errors.length = errorsLength;
        }
        if ($minContains === void 0 && $maxContains === void 0 && contained === 0) {
          errors.splice(errorsLength, 0, {
            instanceLocation,
            keyword: "contains",
            keywordLocation,
            error: `Array does not contain item matching schema.`
          });
        } else if ($minContains !== void 0 && contained < $minContains) {
          errors.push({
            instanceLocation,
            keyword: "minContains",
            keywordLocation: `${schemaLocation}/minContains`,
            error: `Array must contain at least ${$minContains} items matching schema. Only ${contained} items were found.`
          });
        } else if ($maxContains !== void 0 && contained > $maxContains) {
          errors.push({
            instanceLocation,
            keyword: "maxContains",
            keywordLocation: `${schemaLocation}/maxContains`,
            error: `Array may contain at most ${$maxContains} items matching schema. ${contained} items were found.`
          });
        }
      }
    }
    if (!stop && $unevaluatedItems !== void 0) {
      const keywordLocation = `${schemaLocation}/unevaluatedItems`;
      for (i; i < length; i++) {
        if (evaluated[i]) {
          continue;
        }
        const result = validate(instance[i], $unevaluatedItems, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, keywordLocation);
        evaluated[i] = true;
        if (!result.valid) {
          errors.push({
            instanceLocation,
            keyword: "unevaluatedItems",
            keywordLocation,
            error: `Items did not match unevaluated items schema.`
          }, ...result.errors);
        }
      }
    }
    if ($uniqueItems) {
      for (let j = 0; j < length; j++) {
        const a = instance[j];
        const ao = typeof a === "object" && a !== null;
        for (let k = 0; k < length; k++) {
          if (j === k) {
            continue;
          }
          const b = instance[k];
          const bo = typeof b === "object" && b !== null;
          if (a === b || ao && bo && deepCompareStrict(a, b)) {
            errors.push({
              instanceLocation,
              keyword: "uniqueItems",
              keywordLocation: `${schemaLocation}/uniqueItems`,
              error: `Duplicate items at indexes ${j} and ${k}.`
            });
            j = Number.MAX_SAFE_INTEGER;
            k = Number.MAX_SAFE_INTEGER;
          }
        }
      }
    }
  } else if (instanceType === "number") {
    if (draft === "4") {
      if ($minimum !== void 0 && ($exclusiveMinimum === true && instance <= $minimum || instance < $minimum)) {
        errors.push({
          instanceLocation,
          keyword: "minimum",
          keywordLocation: `${schemaLocation}/minimum`,
          error: `${instance} is less than ${$exclusiveMinimum ? "or equal to " : ""} ${$minimum}.`
        });
      }
      if ($maximum !== void 0 && ($exclusiveMaximum === true && instance >= $maximum || instance > $maximum)) {
        errors.push({
          instanceLocation,
          keyword: "maximum",
          keywordLocation: `${schemaLocation}/maximum`,
          error: `${instance} is greater than ${$exclusiveMaximum ? "or equal to " : ""} ${$maximum}.`
        });
      }
    } else {
      if ($minimum !== void 0 && instance < $minimum) {
        errors.push({
          instanceLocation,
          keyword: "minimum",
          keywordLocation: `${schemaLocation}/minimum`,
          error: `${instance} is less than ${$minimum}.`
        });
      }
      if ($maximum !== void 0 && instance > $maximum) {
        errors.push({
          instanceLocation,
          keyword: "maximum",
          keywordLocation: `${schemaLocation}/maximum`,
          error: `${instance} is greater than ${$maximum}.`
        });
      }
      if ($exclusiveMinimum !== void 0 && instance <= $exclusiveMinimum) {
        errors.push({
          instanceLocation,
          keyword: "exclusiveMinimum",
          keywordLocation: `${schemaLocation}/exclusiveMinimum`,
          error: `${instance} is less than ${$exclusiveMinimum}.`
        });
      }
      if ($exclusiveMaximum !== void 0 && instance >= $exclusiveMaximum) {
        errors.push({
          instanceLocation,
          keyword: "exclusiveMaximum",
          keywordLocation: `${schemaLocation}/exclusiveMaximum`,
          error: `${instance} is greater than or equal to ${$exclusiveMaximum}.`
        });
      }
    }
    if ($multipleOf !== void 0) {
      const remainder = instance % $multipleOf;
      if (Math.abs(0 - remainder) >= 11920929e-14 && Math.abs($multipleOf - remainder) >= 11920929e-14) {
        errors.push({
          instanceLocation,
          keyword: "multipleOf",
          keywordLocation: `${schemaLocation}/multipleOf`,
          error: `${instance} is not a multiple of ${$multipleOf}.`
        });
      }
    }
  } else if (instanceType === "string") {
    const length = $minLength === void 0 && $maxLength === void 0 ? 0 : ucs2length(instance);
    if ($minLength !== void 0 && length < $minLength) {
      errors.push({
        instanceLocation,
        keyword: "minLength",
        keywordLocation: `${schemaLocation}/minLength`,
        error: `String is too short (${length} < ${$minLength}).`
      });
    }
    if ($maxLength !== void 0 && length > $maxLength) {
      errors.push({
        instanceLocation,
        keyword: "maxLength",
        keywordLocation: `${schemaLocation}/maxLength`,
        error: `String is too long (${length} > ${$maxLength}).`
      });
    }
    if ($pattern !== void 0 && !new RegExp($pattern, "u").test(instance)) {
      errors.push({
        instanceLocation,
        keyword: "pattern",
        keywordLocation: `${schemaLocation}/pattern`,
        error: `String does not match pattern.`
      });
    }
    if ($format !== void 0 && format[$format] && !format[$format](instance)) {
      errors.push({
        instanceLocation,
        keyword: "format",
        keywordLocation: `${schemaLocation}/format`,
        error: `String does not match format "${$format}".`
      });
    }
  }
  return { valid: errors.length === 0, errors };
}

// node_modules/@cfworker/json-schema/dist/esm/validator.js
var Validator = class {
  schema;
  draft;
  shortCircuit;
  lookup;
  constructor(schema4, draft = "2019-09", shortCircuit = true) {
    this.schema = schema4;
    this.draft = draft;
    this.shortCircuit = shortCircuit;
    this.lookup = dereference(schema4);
  }
  validate(instance) {
    return validate(instance, this.schema, this.draft, this.lookup, this.shortCircuit);
  }
  addSchema(schema4, id) {
    if (id) {
      schema4 = { ...schema4, $id: id };
    }
    dereference(schema4, this.lookup);
  }
};

// src/contracts.ts
var HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
function isRecord4(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
async function yamlDoc(source, svc, a) {
  return await readYaml(source, svc, a.path) ?? {};
}
function resolveRefs(node, doc, stack = []) {
  if (Array.isArray(node)) return node.map((n) => resolveRefs(n, doc, stack));
  if (!isRecord4(node)) return node;
  const ref = node.$ref;
  if (typeof ref === "string" && ref.startsWith("#/")) {
    if (stack.includes(ref)) return { $ref: ref, circular: true };
    return resolveRefs(resolvePointer(doc, ref.slice(1)), doc, [...stack, ref]);
  }
  const out = {};
  for (const [k, v] of Object.entries(node)) out[k] = resolveRefs(v, doc, stack);
  return out;
}
async function getOperation(source, args) {
  const { operation_id = null, method = null, path: route = null, max_bytes = DEFAULT_MAX_BYTES } = args;
  const svc = await service(source, args.service);
  const specs = artifacts(svc).filter((a) => a.kind === "openapi");
  const events = artifacts(svc).filter((a) => a.kind === "asyncapi");
  if (specs.length === 0 && events.length === 0) {
    throw new Error(`Service ${pyRepr(svc.name)} declares no OpenAPI or AsyncAPI contract, so it has no operations`);
  }
  if (method === null !== (route === null)) {
    throw new Error("method and route go together: pass both, or operation_id instead");
  }
  const index = [];
  for (const a of specs) {
    const doc = await yamlDoc(source, svc, a);
    for (const [p, item] of Object.entries(doc.paths ?? {})) {
      if (!isRecord4(item)) continue;
      for (const m of HTTP_METHODS) {
        const op = item[m];
        if (!isRecord4(op)) continue;
        const hit = operation_id !== null && op.operationId === operation_id || method !== null && m === method.toLowerCase() && p === route;
        if (!hit) {
          index.push({
            kind: "http",
            operation_id: op.operationId ?? null,
            method: m.toUpperCase(),
            route: p,
            summary: summaryOf(op.summary)
          });
          continue;
        }
        const raw = {
          ...op,
          // Path-level parameters apply to every operation under the path.
          parameters: [...item.parameters ?? [], ...op.parameters ?? []]
        };
        const resolved = resolveRefs(raw, doc);
        const out = {
          service: svc.name,
          kind: "http",
          path: a.path,
          version: a.version ?? null,
          authority: "contract of record",
          method: m.toUpperCase(),
          route: p,
          operation_id: op.operationId ?? null,
          summary: summaryOf(op.summary),
          operation: resolved,
          refs_resolved: true,
          truncated: false
        };
        if (typeof op.operationId === "string") {
          const callers = await callersOf(source, svc.name, op.operationId);
          if (callers.services.length) out.called_by = callers.services;
          if (callers.clients.length) out.called_by_clients = callers.clients;
        }
        if (utf8Len(JSON.stringify(out)) > max_bytes) {
          out.operation = raw;
          out.refs_resolved = false;
          out.truncated = true;
          out.note = `The resolved operation exceeds ${max_bytes} bytes, so its $refs are left as pointers - fetch each with get_artifact(section=...) or raise max_bytes.`;
        }
        const concepts = await conceptLabels(source, svc, doc, "/paths", out.operation);
        if (concepts.length) out.concepts = concepts;
        return out;
      }
    }
  }
  for (const a of events) {
    const doc = await yamlDoc(source, svc, a);
    for (const [id, op] of Object.entries(doc.operations ?? {})) {
      if (!isRecord4(op)) continue;
      const channel = doc.channels?.[refName(op.channel)];
      const address = isRecord4(channel) && typeof channel.address === "string" ? channel.address : null;
      const summary = summaryOf(op.summary ?? op.description);
      if (operation_id !== id) {
        index.push({ kind: "event", operation_id: id, action: op.action ?? null, address, summary });
        continue;
      }
      const refs = Array.isArray(op.messages) ? op.messages : Object.keys(isRecord4(channel) && isRecord4(channel.messages) ? channel.messages : {}).map((name) => ({
        $ref: `#/components/messages/${name}`
      }));
      const carried = (resolve) => refs.map((ref) => {
        const body = resolveRefs(ref, doc);
        const payload = doc.components?.messages?.[refName(ref)]?.payload ?? body.payload ?? {};
        return {
          name: refName(ref),
          ...summaryOf(body.summary ?? body.title) ? { summary: summaryOf(body.summary ?? body.title) } : {},
          ...typeof body.contentType === "string" ? { content_type: body.contentType } : {},
          payload: resolve ? resolveRefs(payload, doc) : payload
        };
      });
      const services = [...(await source.loadServices()).values()];
      const on = (key) => address === null ? [] : pySorted(
        services.filter((s) => s.name !== svc.name && (s.manifest[key] ?? []).includes(address)).map((s) => s.name)
      );
      const out = {
        service: svc.name,
        kind: "event",
        path: a.path,
        version: a.version ?? null,
        authority: "contract of record",
        operation_id: id,
        action: op.action ?? null,
        address,
        // The other names its messages go by.
        identifiers: identifiers((await eventsOf(source, svc)).filter((e) => e.operation_id === id)),
        summary,
        messages: carried(true),
        refs_resolved: true,
        truncated: false,
        // Who is on the other end of the channel.
        ...op.action === "receive" ? { produced_by: on("produces") } : { consumed_by: on("consumes") }
      };
      if (utf8Len(JSON.stringify(out)) > max_bytes) {
        out.messages = carried(false);
        out.refs_resolved = false;
        out.truncated = true;
        out.note = `The resolved messages exceed ${max_bytes} bytes, so their payload $refs are left as pointers - fetch one with get_message_schema or raise max_bytes.`;
      }
      return out;
    }
  }
  if (operation_id === null && method === null) {
    return { service: svc.name, operations: index };
  }
  if (operation_id !== null) {
    const id = oneOf(await eventsOf(source, svc), operation_id, "operation_id", pyRepr(svc.name));
    if (id && id !== operation_id) {
      return { asked_as: operation_id, ...await getOperation(source, { ...args, operation_id: id }) };
    }
  }
  const wanted = operation_id !== null ? `operation_id ${pyRepr(operation_id)}` : `${method} ${route}`;
  const known = index.map(
    (o) => o.kind === "event" ? `${o.action} ${o.address} (${o.operation_id})` : `${o.method} ${o.route} (${o.operation_id ?? "no operationId"})`
  );
  throw new Error(`No operation ${wanted} on ${pyRepr(svc.name)}. Operations: ${pyList(known)}`);
}
function refName(ref) {
  return String(ref?.$ref ?? "").split("/").pop() ?? "";
}
function column(p) {
  const out = {
    name: p.name ?? null,
    logical_type: p.logicalType ?? null,
    physical_type: p.physicalType ?? null,
    required: p.required === true,
    unique: p.unique === true,
    primary_key: p.primaryKey === true,
    description: summaryOf(p.description)
  };
  if (Array.isArray(p.enum)) out.enum = p.enum;
  if (Array.isArray(p.synonyms)) out.synonyms = p.synonyms;
  if (Array.isArray(p.quality)) out.quality = p.quality;
  if (Array.isArray(p.relationships)) out.relationships = p.relationships;
  if (p.partitioned === true) out.partitioned = true;
  return out;
}
function tableRelationships(t) {
  const out = [...t.relationships ?? []];
  for (const p of t.properties ?? []) {
    for (const r of p?.relationships ?? []) out.push({ ...r, from: `${t.name}.${p.name}` });
  }
  return out;
}
async function getDataContract(source, args) {
  const { path = null, table = null } = args;
  const svc = await service(source, args.service);
  let contracts = artifacts(svc).filter((a2) => a2.kind === "data-contract");
  if (contracts.length === 0) {
    throw new Error(`Service ${pyRepr(svc.name)} declares no data contracts`);
  }
  if (path !== null) {
    artifactMeta(svc, path);
    contracts = contracts.filter((a2) => a2.path === path);
    if (contracts.length === 0) {
      throw new Error(`${pyRepr(path)} is not a data contract`);
    }
  }
  const docs = [];
  for (const a2 of contracts) docs.push([a2, await yamlDoc(source, svc, a2)]);
  if (table !== null) {
    const names = [];
    for (const [a2, doc2] of docs) {
      for (const t of doc2.schema ?? []) {
        names.push(String(t?.name));
        if (t?.name !== table && t?.physicalName !== table) continue;
        const labels = new Map(
          (await conceptLabels(source, svc, doc2, "/schema", { properties: t.properties ?? [] })).map((l) => [
            l.property,
            l.concept
          ])
        );
        return {
          service: svc.name,
          path: a2.path,
          contract: doc2.id ?? null,
          version: a2.version ?? null,
          authority: "contract of record",
          table: t.name,
          physical_name: t.physicalName ?? null,
          description: summaryOf(t.description),
          columns: (t.properties ?? []).map((p) => {
            const concept = labels.get(String(p?.name));
            return concept ? { ...column(p), concept } : column(p);
          }),
          relationships: tableRelationships(t),
          quality: t.quality ?? []
        };
      }
    }
    throw new Error(`No table ${pyRepr(table)} on ${pyRepr(svc.name)}. Tables: ${pyList(names)}`);
  }
  const overview = ([a2, doc2]) => ({
    path: a2.path,
    id: doc2.id ?? null,
    name: doc2.name ?? null,
    version: doc2.version ?? null,
    status: doc2.status ?? null,
    purpose: summaryOf(doc2.description?.purpose),
    tables: (doc2.schema ?? []).map((t) => ({
      name: t?.name ?? null,
      description: summaryOf(t?.description),
      column_count: (t?.properties ?? []).length,
      relationships: tableRelationships(t ?? {}).length
    }))
  });
  if (path === null) {
    return { service: svc.name, contracts: docs.map(overview) };
  }
  const [a, doc] = docs[0];
  return {
    service: svc.name,
    ...overview([a, doc]),
    authority: "contract of record",
    description: doc.description ?? null,
    // Reader guidance is part of the gated contract, not a comment.
    context: doc.context ?? null,
    quality: doc.quality ?? []
  };
}
var GROWING = ["features", "scenarios", "relationships", "data_contracts", "journeys", "carried_by", "talk_to"];
function boundLists(result, maxBytes) {
  const size = (v) => utf8Len(JSON.stringify(v, null, 2));
  if (size(result) <= maxBytes) return result;
  const out = { ...result };
  const totals = {};
  for (; ; ) {
    const longest = GROWING.filter((k) => Array.isArray(out[k]) && out[k].length > 1).sort(
      (a, b) => size(out[b]) - size(out[a])
    )[0];
    if (!longest) break;
    totals[longest] ??= out[longest].length;
    out[longest] = out[longest].slice(0, Math.ceil(out[longest].length / 2));
    if (size(out) <= maxBytes) break;
  }
  const truncated = Object.fromEntries(
    Object.entries(totals).map(([k, total]) => [k, { returned: out[k].length, total }])
  );
  return {
    ...out,
    truncated,
    truncated_note: `Kept to ${maxBytes} bytes: the lists in truncated are cut short, each with how many of how many it kept. Raise max_bytes for the rest.`
  };
}
async function taggedScenarios(source, svc, operations) {
  const out = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "feature")) {
    let text;
    try {
      text = await read(source, svc, a.path);
    } catch (err) {
      if (err instanceof ArtifactMissingError) continue;
      throw err;
    }
    const scenarios = splitGherkin(text).scenarios.filter((s) => s.operations.some((id) => operations.includes(id))).map((s) => s.name);
    if (scenarios.length) out.push({ path: a.path, scenarios });
  }
  return out;
}
async function operationImpact(source, svc, operation) {
  const known = [];
  let found = null;
  for (const a of artifacts(svc)) {
    if (a.kind === "openapi") {
      const doc = await yamlDoc(source, svc, a);
      for (const [route, item] of Object.entries(doc.paths ?? {})) {
        for (const method of HTTP_METHODS.filter((m) => isRecord4(item) && isRecord4(item[m]))) {
          const op = item[method];
          if (typeof op.operationId !== "string") continue;
          known.push(op.operationId);
          if (op.operationId === operation && !found) {
            const callers = await callersOf(source, svc.name, operation);
            const talk = await talkTo(source, callers.services, callers.clients);
            found = {
              kind: "http",
              path: a.path,
              method: method.toUpperCase(),
              route,
              responses: Object.keys(op.responses ?? {}),
              ...op.deprecated === true ? { deprecated: true } : {},
              // Who says it calls this: services (calls in service.yaml) and clients.
              called_by: callers.services,
              called_by_clients: callers.clients,
              // The client journeys that take it: behaviour beyond this service that a change reaches.
              journeys: await journeysTaking(source, svc.name, operation),
              talk_to: talk
            };
          }
        }
      }
    }
    if (a.kind === "asyncapi") {
      const doc = await yamlDoc(source, svc, a);
      for (const [id, op] of Object.entries(doc.operations ?? {})) {
        known.push(id);
        if (id !== operation || found || !isRecord4(op)) continue;
        const channelKey = String(op.channel?.$ref ?? "").split("/").pop() ?? "";
        const address = doc.channels?.[channelKey]?.address;
        const messages = (Array.isArray(op.messages) ? op.messages : []).map((m) => String(m?.$ref ?? "").split("/").pop()).filter(Boolean);
        const services = [...(await source.loadServices()).values()];
        const receives = op.action === "receive";
        const producers = address ? pySorted(services.filter((s) => (s.manifest.produces ?? []).includes(String(address))).map((s) => s.name)) : [];
        const consumers = address ? pySorted(
          services.filter((s) => (s.manifest.consumes ?? []).includes(String(address))).map((s) => s.name).filter((name) => !(receives && name === svc.name))
        ) : [];
        const readers = address ? await clientsConsuming(source, String(address)) : [];
        const talk = receives ? await talkTo(source, producers.filter((p) => p !== svc.name)) : await talkTo(source, consumers, readers);
        found = {
          kind: "event",
          path: a.path,
          action: op.action,
          address: address ?? null,
          messages,
          identifiers: identifiers((await eventsOf(source, svc)).filter((e) => e.operation_id === operation)),
          produced_by: producers,
          consumed_by: consumers,
          consumed_by_clients: readers,
          talk_to: talk,
          ...receives ? {
            receive_note: `${svc.name} receives this: the message is ${producers.filter((p) => p !== svc.name).join(", ") || "its producer"}'s to change, and what ${svc.name} does with it is what the scenarios below state. consumed_by is who else listens.`
          } : {}
        };
      }
    }
  }
  if (!found) {
    const id = oneOf(await eventsOf(source, svc), operation, "operation_id", pyRepr(svc.name));
    if (id && id !== operation) return { asked_as: operation, ...await operationImpact(source, svc, id) };
    throw new Error(
      `No operation ${pyRepr(operation)} on ${pyRepr(svc.name)}. Operations: ${pyList(pySorted(new Set(known)))}`
    );
  }
  const features = await taggedScenarios(source, svc, [operation]);
  const count = features.reduce((n, f) => n + f.scenarios.length, 0);
  const slos = (await serviceSlos(source, svc)).filter(
    (s) => s.about === "service" || s.operations.includes(operation)
  );
  return {
    service: svc.name,
    operation_id: operation,
    ...found,
    // The same key as message=: scenarios are the ones tagged with the
    // operation; features, where a mode has it, is text that names a thing.
    scenarios: features,
    slos,
    note: `${count} scenario(s) are tagged @operation:${operation}: they are the behaviour a change to it must keep or deliberately restate. Changing or removing one is a behaviour change (check:compat lists it and asks for at least a minor).`
  };
}
async function featureMentions(source, needles, names) {
  const out = [];
  for (const svc of (await source.loadServices()).values()) {
    for (const a of artifacts(svc).filter((x) => x.kind === "feature")) {
      let text;
      try {
        text = await read(source, svc, a.path);
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
      const scenarios = splitGherkin(text).scenarios.filter((s) => names ? names(s.gherkin, svc.name) : needles.some((n) => s.gherkin.includes(n))).map((s) => s.name);
      if (scenarios.length) out.push({ service: svc.name, path: a.path, scenarios });
    }
  }
  return out;
}
function namesWord(text, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`).test(text);
}
async function messageImpact(source, svc, message) {
  const addresses2 = /* @__PURE__ */ new Set();
  const known = [];
  const operations = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "asyncapi")) {
    const doc = await yamlDoc(source, svc, a);
    known.push(...Object.keys(doc.components?.messages ?? {}));
    for (const [id, op] of Object.entries(doc.operations ?? {})) {
      const carried = (isRecord4(op) && Array.isArray(op.messages) ? op.messages : []).map(
        (m) => String(m?.$ref ?? "").split("/").pop()
      );
      if (carried.includes(message) && !operations.includes(id)) operations.push(id);
    }
    for (const channel of Object.values(doc.channels ?? {})) {
      if (!isRecord4(channel) || !channel.address) continue;
      for (const [key, m] of Object.entries(channel.messages ?? {})) {
        const ref = isRecord4(m) && typeof m.$ref === "string" ? m.$ref.split("/").pop() : null;
        if (key === message || ref === message) addresses2.add(String(channel.address));
      }
    }
  }
  const events = await eventsOf(source, svc);
  if (!known.includes(message)) {
    const name = oneOf(events, message, "message", pyRepr(svc.name));
    if (name && name !== message) return { asked_as: message, ...await messageImpact(source, svc, name) };
    throw new Error(
      `No message ${pyRepr(message)} on ${pyRepr(svc.name)}. Messages: ${pyList(pySorted(known))}`
    );
  }
  const named = identifiers(events.filter((e) => e.message === message));
  const services = await source.loadServices();
  const clientReaders = /* @__PURE__ */ new Map();
  for (const address of addresses2) clientReaders.set(address, await clientsConsuming(source, address));
  const channels = pySorted(addresses2).map((address) => ({
    address,
    consumed_by_clients: clientReaders.get(address),
    produced_by: pySorted(
      [...services.values()].filter((s) => (s.manifest.produces ?? []).includes(address)).map((s) => s.name)
    ),
    consumed_by: pySorted(
      [...services.values()].filter((s) => (s.manifest.consumes ?? []).includes(address)).map((s) => s.name)
    )
  }));
  const records = [];
  for (const s of services.values()) {
    for (const a of artifacts(s).filter((x) => x.kind === "data-contract")) {
      let text;
      try {
        text = await read(source, s, a.path);
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
      const hits = [...addresses2].filter((addr) => text.includes(addr));
      if (hits.length) records.push({ service: s.name, path: a.path, mentions: pySorted(hits) });
    }
  }
  const consumers = pySorted(new Set(channels.flatMap((c) => c.consumed_by)));
  const clients = pySorted(new Set([...clientReaders.values()].flat()));
  const pin = await source.pinned();
  const owners = pySorted(new Set(channels.flatMap((c) => c.produced_by))).filter((p) => p !== svc.name);
  const isCopy = channels.length > 0 && channels.every((c) => !c.produced_by.includes(svc.name)) && owners.length > 0;
  if (isCopy) {
    const talk2 = await talkTo(source, owners);
    return {
      service: svc.name,
      message,
      identifiers: named,
      copy_of: owners.map((owner) => ({ service: owner, message })),
      channels,
      talk_to: talk2,
      operations,
      scenarios: await taggedScenarios(source, svc, operations),
      note: `${svc.name} receives ${message}: this is its copy of what ${owners.join(", ")} publishes, and it is ${owners.join(", ")}'s to change. For who a change reaches, ask impact(service=${pyRepr(owners[0])}, message=${pyRepr(message)}). What ${svc.name} does with the message is what the scenarios above state.`
    };
  }
  const talk = await talkTo(source, consumers, clients);
  return {
    service: svc.name,
    message,
    identifiers: named,
    channels,
    consumers,
    clients,
    // The teams behind those consumers: who to agree a change with.
    talk_to: talk,
    operations,
    scenarios: await taggedScenarios(source, svc, operations),
    features: await featureMentions(source, [`"${message}"`, ...[...addresses2].map((a) => `"${a}"`)]),
    data_contracts: records,
    note: pin ? `Only ${pin.several ? "what this repository pins" : "this service"} is visible here, so who ${pin.several ? "else " : ""}consumes this message's channels cannot be said: ask the suite itself (its hosted endpoint, or its repository) who a change reaches. A change still takes the version gates.` : consumers.length + clients.length === 0 ? "No service or declared client consumes this message's channels; a change still takes the version gates." : `A breaking change to ${message} breaks ${[...consumers, ...clients].join(", ")}: it needs a new major channel (.vN) or their agreement, and a major service bump.`
  };
}
function refersTo(ref, target) {
  const raw = String(ref ?? "");
  const [file, pointer] = raw.includes("#") ? raw.split("#") : [null, raw];
  if (file && file.split("/").pop() !== target.file.split("/").pop()) return false;
  if (pointer === `${target.table}.${target.col}`) return true;
  const parts = pointer.split("/").filter(Boolean);
  const at = parts.indexOf("properties");
  return parts[0] === "schema" && parts[1] === target.tableId && at !== -1 && parts[at + 1] === target.colId;
}
async function columnImpact(source, svc, target) {
  const [table, col] = target.split(".");
  if (!table || !col) {
    throw new Error(`column must be <table>.<column>, got ${pyRepr(target)}`);
  }
  let found = null;
  const tables = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "data-contract")) {
    for (const t of (await yamlDoc(source, svc, a)).schema ?? []) {
      tables.push(String(t?.name));
      const p = t?.name === table ? (t.properties ?? []).find((x) => x?.name === col) : null;
      if (p && !found) {
        found = {
          table,
          tableId: String(t.id ?? t.name),
          col,
          colId: String(p.id ?? p.name),
          file: a.path
        };
      }
    }
  }
  if (!found) {
    throw new Error(
      `No column ${pyRepr(target)} in ${pyRepr(svc.name)}'s data contracts. Tables: ${pyList(tables)}`
    );
  }
  const relationships = [];
  for (const s of (await source.loadServices()).values()) {
    for (const a of artifacts(s).filter((x) => x.kind === "data-contract")) {
      let doc;
      try {
        doc = await yamlDoc(source, s, a);
      } catch (err) {
        if (skippable(source, err)) continue;
        throw err;
      }
      for (const t of doc.schema ?? []) {
        for (const r of tableRelationships(t ?? {})) {
          const ends = [...[r.to].flat(), ...[r.from].flat()];
          const local = (e) => String(e ?? "").includes("#") || s.name === svc.name && a.path === found.file;
          if (ends.some((e) => local(e) && refersTo(e, found))) {
            relationships.push({ service: s.name, path: a.path, table: t.name, ...r });
          }
        }
      }
    }
  }
  const readers = pySorted(
    [...(await clientIndex(source)).values()].filter((c) => c.reads.some((r) => r.service === svc.name && r.path === found.file)).map((c) => c.name)
  );
  const talk = await talkTo(source, [], readers);
  const features = await featureMentions(
    source,
    [],
    (gherkin, name) => name === svc.name ? namesWord(gherkin, col) : namesWord(gherkin, `${table}.${col}`) || namesWord(gherkin, table) && namesWord(gherkin, col)
  );
  return {
    service: svc.name,
    column: target,
    path: found.file,
    relationships,
    read_by_clients: readers,
    talk_to: talk,
    features,
    note: "Removing or retyping a column is breaking (check:compat asks for a major); every relationship listed above stops resolving if it goes" + (readers.length ? `, and ${readers.join(", ")} read${readers.length === 1 ? "s" : ""} this data contract.` : ".")
  };
}
async function impact(source, args) {
  const message = args.message ?? null;
  const col = args.column ?? null;
  const operation = args.operation ?? null;
  const concept = args.concept ?? null;
  const rule = args.rule ?? null;
  if ([message, col, operation, concept, rule].filter((x) => x !== null).length !== 1) {
    throw new Error(
      "Pass exactly one of message= (an AsyncAPI message), column= (<table>.<column>), operation_id= (an operationId or AsyncAPI operation), concept= (<domain>/<name>) or rule= (<domain>.<concept>.<rule>)"
    );
  }
  const budget = args.max_bytes ?? DEFAULT_MAX_BYTES;
  if (concept !== null) return boundLists(await conceptImpact(source, concept), budget);
  if (rule !== null) {
    return boundLists(
      await ruleImpact(source, rule, (s, op) => operationImpact(source, s, op)),
      budget
    );
  }
  if (!args.service) throw new Error("service= is required with message=, column= or operation_id=");
  const svc = await service(source, args.service);
  const out = boundLists(
    operation !== null ? await operationImpact(source, svc, operation) : message !== null ? await messageImpact(source, svc, message) : await columnImpact(source, svc, col),
    budget
  );
  const life = lifecycle(svc.manifest);
  if (life.status === "published") return out;
  return {
    ...out,
    service_status: life.status,
    ...life.deprecation !== void 0 ? { deprecation: life.deprecation } : {},
    lifecycle_note: life.status === "deprecated" ? "This service is deprecated: its consumers are being asked to move, so prefer retiring over extending it." : "This service is a draft: nothing is released or pinned yet, so it changes without version bumps."
  };
}
function nullableToUnion(node) {
  if (Array.isArray(node)) return node.map(nullableToUnion);
  if (!isRecord4(node)) return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) out[k] = nullableToUnion(v);
  if (out.nullable === true && typeof out.type === "string") out.type = [out.type, "null"];
  delete out.nullable;
  return out;
}
var MAX_ERRORS = 50;
function jsonBody(content) {
  if (!isRecord4(content)) return void 0;
  const type = Object.keys(content).find((t) => /(^|[/+])json\b/.test(t));
  return type ? content[type]?.schema : void 0;
}
async function validatePayload(source, args) {
  const svc = await service(source, args.service);
  const operationId = args.operation_id ?? null;
  const response = args.response === null || args.response === void 0 ? null : String(args.response);
  if ((args.message === null || args.message === void 0) === (operationId === null)) {
    throw new Error(
      "Pass message= (a named message or schema) or operation_id= (the request body of an HTTP operation, a response of it with response=<status>, or the message of an event operation), and not both."
    );
  }
  if (response !== null && operationId === null) {
    throw new Error("response= goes with operation_id=: it names which response of that operation to check against.");
  }
  let payload = args.payload;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch (err) {
      throw new Error(`payload is not valid JSON: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (payload === void 0) {
    throw new Error("payload is required: the JSON value to validate, as an object or a JSON string.");
  }
  const explicit = args.path !== null && args.path !== void 0;
  const what = `${pyRepr(operationId ?? args.message ?? "")} on ${pyRepr(svc.name)}`;
  const known = [];
  const candidates = [];
  for (const kind of ["asyncapi", "openapi"]) {
    for (const a of artifacts(svc).filter((x) => x.kind === kind)) {
      const doc = await yamlDoc(source, svc, a);
      if (operationId === null) {
        const pool = (kind === "asyncapi" ? doc.components?.messages : doc.components?.schemas) ?? {};
        known.push(...Object.keys(pool));
        if (!isRecord4(pool[args.message])) continue;
        const body = pool[args.message];
        let schema5 = resolveRefs(kind === "asyncapi" ? body.payload ?? {} : body, doc);
        if (kind === "openapi") schema5 = nullableToUnion(schema5);
        candidates.push([a, { kind, schema: schema5 }]);
        continue;
      }
      if (kind === "asyncapi") {
        known.push(...Object.keys(doc.operations ?? {}));
        const op = doc.operations?.[operationId];
        if (!isRecord4(op)) continue;
        if (response !== null) {
          throw new Error(`${pyRepr(operationId)} is an event operation: it has messages, not responses. Leave response= out.`);
        }
        const channel = doc.channels?.[refName(op.channel)];
        const names = Array.isArray(op.messages) ? op.messages.map(refName) : Object.keys(isRecord4(channel) && isRecord4(channel.messages) ? channel.messages : {});
        if (names.length !== 1) {
          throw new Error(
            `${pyRepr(operationId)} carries ${names.length} messages (${pyList(names)}), so which one to check against is not said. Pass message= instead.`
          );
        }
        const body = doc.components?.messages?.[names[0]];
        candidates.push([
          a,
          { kind, schema: resolveRefs(isRecord4(body) ? body.payload ?? {} : {}, doc), part: `message ${names[0]}` }
        ]);
        continue;
      }
      for (const item of Object.values(doc.paths ?? {})) {
        for (const m of HTTP_METHODS.filter((x) => isRecord4(item) && isRecord4(item[x]))) {
          const op = item[m];
          if (typeof op.operationId === "string") known.push(op.operationId);
          if (op.operationId !== operationId) continue;
          let declared;
          let part;
          if (response === null) {
            declared = jsonBody(resolveRefs(op.requestBody ?? {}, doc).content);
            part = "request body";
            if (declared === void 0) {
              throw new Error(
                `${pyRepr(operationId)} takes no JSON request body. To check one of its responses pass response=<status>: ${pyList(Object.keys(op.responses ?? {}))}`
              );
            }
          } else {
            const responses = op.responses ?? {};
            if (!(response in responses)) {
              throw new Error(
                `${pyRepr(operationId)} declares no response ${pyRepr(response)}. Responses: ${pyList(Object.keys(responses))}`
              );
            }
            declared = jsonBody(resolveRefs(responses[response], doc).content);
            part = `response ${response}`;
            if (declared === void 0) {
              throw new Error(`Response ${pyRepr(response)} of ${pyRepr(operationId)} has no JSON body to check against.`);
            }
          }
          candidates.push([a, { kind, schema: nullableToUnion(resolveRefs(declared, doc)), part }]);
        }
      }
    }
  }
  const chosen = chooseContract(candidates, args.path, what);
  if (chosen === null) {
    const events = await eventsOf(source, svc);
    const asked = operationId ?? args.message ?? "";
    const name = oneOf(events, asked, operationId === null ? "message" : "operation_id", pyRepr(svc.name));
    if (name && name !== asked) {
      const again = await validatePayload(
        source,
        operationId === null ? { ...args, message: name } : { ...args, operation_id: name }
      );
      return { asked_as: asked, ...again };
    }
    throw new Error(
      operationId === null ? `No message or schema ${pyRepr(args.message ?? "")} on ${pyRepr(svc.name)}. Known: ${pyList(pySorted(new Set(known)))}` : `No operation ${pyRepr(operationId)} on ${pyRepr(svc.name)}. Operations: ${pyList(pySorted(new Set(known)))}`
    );
  }
  const schema4 = chosen.value.schema;
  const origin = chosen.value.kind;
  const version = chosen.artifact.version ?? null;
  let found;
  let partial = false;
  try {
    found = new Validator(schema4, "7", false).validate(payload);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    found = new Validator(schema4, "7", true).validate(payload);
    partial = true;
  }
  const errors = found.valid ? [] : leafErrors(found.errors, schema4);
  const cut = errors.length > MAX_ERRORS;
  return {
    service: svc.name,
    ...operationId === null ? { message: args.message } : { operation_id: operationId, checked: chosen.value.part },
    source: origin,
    path: chosen.artifact.path,
    version,
    valid: found.valid,
    errors: cut ? errors.slice(0, MAX_ERRORS) : errors,
    ...cut ? {
      error_count: errors.length,
      errors_truncated: true,
      note: `The first ${MAX_ERRORS} of ${errors.length} errors. Fix those and validate again: the rest are usually the same mistake repeated.`
    } : {},
    ...partial ? {
      errors_truncated: true,
      note: "The payload is too large to list every error in, so these are the first found. Validate a smaller sample of it for the rest."
    } : {},
    ...alsoIn(chosen, explicit)
  };
}
var WRAPPERS = /* @__PURE__ */ new Set(["properties", "items", "prefixItems", "allOf", "$ref", "false"]);
function leafErrors(errors, schema4) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const e of errors) {
    if (WRAPPERS.has(e.keyword)) continue;
    let path = e.instanceLocation.replace(/^#/, "") || "/";
    let message = e.error;
    if (e.keyword === "additionalProperties") {
      const name = /Property "([^"]+)"/.exec(e.error)?.[1];
      if (name === void 0) continue;
      const parentPointer = e.keywordLocation.replace(/^#/, "").replace(/\/additionalProperties$/, "");
      let parent;
      try {
        parent = parentPointer ? resolvePointer(schema4, parentPointer) : schema4;
      } catch {
        parent = null;
      }
      if (isRecord4(parent) && isRecord4(parent.properties) && name in parent.properties) continue;
      path = `${path === "/" ? "" : path}/${name}`;
      message = `unexpected property "${name}" - the schema does not allow additional properties`;
    }
    const key = `${path}\0${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, message });
  }
  return out;
}

// src/indexes.ts
var isRecord5 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var HTTP_METHODS2 = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
var INDEX_PAGE = 100;
var INDEX_PAGE_MAX = 500;
function page(all, args, key, narrow) {
  const limit = Math.max(1, Math.min(args.limit ?? INDEX_PAGE, INDEX_PAGE_MAX));
  const offset = Math.max(0, args.offset ?? 0);
  const items = all.slice(offset, offset + limit);
  const next = offset + items.length;
  const more = next < all.length;
  return {
    [key]: items,
    total: all.length,
    returned: items.length,
    truncated: more,
    ...offset > 0 ? { offset } : {},
    ...more ? { next_offset: next, note: `These are ${items.length} of ${all.length}. Pass offset=${next} for the next, or narrow with ${narrow}.` } : {}
  };
}
async function scoped(source, args) {
  const all = [...(await source.loadServices()).values()];
  if (args.service) return [await service(source, args.service)];
  if (args.domain) {
    const inUse = new Set(all.map((s) => String(s.manifest.domain ?? "")).filter(Boolean));
    const declared = await domainIndex(source);
    if (!inUse.has(args.domain) && !declared?.has(args.domain)) {
      throw new Error(noSuch("domain", args.domain, /* @__PURE__ */ new Set([...inUse, ...declared?.keys() ?? []]), "Domains", "list_domains"));
    }
    return all.filter((s) => s.manifest.domain === args.domain);
  }
  return all;
}
async function listChannels(source, args = {}) {
  const all = [...(await source.loadServices()).values()];
  const within = new Set((await scoped(source, args)).map((s) => s.name));
  const narrowed = Boolean(args.service || args.domain);
  const channels = /* @__PURE__ */ new Map();
  const at = (address) => {
    let c = channels.get(address);
    if (!c) channels.set(address, c = { produced_by: [], consumed_by: [], inScope: false });
    return c;
  };
  for (const svc of all) {
    for (const key of ["produces", "consumes"]) {
      for (const address of Array.isArray(svc.manifest[key]) ? svc.manifest[key] : []) {
        if (typeof address !== "string") continue;
        const c = at(address);
        (key === "produces" ? c.produced_by : c.consumed_by).push(svc.name);
        if (within.has(svc.name)) c.inScope = true;
      }
    }
  }
  const clients = /* @__PURE__ */ new Map();
  for (const client of (await clientIndex(source)).values()) {
    for (const address of client.consumes) clients.set(address, [...clients.get(address) ?? [], client.name]);
  }
  const senders = /* @__PURE__ */ new Map();
  for (const e of await externalList(source)) for (const c of e.channels) senders.set(c.address, e.name);
  const list = pySorted(channels.keys()).filter((address) => !narrowed || channels.get(address).inScope).map((address) => {
    const c = channels.get(address);
    return {
      address,
      produced_by: pySorted(c.produced_by),
      consumed_by: pySorted(c.consumed_by),
      consumed_by_clients: pySorted(clients.get(address) ?? []),
      // A channel no service produces may come from outside the suite.
      ...c.produced_by.length === 0 && senders.has(address) ? { sent_by_external: senders.get(address) } : {}
    };
  });
  return page(list, args, "channels", "service= or domain=");
}
function brief(op) {
  const text = summaryOf(op.summary) || summaryOf(op.description);
  const line = text.split("\n")[0];
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}
async function listOperations(source, args = {}) {
  const kind = args.kind ?? null;
  if (kind !== null && kind !== "http" && kind !== "event") {
    throw new Error(`Unknown kind ${pyRepr(kind)}. An operation is http (in an OpenAPI contract) or event (in an AsyncAPI one).`);
  }
  const out = [];
  for (const svc of await scoped(source, args)) {
    for (const a of artifacts(svc)) {
      if (a.kind !== "openapi" && a.kind !== "asyncapi") continue;
      if (kind !== null && kind === "http" !== (a.kind === "openapi")) continue;
      let doc;
      try {
        doc = await readYaml(source, svc, a.path) ?? {};
      } catch (err) {
        if (!skippable(source, err)) throw err;
        continue;
      }
      if (a.kind === "openapi") {
        for (const [route, item] of Object.entries(doc.paths ?? {})) {
          for (const method of HTTP_METHODS2) {
            const op = isRecord5(item) ? item[method] : void 0;
            if (!isRecord5(op)) continue;
            out.push({
              service: svc.name,
              kind: "http",
              operation_id: op.operationId ?? null,
              method: method.toUpperCase(),
              route,
              summary: brief(op),
              ...op.deprecated === true ? { deprecated: true } : {}
            });
          }
        }
        continue;
      }
      for (const [id, op] of Object.entries(doc.operations ?? {})) {
        if (!isRecord5(op)) continue;
        const channel = doc.channels?.[String(op.channel?.$ref ?? "").split("/").pop() ?? ""];
        out.push({
          service: svc.name,
          kind: "event",
          operation_id: id,
          action: op.action ?? null,
          address: isRecord5(channel) && typeof channel.address === "string" ? channel.address : null,
          summary: brief(op)
        });
      }
    }
  }
  return page(out, args, "operations", "service=, domain= or kind=");
}

// src/tools.ts
var TOOLS = [
  {
    name: "get_system",
    description: "Describe the system these specs specify: its name, title, event\nnamespace (org), summary and hosted MCP endpoint, and\n(externals) the systems outside it that its services depend on: what\neach sends and offers, which services use it, and the team to ask.\n\nAlso says what is being served (serving): where the specs are read\nfrom and the commit they are at - or, in a repository that builds\nagainst a pinned release, that this is the fetch of that one\nservice's release and not the suite.\n\nA good first call for a plain-language question about the system as a\nwhole; list_services then names its parts.",
    args: [],
    call: (source) => getSystem(source)
  },
  {
    name: "list_services",
    description: "List every service in the specs with its domain, owner, version and\nsummary. The version is the one consumers pin (<service>/v<version>).\nstatus is draft (not released, cannot be pinned), published, or\ndeprecated (deprecation says what its consumers should do).\n\nStart here. Returns no artifact contents \u2014 use get_service next.\n\nNarrow with domain=, team= (the owner) or status=. A call returns at\nmost 100 services (limit, up to 500) under services, with total; when\ntruncated, pass next_offset as offset= for the rest.\nIn a large suite, get_system and list_domains describe the whole in\nless.",
    args: [
      { name: "domain", type: "string", description: "Only the services of this domain, by its name as list_domains gives it." },
      { name: "team", type: "string", description: "Only the services this team owns, by its name as list_teams gives it." },
      { name: "status", type: "string", description: "Only services at this point in their life.", choices: ["draft", "published", "deprecated"] },
      { name: "limit", type: "integer", description: "How many to return: 1 to 500.", fallback: 100 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 }
    ],
    call: (source, a) => listServices(source, a)
  },
  {
    name: "get_service",
    description: "Describe one service: its artifact index, event dependencies, what\nit uses of systems outside the suite (uses_external), where its code\nis when the manifest says (implementation_repo),\nservice level objectives (how available and how quick it must be)\nand, when the suite declares its teams, the owning team and how it\nis reached.\n\nReturns an index only, not file contents. Then fetch narrowly:\nget_message_schema for one payload, get_acceptance_criteria with\nnames_only/scenario/path filters, or get_artifact with section=,\nbefore pulling any whole file.",
    args: [
      { name: "service", type: "string", description: "The service's name, as list_services gives it.", required: true, was: ["name"] }
    ],
    call: (source, a) => getService(source, a.service)
  },
  {
    name: "list_clients",
    description: "List the clients of the system: what uses its contracts and publishes\nnone of its own - a UI, a partner's integration, a report, a job. Each\nhas its type, owner, domain and the services it uses; external marks\none nobody here can change, and version is its release (null when it\nis not released).\n\nUse for 'what is built on this' and 'who outside depends on us'.\npresent is false when the suite declares no clients.",
    args: [],
    call: (source) => listClients(source)
  },
  {
    name: "get_client",
    description: "Describe one client: what it is, the team that answers for it, and\neverything it uses - the HTTP operations it calls, the channels it\nconsumes and the data contracts it reads - with the teams behind those\nservices (talk_to) - and its journeys: the gated feature files that say\nwhat its users do across those services, by scenario. version is the\nclient's own: it is released as <client>/v<version>, which its\nrepository pins.\n\nUse before building or changing a client: it may use only what it\ndeclares. Pass journey (a path from journeys) for that journey's\nGherkin in full.",
    args: [
      { name: "client", type: "string", description: "The client's name, as list_clients gives it.", required: true, was: ["name"] },
      { name: "journey", type: "string", description: "The path of one of its journeys, for that feature file in full." }
    ],
    call: (source, a) => getClient(source, a.client, a.journey ?? null)
  },
  {
    name: "list_domains",
    description: "List the business domains the system is divided into: each domain's\ntitle, the business problem it is (summary), the team that owns it and\nthe services in it.\n\nUse for 'what are the parts of this business' and 'which team owns\nthis area'. present is false when the suite declares no domains; a\nservice's domain is then a bare label.",
    args: [],
    call: (source) => listDomains(source)
  },
  {
    name: "get_domain",
    description: "Describe one business domain: the problem it is, the team that owns it\nand how that team is reached, the services in it (each with its own\nowner, which may be another team), the channels those produce and\nconsume, and the other domains on the far end of them\n(consumed_by_domains read what this domain publishes;\ndepends_on_domains publish what it reads).\n\nWhere the domain declares its business concepts they are listed by\nname; get_concept gives one in full.\n\ndomain is the name a service's domain gives (list_domains lists them).",
    args: [
      { name: "domain", type: "string", description: "The domain's name, as list_domains gives it.", required: true, was: ["name"] }
    ],
    call: (source, a) => getDomain(source, a.domain)
  },
  {
    name: "list_concepts",
    description: "List the business concepts the suite declares: for each, the domain\nthat defines it, what it is in a sentence, the service that is its\nsource of truth (or that it is external), the field that identifies it\nand how many rules it has.\n\nUse for 'what does this business talk about'. Narrow with domain=.\npresent is false when the suite declares none; get_concept gives one\nin full.",
    args: [
      { name: "domain", type: "string", description: "Only the concepts this domain declares." }
    ],
    call: (source, a) => listConcepts(source, a.domain ?? null)
  },
  {
    name: "get_concept",
    description: "Describe one business concept: its definition, the service that owns\nit and that service's team, the field that identifies it, how it\nrelates to other concepts, its terms, its rules, and the contracts\nthat represent it.\n\nThe answer to 'what is a Customer?'. concept is '<domain>/<name>' as\nlist_concepts gives it; a name or title alone works where one domain\ndeclares it, and where two do the error names both. impact(concept=)\nthen lists every contract property that means it.",
    args: [
      { name: "concept", type: "string", description: "The concept as '<domain>/<name>'; or its name or title alone where one domain declares it.", required: true }
    ],
    call: (source, a) => getConcept(source, a.concept)
  },
  {
    name: "list_channels",
    description: "List every channel in the system: its address, the services that\nproduce and consume it, the clients that consume it, and the external\nsystem that sends it where no service does.\n\nUse for 'what events does this system have' and to find a channel\nby what is on it; trace_channel then says who to talk to. Narrow with\nservice= (channels it produces or consumes) or domain=. A call returns\nat most 100 (limit, up to 500); when truncated, pass next_offset as\noffset=.",
    args: [
      { name: "service", type: "string", description: "Only the channels this service produces or consumes." },
      { name: "domain", type: "string", description: "Only the channels a service of this domain is on." },
      { name: "limit", type: "integer", description: "How many to return: 1 to 500.", fallback: 100 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 }
    ],
    call: (source, a) => listChannels(source, a)
  },
  {
    name: "list_operations",
    description: "List the operations of the system, or of one service or domain: each\nHTTP operation (operation_id, method, path) and each event operation\n(operation_id, action send or receive, channel), with a one-line\nsummary.\n\nUse for 'what can this system do' and to find an operation's id;\nget_operation then gives one in full. Narrow with service=, domain=\nor kind= (http, event). A call returns at most 100 (limit, up to\n500); when truncated, pass next_offset as offset=. Across a large\nsuite this reads every contract: narrow it where you can.",
    args: [
      { name: "service", type: "string", description: "Only this service's operations." },
      { name: "domain", type: "string", description: "Only the operations of this domain's services." },
      { name: "kind", type: "string", description: "Only HTTP operations, or only event operations.", choices: ["http", "event"] },
      { name: "limit", type: "integer", description: "How many to return: 1 to 500.", fallback: 100 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 }
    ],
    call: (source, a) => listOperations(source, a)
  },
  {
    name: "list_teams",
    description: "List the teams that own the system's services: each team's title,\nhow it is reached (contacts: slack, email, ...) and the services it\nowns.\n\nUse for 'who owns what' and 'who do I talk to'. present is false when\nthe suite declares no teams; a service's owner is then a bare name.",
    args: [],
    call: (source) => listTeams(source)
  },
  {
    name: "get_team",
    description: "Describe one team: how it is reached, its links, the services it\nowns, the channels those produce and consume, and the other teams on\nthe far end of them (consumed_by_teams read what this team publishes;\ndepends_on_teams publish what it reads).\n\nteam is the name a service's owner gives (list_teams lists them).\nTeams, not people: membership is behind a team's links.",
    args: [
      { name: "team", type: "string", description: "The team's name, as list_teams gives it.", required: true, was: ["name"] }
    ],
    call: (source, a) => getTeam(source, a.team)
  },
  {
    name: "get_artifact",
    description: "Fetch one declared artifact, or one section of it.\n\nPrefer the narrowest call that answers the question: get_message_schema\nfor a single payload, or section= (an RFC 6901 JSON pointer such as\n'/components/schemas/Order' or '/paths/~1orders/post' \u2014 '~1' escapes\n'/') for one part of a YAML spec. Omit section only when you genuinely\nneed the whole document. Responses are capped at max_bytes and say so\nvia the truncated flag \u2014 never silently cut.\n\nGated artifacts (asyncapi, openapi, data-contract, feature, slo) are the\nrecord. If the implementation disagrees with a gated artifact, the\nimplementation is wrong \u2014 do not edit the artifact to make it pass.",
    args: [
      { name: "service", type: "string", description: "The service that declares the artifact.", required: true },
      { name: "path", type: "string", description: "The artifact's path within the service, as get_service lists it.", required: true },
      { name: "section", type: "string", description: "An RFC 6901 JSON pointer to one part of a YAML artifact, such as '/components/schemas/Order'." },
      { name: "max_bytes", type: "integer", description: "The most content to return, in bytes.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1e6 }
    ],
    call: (source, a) => getArtifact(source, a)
  },
  {
    name: "get_message_schema",
    description: "Return one named payload schema \u2014 an AsyncAPI message or, failing\nthat, an OpenAPI component schema.\n\nA service with two live majors can declare the same name in both\nfiles. Without path the newest major answers, and also_in names the\nother files; pass path (as the listing gives it) to choose. The\nanswer always says which file it came from.\n\nCall with no message first to list the names available on a service \u2014\nthe response carries names only, no schema bodies. This is the\ncheapest schema accessor for the caller; prefer it over get_artifact\nwhenever you only need a shape.\n\nWhere the suite declares business concepts, concepts lists the fields\nof the payload that mean one (pointer into payload, the concept as\n<domain>/<name>, and how: its own domain, a copy of the producer's\nmessage, or a reference to another domain's concept).",
    args: [
      { name: "service", type: "string", description: "The service that declares the message or schema.", required: true },
      { name: "message", type: "string", description: "The name of an AsyncAPI message or an OpenAPI component schema. Leave out to list the names. An event may be named by any of its names: its message, its channel's address, its operation's id or its CloudEvents type." },
      { name: "path", type: "string", description: "The contract to read it from, where two live majors declare the name." }
    ],
    call: (source, a) => getMessageSchema(source, a.service, a.message, a.path)
  },
  {
    name: "get_acceptance_criteria",
    description: `Return Gherkin acceptance criteria for a service \u2014 narrowly.

Start with names_only=true to see the scenario index, then fetch one
scenario (scenario="substring of its title"), one file (path=...) or
the scenarios of one operation (operation_id="place_order_v5": exactly
those tagged @operation:<it>; get_operation lists the ids).
Only omit all filters when you are about to implement the whole service.

A scenario= match comes back in matched[] as {name, gherkin}. A
scenario inside a Rule also has rule_index: rules[rule_index] is that
Rule's block (Rule line, description, Background). A scenario stands
alone only as header + rules[rule_index] + gherkin; the header holds
the Feature and its Background, never a Rule.

Nothing is sent past max_bytes. With truncated=true, what did not
fit is flagged instead: header_omitted, gherkin_omitted (name only),
names_omitted (scenario_count only), unlisted_matches (a count of
matches not even named). Narrow the call or raise max_bytes.

These are binding acceptance criteria. Implement toward them. If a
scenario looks wrong, say so and stop rather than adjusting it.`,
    args: [
      { name: "service", type: "string", description: "The service whose feature files to read.", required: true },
      { name: "path", type: "string", description: "Only this feature file, by its path as get_service lists it." },
      { name: "scenario", type: "string", description: "Only scenarios whose title contains this, ignoring case." },
      { name: "operation_id", type: "string", description: "Only the scenarios tagged @operation:<this id>.", was: ["operation"] },
      { name: "names_only", type: "boolean", description: "Scenario titles only, with no Gherkin.", fallback: false },
      { name: "max_bytes", type: "integer", description: "The most to return, in bytes.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1e6 }
    ],
    call: (source, a) => getAcceptanceCriteria(source, { ...a, operation: a.operation_id })
  },
  {
    name: "trace_channel",
    description: "Find which services produce and consume a channel address, and\n(talk_to) the team that owns each and how it is reached. A channel\nthat comes from outside the suite names the external system that\nsends it (sent_by_external). identifiers is what the event is called\nwhere it is declared: its message, operation and CloudEvents type.\n\nAn address no service, client or external system names is an error\nthat lists the nearest that are.\n\nUse before changing a message shape: the consumers listed are what\nyou will break.",
    args: [
      {
        name: "address",
        type: "string",
        description: "The channel's address, such as 'orders.placed.v2'. A message's name, an operation's id or a CloudEvents type finds the channel it is on.",
        required: true
      }
    ],
    call: (source, a) => traceChannel(source, a.address)
  },
  {
    name: "search_specs",
    description: "Search the specs: artifact contents, service manifests and clients'\njourneys, line by line, and the clients, teams, domains and external\nsystems the query names.\n\nRanked: every word of the query counts, camelCase and snake_case are\nsplit, so 'order placed' finds order_placed_v2 and orders.placed.v2, and\nexact matches lead. A word matches where a word of the line starts\nwith it; the words a question is asked with (what, is, the, ...) are\nleft out and named in ignored_words. Returns matching lines only (each\ncapped at 200 chars) with a score and, in a YAML artifact, the JSON\npointer of the line \u2014 pass it to get_artifact(section=...). A hit in\na file that is not a declared artifact says which tool reads it (see):\na manifest is get_service's, a journey get_client's. Narrow with kind=\n(asyncapi, openapi, data-contract, feature, slo, doc, manifest) and\nservice=. When truncated is true, next_offset is where the rest\nstarts: pass it as offset=, or raise limit (1 to 100).\n\nA client, team, domain or external system the query names comes back\nunder entities, each with the tool that describes it (see); kind=\nclient, team, domain or external returns those only.\n\nWhere a domain declares its business concepts, a query that names one\n(its name, title, identifier or one of its terms) also returns it under\nconcepts, ahead of the hits: what it is, the service that owns it (or\nthat it is external) and that service's team, the field that identifies\nit, its terms and its rules. That is the answer to 'what is a\nCustomer?'; a word two domains define returns both, each with its\ndomain. kind='concept' returns concepts only.",
    args: [
      { name: "query", type: "string", description: "What to look for: a name, a field, a channel or a phrase.", required: true },
      { name: "kind", type: "string", description: "Only files, or only things, of this kind.", choices: [...SEARCH_KINDS] },
      { name: "service", type: "string", description: "Only this service's files." },
      { name: "limit", type: "integer", description: "How many hits to return: 1 to 100.", fallback: 20 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 }
    ],
    call: (source, a, budget) => searchSpecs(source, a, budget)
  },
  {
    name: "get_operation",
    description: "Return one operation with its $refs resolved. An HTTP operation\n(kind http, from the OpenAPI contract): parameters (path-level\nincluded), request body and every response, inline. An event\noperation (kind event, from the AsyncAPI contract): whether the\nservice sends or receives, the channel, each message it carries with\nits payload, and who is on the other end of the channel.\n\nAddress it by operation_id, or an HTTP one by method + route ('POST',\n'/orders'). Call with neither to list the service's operations of\nboth kinds. Cheaper and more complete than get_artifact on the paths\nsection.\n\nWhere the suite declares business concepts, concepts lists the\nparameters and fields that mean one (pointer into operation).",
    args: [
      { name: "service", type: "string", description: "The service that declares the operation.", required: true },
      { name: "operation_id", type: "string", description: "The operation's id: an OpenAPI operationId or an AsyncAPI operation. Leave out, with method and route, to list them. An event operation may be named by its message, its channel's address or its CloudEvents type." },
      { name: "method", type: "string", description: "With route: the HTTP method, such as 'POST'." },
      { name: "route", type: "string", description: "With method: the HTTP path as the contract writes it, such as '/v5/orders/{order_id}'.", was: ["path"] },
      { name: "max_bytes", type: "integer", description: "The most to return, in bytes. Past it, $refs are left as pointers.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1e6 }
    ],
    call: (source, a) => getOperation(source, { ...a, path: a.route })
  },
  {
    name: "get_data_contract",
    description: "Read an ODCS data contract as tables and columns rather than YAML.\n\nNo path: an index of the service's contracts and their tables. With\npath: that contract's purpose, reader context (instructions, verified\nquestion/answer pairs, constraints) and tables. With table: one table's\ncolumns (types, required, enum values, synonyms, quality rules) and\nrelationships. The context is gated contract text \u2014 follow it when\nanswering questions about the data. Where the suite declares business\nconcepts, a column that means one carries concept: <domain>/<name>.",
    args: [
      { name: "service", type: "string", description: "The service that declares the data contract.", required: true },
      { name: "path", type: "string", description: "One contract, by its path as the index gives it." },
      { name: "table", type: "string", description: "One table of it, by name." }
    ],
    call: (source, a) => getDataContract(source, a)
  },
  {
    name: "impact",
    description: "Who and what a change would reach. Pass exactly one of:\n- message= an AsyncAPI message: its channels, their producers and\n  consumers (talk_to: the team behind each consumer and how it is\n  reached), the operations that carry it and the scenarios tagged\n  with them (scenarios), every scenario in any service naming it or\n  its channel (features), and the data contracts that record the\n  stream. Asked of a service that only receives the message, the\n  answer says whose it is (copy_of) and to ask there;\n- operation_id= an operationId or AsyncAPI operation: where it is\n  declared, exactly the scenarios tagged @operation:<it> (scenarios),\n  for an HTTP operation its callers and the client journeys that take\n  it (journeys), for an event operation who produces the channel and\n  who listens, and in each case who to talk to;\n- column= '<table>.<column>' in one of the service's data contracts:\n  every ODCS relationship pointing at it, the clients that declare\n  they read the contract (read_by_clients), and the scenarios that\n  name it (features): the service's own naming the column, and any\n  other naming it with its table;\n- concept= '<domain>/<name>', a business concept a domain declares:\n  what represents it, every contract property that means it\n  (carried_by: in its own domain, in consumers' copies of its\n  messages, and in domains that refer to it), its rules with the\n  scenarios holding each, and the teams to talk to;\n- rule= '<domain>.<concept>.<rule>', one of a concept's rules: the\n  scenarios tagged @rule:<it>, the operations they are about, and who\n  consumes or calls those.\n\nservice= is required with message, operation_id and column, and not\nused with concept and rule (list_concepts names the concepts).\n\nEverywhere, scenarios are the ones tagged with an operation and\nfeatures are scenarios whose text names the thing. The answer is\nkept to max_bytes: lists cut short are named in truncated, each with\nhow many of how many it kept.\n\nUse before changing a contract: what is listed is what you break.",
    args: [
      { name: "service", type: "string", description: "The service that declares the thing. Needed with message, operation_id and column." },
      { name: "message", type: "string", description: "An AsyncAPI message of that service. An event may be named by any of its names: its message, its channel's address, its operation's id or its CloudEvents type." },
      { name: "column", type: "string", description: "A column of one of its data contracts, as '<table>.<column>'." },
      { name: "operation_id", type: "string", description: "An HTTP or event operation of that service.", was: ["operation"] },
      { name: "concept", type: "string", description: "A business concept, as '<domain>/<name>'." },
      { name: "rule", type: "string", description: "One of a concept's rules, as '<domain>.<concept>.<rule>'." },
      { name: "max_bytes", type: "integer", description: "The most to return, in bytes. Lists cut to fit are named in truncated.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1e6 }
    ],
    call: (source, a) => impact(source, { ...a, operation: a.operation_id })
  },
  {
    name: "validate_payload",
    description: "Validate a JSON payload against the contract, with $refs resolved.\nName what it should meet one of two ways:\n- message= a named schema: an AsyncAPI message's payload or, failing\n  that, an OpenAPI component schema;\n- operation_id= an operation: the request body of an HTTP operation,\n  or with response=<status> ('201', 'default') that response's body,\n  or the message an event operation carries. checked says which.\n\nReturns valid plus leaf errors (instance path and message), at most\n50 of them: error_count and errors_truncated say when there were\nmore. Use it to check an example, a fixture, a request or a captured\nevent against the contract of record; a failure is a finding about\nthe payload, not the schema.\n\nWhere two live majors declare the name, the newest answers unless\npath names the contract; the result says which file it validated\nagainst and, in also_in, which others declare the name.",
    args: [
      { name: "service", type: "string", description: "The service whose contract the payload should meet.", required: true },
      { name: "message", type: "string", description: "A named AsyncAPI message or OpenAPI component schema. Give this or operation_id. An event may be named by any of its names: its message, its channel's address, its operation's id or its CloudEvents type." },
      { name: "operation_id", type: "string", description: "An operation: its request body, the response named by response, or the message an event operation carries." },
      { name: "response", type: "string", description: "With operation_id: the status of the response to check against, such as '201' or 'default'.", number: true },
      { name: "payload", type: "json", description: "The JSON value to validate, as a value or as a JSON string.", required: true },
      { name: "path", type: "string", description: "The contract to validate against, where two live majors declare the name." }
    ],
    call: (source, a) => validatePayload(source, a)
  }
];
var TOOL_NAMES = TOOLS.map((t) => t.name);
var byName = new Map(TOOLS.map((t) => [t.name, t]));
function usage(spec) {
  return spec.args.length ? pyList(spec.args.map((a) => a.name)) : "none";
}
function typed(spec, arg, value) {
  const wrong = (wanted) => new Error(`${spec.name}: ${arg.name} must be ${wanted}, and ${JSON.stringify(value)} is not.`);
  if (arg.type === "json") {
    const size = typeof value === "string" ? value.length : JSON.stringify(value)?.length ?? 0;
    if (size > LIMITS.payloadBytes) {
      throw new Error(
        `${spec.name}: ${arg.name} is ${size} bytes of JSON, and the most it may be is ${LIMITS.payloadBytes}.`
      );
    }
    return value;
  }
  if (arg.type === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === "false") return value === "true";
    throw wrong("true or false");
  }
  if (arg.type === "integer") {
    const n = typeof value === "string" && /^-?\d+$/.test(value.trim()) ? Number(value) : value;
    if (typeof n !== "number" || !Number.isInteger(n)) throw wrong("a whole number");
    if (arg.min !== void 0 && n < arg.min) throw wrong(`${arg.min} or more`);
    if (arg.max !== void 0 && n > arg.max) throw wrong(`${arg.max} or less`);
    return n;
  }
  if (typeof value === "number" && arg.number) return String(value);
  if (typeof value !== "string") throw wrong("a string");
  if (value.length > LIMITS.argumentChars) {
    throw new Error(
      `${spec.name}: ${arg.name} is ${value.length} characters, and the most it may be is ${LIMITS.argumentChars}.`
    );
  }
  if (arg.choices && !arg.choices.includes(value)) throw wrong(`one of ${pyList([...arg.choices])}`);
  return value;
}
function normalise(spec, raw) {
  const out = {};
  const named = /* @__PURE__ */ new Map();
  for (const arg of spec.args) for (const name of arg.was ?? []) named.set(name, arg);
  for (const arg of spec.args) named.set(arg.name, arg);
  const passed = Object.entries(raw ?? {}).filter(([, v]) => v !== void 0 && v !== "" && v !== null);
  for (const own of [false, true]) {
    for (const [key, value] of passed) {
      const arg = named.get(key);
      if (!arg) throw new Error(`${spec.name} takes no argument ${pyRepr(key)}. Its arguments: ${usage(spec)}`);
      if (key === arg.name === own) out[arg.name] = typed(spec, arg, value);
    }
  }
  for (const arg of spec.args) {
    if (arg.name in out) continue;
    if (arg.type === "json" && raw && raw[arg.name] === null) out[arg.name] = null;
    else if (arg.fallback !== void 0) out[arg.name] = arg.fallback;
    else if (arg.required) {
      throw new Error(`${spec.name} needs ${arg.name}: ${arg.description} Its arguments: ${usage(spec)}`);
    }
  }
  return out;
}
async function callTool(source, name, raw) {
  const spec = byName.get(name);
  if (!spec) throw new Error(`No tool ${pyRepr(name)}. Tools: ${pyList(TOOL_NAMES)}`);
  const answer = await spec.call(source, normalise(spec, raw), new Budget(name));
  return name.startsWith("list_") ? counted(answer, name.slice("list_".length)) : answer;
}
function counted(answer, key) {
  if (answer === null || typeof answer !== "object" || "total" in answer) return answer;
  const items = answer[key];
  if (!Array.isArray(items)) return answer;
  return { ...answer, total: items.length, returned: items.length, truncated: false };
}

// src/source/bundle.ts
function splitBundle(bundle, size = 20) {
  const parts = [];
  const services = bundle.services.map((svc, i) => {
    const part = Math.floor(i / size);
    (parts[part] ??= {})[svc.dir] = svc.files ?? {};
    return { dir: svc.dir, manifestYaml: svc.manifestYaml, part };
  });
  return { index: { ...bundle, services }, parts };
}
var BundledSpecSource = class {
  constructor(bundle, loadPart) {
    this.loadPart = loadPart;
    for (const svc of bundle.services) {
      const manifest = parse(svc.manifestYaml) ?? {};
      const name = manifest.name || svc.dir;
      this.services.set(name, { name, dir: svc.dir, manifest });
      if (svc.files === void 0 && svc.part !== void 0 && loadPart) {
        this.partOf.set(name, { part: svc.part, dir: svc.dir, manifestYaml: svc.manifestYaml });
      } else {
        this.files.set(name, { ...svc.files, "service.yaml": svc.manifestYaml });
      }
    }
    this.system = bundle.systemYaml ? parse(bundle.systemYaml) ?? null : null;
    this.teams = bundle.teamsYaml ? parse(bundle.teamsYaml) ?? null : null;
    this.clients = (bundle.clients ?? []).flatMap((c) => {
      const doc = parse(c.manifestYaml);
      return doc && typeof doc === "object" ? [{ name: c.dir, ...doc, journey_files: c.files ?? {} }] : [];
    });
    this.builtFrom = bundle.builtFrom;
    this.externals = (bundle.externals ?? []).flatMap((e) => {
      try {
        const doc = parse(e.manifestYaml);
        return doc && typeof doc === "object" ? [{ name: e.dir, ...doc }] : [];
      } catch {
        return [];
      }
    });
    for (const domain of Object.keys(bundle.conceptsYaml ?? {}).sort()) {
      try {
        const doc = parse(bundle.conceptsYaml[domain]);
        if (doc && typeof doc === "object") this.concepts.set(domain, doc);
      } catch {
      }
    }
    this.domains = bundle.domainsYaml ? parse(bundle.domainsYaml) ?? null : null;
  }
  loadPart;
  services = /* @__PURE__ */ new Map();
  files = /* @__PURE__ */ new Map();
  /** Where each service's files are, for those not in the bundle itself. */
  partOf = /* @__PURE__ */ new Map();
  loading = /* @__PURE__ */ new Map();
  system;
  teams;
  domains;
  clients;
  externals;
  builtFrom;
  concepts = /* @__PURE__ */ new Map();
  unreadable = new UnreadableLog();
  async loadDomains() {
    return this.domains;
  }
  async loadConcepts() {
    return this.concepts;
  }
  async loadClients() {
    return this.clients;
  }
  async loadExternals() {
    return this.externals;
  }
  /** A bundle is built from a suite, never from a fetch. */
  async pinned() {
    return null;
  }
  async serving() {
    const from = this.builtFrom;
    if (!from || !from.commit && !from.repository) {
      return {
        view: "suite",
        note: "A bundle of the specs, built when this server was deployed. It does not record which commit it was built from."
      };
    }
    return {
      view: "suite",
      ...from.repository ? { repository: from.repository } : {},
      ...from.commit ? { commit: from.commit } : {},
      ...from.ref ? { ref: from.ref } : {},
      ...from.at ? { built_at: from.at } : {},
      note: "A bundle of the specs at that commit, built when this server was deployed: a later change shows after the next deploy."
    };
  }
  async loadSystem() {
    return this.system;
  }
  async loadTeams() {
    return this.teams;
  }
  async loadServices() {
    return new Map(this.services);
  }
  /** A service's files: in the bundle, or in a part read once. A part
   * that cannot be read is asked for again by the next call. */
  async filesOf(name) {
    const held = this.files.get(name);
    const where = this.partOf.get(name);
    if (held || !where) return held;
    let pending = this.loading.get(where.part);
    if (!pending) {
      pending = this.loadPart(where.part);
      this.loading.set(where.part, pending);
      pending.catch(() => this.loading.delete(where.part));
    }
    const part = await pending;
    const files = { ...part[where.dir] ?? {}, "service.yaml": where.manifestYaml };
    this.files.set(name, files);
    return files;
  }
  async readFile(service2, relPath) {
    const text = (await this.filesOf(service2.name))?.[relPath];
    if (text === void 0) {
      throw new ArtifactMissingError(`Declared but missing: ${relPath}`);
    }
    return text;
  }
};

// src/browser.ts
function createTools(bundle, loadPart) {
  const source = new BundledSpecSource(bundle, loadPart);
  return {
    names: TOOL_NAMES,
    async call(name, args = {}) {
      try {
        return { ok: true, result: await callTool(source, name, args) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  };
}
export {
  TOOLS,
  TOOL_NAMES,
  createTools,
  splitBundle
};
