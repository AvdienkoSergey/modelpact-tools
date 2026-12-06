/**
 * @vitest-environment jsdom
 */
import { expect, test } from "vitest";

import type { Kit, ToolEntry } from "../kit.js";
import { makeReadKit } from "./index.js";
import { makeWaitForTool } from "./wait-for.js";

const page = (html: string): Document => {
  document.body.innerHTML = html;
  return document;
};

const run = async (
  entry: ToolEntry,
  input: Record<string, unknown>,
  signal: AbortSignal = new AbortController().signal,
): Promise<string> => entry.tool.execute(input, signal);

const soon = (ms: number, then: () => void): void => {
  setTimeout(then, ms);
};

const tool = (kit: Kit, name: string) => {
  const found = kit.tools.find((one) => one.name === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found;
};

test("something already there is answered at once, with its line", async () => {
  const root = page('<button id="pay">Pay</button>');

  expect(await run(makeWaitForTool({ root }), { selector: "#pay" })).toBe(
    '"#pay" was already visible: button "Pay" [#pay]',
  );
});

test("an element that is added later is waited for", async () => {
  const root = page("<main></main>");
  soon(30, () => {
    root
      .querySelector("main")
      ?.insertAdjacentHTML("beforeend", '<p id="done">Order placed</p>');
  });

  expect(await run(makeWaitForTool({ root }), { selector: "#done" })).toMatch(
    /^"#done" is visible after \d+ ms: p "Order placed" \[#done\]$/,
  );
});

test("an element that is there but hidden is waited for until it shows", async () => {
  const root = page('<div id="toast" style="display: none">Saved</div>');
  soon(30, () => {
    root
      .querySelector<HTMLElement>("#toast")
      ?.style.setProperty("display", "block");
  });

  expect(await run(makeWaitForTool({ root }), { selector: "#toast" })).toMatch(
    /^"#toast" is visible after \d+ ms/,
  );
});

test("hidden is answered as hidden or as gone, whichever it was", async () => {
  const root = page('<div id="a">Loading</div><div id="b">Loading</div>');
  soon(20, () => root.querySelector("#a")?.setAttribute("hidden", ""));
  soon(20, () => root.querySelector("#b")?.remove());
  const entry = makeWaitForTool({ root });

  const [a, b] = await Promise.all([
    run(entry, { selector: "#a", state: "hidden" }),
    run(entry, { selector: "#b", state: "hidden" }),
  ]);
  expect(a).toMatch(/^"#a" is hidden after \d+ ms$/);
  expect(b).toMatch(/^"#b" is gone after \d+ ms$/);
});

test("text alone is looked for on the whole page", async () => {
  const root = page("<p>Working…</p>");
  soon(30, () => {
    const p = root.querySelector("p");
    if (p !== null) p.textContent = "Order   PLACED, thank you";
  });

  expect(
    await run(makeWaitForTool({ root }), { text: "order placed" }),
  ).toMatch(/^text "order placed" is visible after \d+ ms/);
});

test("a selector and a text together wait for a match that says it", async () => {
  const root = page('<p class="status">Pending</p>');
  soon(30, () => {
    const p = root.querySelector("p");
    if (p !== null) p.textContent = "Paid";
  });

  expect(
    await run(makeWaitForTool({ root }), { selector: ".status", text: "Paid" }),
  ).toMatch(/^"\.status" with text "Paid" is visible after \d+ ms: p "Paid"/);
});

test("running out of time is a sentence saying what it saw", async () => {
  const root = page('<p id="x" hidden>Later</p>');

  expect(
    await run(makeWaitForTool({ root }), { selector: "#x", timeoutMs: 40 }),
  ).toBe(
    'waited 40 ms and "#x" is still not visible (1 on the page, none visible)',
  );
  expect(
    await run(makeWaitForTool({ root }), {
      selector: "p",
      state: "hidden",
      timeoutMs: 0,
    }),
  ).toBe('"p" was already hidden');
});

test("maxWaitMs is the ceiling the model cannot raise", async () => {
  const root = page("<p></p>");

  expect(
    await run(makeWaitForTool({ root, maxWaitMs: 30 }), {
      selector: "#never",
      timeoutMs: 600_000,
    }),
  ).toMatch(/^waited 30 ms and/);
});

test("the turn's abort ends the wait at once", async () => {
  const root = page("<p></p>");
  const controller = new AbortController();
  soon(20, () => controller.abort());
  const started = Date.now();

  expect(
    await run(
      makeWaitForTool({ root }),
      { selector: "#never" },
      controller.signal,
    ),
  ).toBe("stopped waiting: the turn was cancelled");
  expect(Date.now() - started).toBeLessThan(1_000);
});

test("in the browser, which passes no signal, it still times out", async () => {
  const root = page("<p></p>");
  const execute = makeWaitForTool({ root }).tool.execute as (
    input: Record<string, unknown>,
  ) => Promise<string> | string;

  expect(await execute({ selector: "#never", timeoutMs: 20 })).toMatch(
    /^waited 20 ms/,
  );
});

test("it waits on a handle through a re-render", async () => {
  const root = page('<ul><li>Apples</li><li class="busy">Pears</li></ul>');
  const kit = makeReadKit({ root });
  const signal = new AbortController().signal;
  await tool(kit, "findElements").execute({ selector: "li" }, signal);

  soon(30, () => {
    page('<ul><li>Apples</li><li class="busy" hidden>Pears</li></ul>');
  });

  expect(
    await tool(kit, "waitFor").execute(
      { selector: "@2", state: "hidden" },
      signal,
    ),
  ).toMatch(/^"@2" is hidden after \d+ ms$/);
});

test("every mistake in the arguments is a sentence, and none of them waits", async () => {
  const entry = makeWaitForTool({ root: page("<p></p>") });

  expect(await run(entry, {})).toBe("give a selector, a text, or both");
  expect(await run(entry, { selector: ">>>" })).toBe(
    '">>>" is not a valid CSS selector',
  );
  expect(await run(entry, { selector: "  " })).toBe(
    "selector must not be empty",
  );
  expect(await run(entry, { text: 3 })).toBe("text must be a string");
  expect(await run(entry, { selector: "p", state: "gone" })).toBe(
    "state must be one of visible, hidden",
  );
  expect(await run(entry, { selector: "p", timeoutMs: "soon" })).toBe(
    "timeoutMs must be a number",
  );
  expect(await run(entry, { selector: "p", timeoutMs: -1 })).toBe(
    "timeoutMs must not be negative",
  );
  expect(await run(entry, { selector: "@7" })).toBe(
    "there is no handle @7; handles come from findElements and pageOutline",
  );
});
