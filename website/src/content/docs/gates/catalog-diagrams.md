---
title: catalog:diagrams
description: Every mermaid diagram the catalog draws, and every one in the suite's own pages, parses.
---

**Where it runs:** the spec repo, in `task check` and `task ci`
(`task catalog:diagrams`).

## What it checks

A [mermaid](https://mermaid.js.org/) diagram that does not parse shows a
reader an error where the picture should be, and only when they open the
page. This parses every one first, with mermaid's own parser:

- the diagrams the catalog draws from the suite: each channel's
  sequence, and each data contract's entity diagram
- every ` ```mermaid ` block in the suite's markdown: the pages under
  `docs/`, and each service's `docs/`.

The system map and the maps of a service's neighbours are drawn by the
catalog's own code and are not mermaid;
[`catalog:check`](/gates/site-check/) loads the pages they are on.

## What red looks like

```text
mermaid ok: docs/flow.md:3
  docs/flow.md:10: mermaid diagram does not parse  [mermaid-does-not-parse]
      Error: Parse error on line 2:
      ...lowchart LR  a --> --> b
      ----------------------^
      Expecting 'AMP', 'COLON', 'PIPE', 'TESTSTR', 'DOWN', 'DEFAULT', 'NUM', 'COMMA', 'NODE_STRING', 'BRKT', 'MINUS', 'MULT', 'UNICODE_TEXT', got 'LINK'

1 of 2 diagram(s) failed to parse.

What this gate checks and how to fix it: https://sysspec.dev/gates/catalog-diagrams/

sysspec catalog diagrams: REFUSED - 1 finding
```

The file and line are where the block starts; the line mermaid names is
a line of the diagram, counted from there.

## How to fix it

- **A diagram in a page of yours**: fix it where it is written. The
  [mermaid live editor](https://mermaid.live/) shows the same error as
  you type.
- **A diagram the catalog drew** (the finding names the catalog's data
  and what the diagram is of, not a page): a name in the suite has a
  character the diagram was not written to carry. That is sysspec's to
  fix: [report it](https://github.com/hungovercoders/sysspec/issues),
  with the name.
