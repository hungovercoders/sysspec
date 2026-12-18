# greeter-service

A reference implementation of the service `sysspec init` scaffolds: two
HTTP operations and one published event, in about a hundred lines of
Node. It exists to show what `sysspec verify` accepts, and
[lesson 6 of the course](https://sysspec.dev/course/make-it-pass/) builds
on it.

| File | What it is |
| --- | --- |
| `server.mjs` | The service. HTTP and its events (a WebSocket per send operation) on one port. |
| `steps/greeter.steps.mjs` | One step definition per sentence of the pinned feature file. |
| `cucumber.mjs` | Reads the features from the pinned fetch; the sentences are never copied here. |

There is no `contracts.lock`: pin the suite you are implementing.

```sh
sysspec pin greeter --repo <owner/repo or path>   # writes contracts.lock
sysspec fetch                                     # .contracts/, read-only
npm install
ORG=<the --org the suite was scaffolded with> npm start &
sysspec verify --base-url http://localhost:3000 \
  --events-url ws://localhost:3000/events -- npx cucumber-js
```

`task check:example` in the sysspec repository does exactly this against
a fresh scaffold, so the example cannot drift from what the scaffold
writes.
