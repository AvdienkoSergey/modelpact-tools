# modelpact-tools

Tools a model can call, written against the modelpact contract and held to it
by tests

## Install

```sh
npm install modelpact-tools modelpact
```

`modelpact` is a peer dependency: this package is built against its contract
and does not carry a copy of it.

## Use

```ts
import { INSPECT, selectTools } from "modelpact-tools";
import { makeReadKit } from "modelpact-tools/dom";

const kit = makeReadKit({ maxChars: 2_000 });
const access = await provider.access({
  tools: selectTools([kit], { only: INSPECT }),
});
```

## Kits, presets and the window

Tools cost window. modelpact measures about 50 tokens for one tool plus 100 to
200 for the preamble, against Gemini Nano's 9 216 — eight tools are five per
cent of that, thirty-two are a fifth. So the question a catalogue has to answer
is not "where does this tool live" but "which tools go in this turn".

Nothing is charged until it is in the array handed to `access`. `selectTools`
is that array, and it is the only thing that bounds the cost — an `exports`
subpath does not.

**A kit is a risk.** `makeReadKit` cannot change the page; the write kit will
only be built with a guard. **A preset is a task.** The two cross on purpose:
`formFields` reads and `fillField` writes, and both are what anyone means by
"forms", so neither can be expressed as the other.

```ts
selectTools([kit], { only: INSPECT }); // a preset
selectTools([kit], { effect: "read" }); // one side of the risk line
selectTools([kit], { only: ["pageOutline", "findElements"], maxTools: 2 });
```

A name `only` cannot find throws. That is the one place here that throws rather
than answering in prose: prose is for `execute`, where the input comes from a
model that can read the answer and correct itself, and this input comes from a
developer at wiring time, where silence means a tool quietly missing from the
window.

`estimateRequestTokens(kit.tools)` says what a selection costs before you send
it.

| Entry                     | What is in it                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `modelpact-tools`         | kits, presets, `selectTools`, the budget, shared helpers — names no global, runs in node |
| `modelpact-tools/dom`     | the tools that read a page, and `makeReadKit`                                            |
| `modelpact-tools/files`   | list, read, search and write files inside one folder — node only                         |
| `modelpact-tools/testing` | `describeToolContract`, `describeKitContract`                                            |

## The tools

| Tool           | What it answers                                                                 |
| -------------- | ------------------------------------------------------------------------------- |
| `pageText`     | the visible text of the page or one element — modelpact's own, carried here     |
| `pageOutline`  | title, address and the heading tree, with a selector for each heading           |
| `findElements` | the elements matching a selector: tag, text, attributes and a selector for each |
| `readTable`    | a table as rows of cells, because page text runs one together                   |
| `waitFor`      | when an element or text shows or goes, or that it did not before the timeout    |

`pageOutline` then `findElements` is the loop the kit is built for: orient for a
few hundred tokens, then address one thing by name. `waitFor` is not in
`INSPECT`, which is the page as it stands; add it by name when the page moves
under the model — `selectTools([kit], { only: [...INSPECT, "waitFor"] })`.

## Files

`modelpact-tools/files` is a group of its own because it imports `node:fs`: an
app on a page never loads it, and nothing in the main entry or `dom` reaches
into it (`src/entries.test.ts` checks the imports).

```ts
import { makeFilesKits } from "modelpact-tools/files";

const files = makeFilesKits({
  root: "./projects/blink",
  confirm: ({ path, mode, chars }) => ask(`${mode} ${path} (${chars} chars)?`),
});
const tools = selectTools([files.read, files.write]);
```

| Tool          | What it does                                                           |
| ------------- | ---------------------------------------------------------------------- |
| `listFiles`   | every file under the root or one folder in it                          |
| `readFile`    | a text file; a long one is cut and says which `fromLine` reads on      |
| `searchFiles` | lines containing some text, as `file:line: text`                       |
| `writeFile`   | writes or appends, making folders; asks `confirm` first when given one |

Every path is confined to `root`: `..`, absolute paths and a symbolic link out
of the folder are all refused with a sentence. Dot folders and `node_modules`
are never listed or searched (`skip` changes the second); binary files and files
over `maxFileBytes` are not read. The read kit cannot change a byte, so an app
that only lets a model look takes `files.read` alone.

## Handles

A listing answers with a stable selector where there is one — a test id, an
authored id, a `name` — and with a handle where there is not:

```
3 matches for "button":
1. button "Continue to payment" [#pay] type=submit
2. button "Cancel order" [button[name="cancel"]]
3. button "Save for later" [@1]
```

Every tool that takes a `selector` takes `@1` in its place. A handle is never
valid CSS, so the two cannot be confused.

It survives a re-render. The handle keeps the node weakly for the cheap case,
and a fingerprint — tag, identifying attributes, text, and the nearest ancestor
with a stable selector — for when the framework has replaced the node. The
fingerprint must match exactly one element. Two lookalikes, or a row that was
deleted rather than redrawn, come back as a sentence telling the model to find
the element again: pointing at the _wrong_ element is the failure handles exist
to avoid, so position is never used to break a tie.

Handles live in one registry per `makeReadKit` or `makeDomKits` call, bounded to
the most recent 256. Kits built separately do not share one.

## Waiting

`waitFor` takes a selector or handle, a text, or both, and waits for it to be
`visible` (the default) or `hidden` — which includes gone. It answers as soon as
that is true, or when `timeoutMs` runs out, with what it saw:

```
"#done" is visible after 412 ms: p "Order placed" [#done]
waited 5000 ms and "#done" is still not visible (1 on the page, none visible)
```

`maxWaitMs` in the kit's config is the ceiling the model cannot raise (10 s by
default). The turn's abort signal ends the wait at once.

Every mistake in the arguments comes back as a sentence — a selector that
matches nothing, one that is not a selector, a number where a string was
wanted. A throw from `execute` fails the whole turn; a sentence is something
the model can act on next call.

Coming, in this order: `elementInfo`; the write kit (`formFields`, `fillField`, `submitForm`) behind a
required guard; the recorders and `consoleLog`, `networkLog`, `lastErrors`;
then `readArticle`, `structuredData`, `clickElement`, `setText`.

## The contract

Every tool here passes the same suite, and so can yours:

```ts
import {
  describeKitContract,
  describeToolContract,
} from "modelpact-tools/testing";

describeKitContract("the read kit", () => makeReadKit({ root: document }));
describeToolContract("myTool", () => readEntry(makeMyTool()));
```

It asserts that the argument shape survives `jsonSchema` and closes itself to
extra properties, that every argument is described, that the name is a short
camelCase identifier, that a tool changing something says so in both its name
(`fill`, `click`, `submit`, `set`, `write`) and its description (`Changes the
page:`, `Changes files:`), that it costs at most 100 estimated tokens, that no
argument — a wrong type, a null, `__proto__`, ten thousand characters — makes
it throw rather than answer, and that it stops soon after its abort signal
fires. Every fuzzed call is aborted after 200 ms, so a tool that waits keeps the
suite fast by honouring its signal, and fails it by ignoring one.

Run it under `environment: "node"` and it also says the tool does not reach for
a `document` that is not there. That is not a separate assertion: reaching for
one throws, and throwing is what the suite forbids.

The suite is run against a tool built by `makeMockTool`, modelpact's own
fixture, which knows nothing about this package. That is what makes it a test
of the contract rather than of the tools next to it.

## See it before you install it

[`demo/`](demo/) is a checkout page with the tools reading it beside it. Tick a
tool and watch the token cost move; call one by hand with no model at all; or
ask a model and watch the call it made.

```sh
npm install && npm run build
npm run dev --workspace demo
```

The picker's default is `stub` — `makeOllamaProvider` over a `fetch` that
answers canned NDJSON — so a real tool round runs with no daemon, no weights
and no network. That is also what makes the Playwright suite deterministic:
seventeen specs covering the whole loop, and the exact prose a model reads back
from every mistake in the arguments.

```sh
npx playwright install chromium
npm run e2e --workspace demo
```

## Scripts

| Script                 | What it does                     |
| ---------------------- | -------------------------------- |
| `npm run typecheck`    | `tsc --noEmit` over `src`        |
| `npm run lint`         | ESLint, type-aware               |
| `npm run format:check` | Prettier, check only             |
| `npm test`             | Vitest, once                     |
| `npm run test:watch`   | Vitest, watching                 |
| `npm run build`        | `dist/` — JS, declarations, maps |

DOM tests opt into jsdom per file with `@vitest-environment jsdom`; the default
stays node, and `src/types.test-d.ts` is checked by `typecheck` rather than run.

## Releases

Versions come from [conventional commits](https://www.conventionalcommits.org)
by way of release-please, and are published to npm from CI by trusted
publishing. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
