---
title: catalog:check
description: The built catalog holds up in a browser - every link, on a phone, in both themes, for a reader using assistive technology, with no request to another host.
---

**Where it runs:** the spec repo, in `task check` and `task ci`
(`task catalog:check`), after `task catalog:build`. The command behind
it, `sysspec site check`, holds any built static site.

## What it checks

Of every page of the built site:

- every internal link resolves, to a page and, where it has one, to the
  element its anchor names.

Then, in a headless browser, at 390, 768 and 1440 pixels wide and in the
light and the dark theme:

- the page does not scroll sideways
- nothing is logged to the console as an error
- no request is made to another host: a catalog works offline and tells
  nobody who read it
- the page weighs no more as served than the budget (1500 KB;
  `--budget-kb`)
- [axe](https://github.com/dequelabs/axe-core) finds no serious or
  critical WCAG 2 A or AA violation.

With `--sample`, which the scaffold's task passes, every link of every
page is still checked, and a kind of page that has more than eight pages
is loaded in the browser by its largest: a catalog of hundreds of
services is a handful of templates. `ALL=1 task catalog:check` loads
them all.

## What red looks like

```text
  /services/orders/: link to /servicez/fulfilment/ - no such page  [broken-link]

What this gate checks and how to fix it: https://sysspec.dev/gates/site-check/

sysspec site check: REFUSED - 1 finding
```

A finding is about a page of the built site, by its path, and not about
a file of the repository, so it is said without a file and is not marked
on a line of a pull request. The rule says what kind it is:

| Rule | What it means |
| --- | --- |
| `broken-link`, `broken-anchor` | a link goes to a page, or to an element of a page, that is not there |
| `sideways-scroll` | the page is wider than the screen, by how many pixels and at which width |
| `console-error` | the page logged an error |
| `outside-request` | the page asked another host for something |
| `page-weight` | the page weighs more than the budget |
| `accessibility-<axe rule>` | an axe violation, with how many elements and the first of them |

## How to fix it

Most findings in a catalog come from the suite, not from the catalog's
code:

- **`broken-link`**: a link in a description, a `docs/` page or a
  concept goes nowhere. Fix the link where it is written.
- **`page-weight`**: one contract is very large. That is worth knowing
  about the contract; where it is as it should be, raise the budget on
  purpose (`--budget-kb` in the task).
- **`sideways-scroll`**, **`accessibility-…`**: usually something a
  description brought with it (a wide table, an image without a text
  alternative). Where it is the catalog's own page,
  [report it](https://github.com/hungovercoders/sysspec/issues).
- **`outside-request`**: an image or a script from another host, in a
  description or a `docs/` page. Bring it into the repository.

`sysspec site check --links-only` checks the links alone, without a
browser.
