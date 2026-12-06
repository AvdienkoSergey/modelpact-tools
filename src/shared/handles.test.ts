/**
 * @vitest-environment jsdom
 */
import { expect, test } from "vitest";

import { makeReadKit } from "../dom/index.js";
import type { Kit } from "../kit.js";
import { makeHandles, MAX_HANDLES } from "./handles.js";
import { findTarget } from "./target.js";

const signal = new AbortController().signal;

const call = async (
  kit: Kit,
  name: string,
  input: Record<string, unknown>,
): Promise<string> => {
  const tool = kit.tools.find((one) => one.name === name);
  if (tool === undefined) throw new Error(`no ${name}`);
  return tool.execute(input, signal);
};

const page = (html: string): Document => {
  document.body.innerHTML = html;
  return document;
};

/** The first handle in an answer, as the model would copy it out. */
const handleIn = (said: string): string => {
  const found = /\[(@\d+)\]/.exec(said);
  if (found?.[1] === undefined) throw new Error(`no handle in: ${said}`);
  return found[1];
};

const element = (found: Element | string | null): Element => {
  if (found === null || typeof found === "string")
    throw new Error(`not an element: ${String(found)}`);
  return found;
};

test("a handle one tool hands out is read by another in the same kit", async () => {
  const kit = makeReadKit({
    root: page("<ul><li>Apples</li><li>Pears</li></ul>"),
  });
  const listed = await call(kit, "findElements", { selector: "li" });

  expect(listed).toContain('2. li "Pears" [@2]');
  expect(await call(kit, "pageText", { selector: "@2" })).toBe("Pears");
});

test("a handle survives the list being rendered again from scratch", async () => {
  const kit = makeReadKit({
    root: page("<ul><li>Apples</li><li>Pears</li></ul>"),
  });
  const listed = await call(kit, "findElements", { selector: "li" });
  const before = document.querySelectorAll("li")[1];

  page("<ul><li>Pears</li><li>Apples</li></ul>");

  expect(document.querySelectorAll("li")[1]).not.toBe(before);
  expect(
    await call(kit, "pageText", {
      selector: handleIn(listed.split("\n")[2] ?? ""),
    }),
  ).toBe("Pears");
});

test("twins are told apart by the ancestor that has a stable selector", () => {
  const rows = (ids: string[]): string =>
    ids
      .map((id) => `<li data-testid="row-${id}"><button>Remove</button></li>`)
      .join("");
  const root = page(`<ul>${rows(["1", "2", "3"])}</ul>`);
  const handles = makeHandles();
  const second = root.querySelectorAll("button")[1];
  if (second === undefined) throw new Error("no button");
  const handle = handles.mint(root, second);

  page(`<ul>${rows(["3", "2", "1"])}</ul>`);

  const found = element(handles.resolve(root, handle));
  expect(found.isConnected).toBe(true);
  expect(found.parentElement?.getAttribute("data-testid")).toBe("row-2");
});

test("when its row is deleted the handle is gone, not moved to the next row", () => {
  const root = page(
    `<ul><li data-testid="row-1"><button>Remove</button></li>
         <li data-testid="row-2"><button>Remove</button></li></ul>`,
  );
  const handles = makeHandles();
  const handle = handles.mint(
    root,
    element(root.querySelector("[data-testid=row-1] button")),
  );

  root.querySelector("[data-testid=row-1]")?.remove();

  expect(handles.resolve(root, handle)).toBe(
    `the element ${handle} named is gone from the page; find it again`,
  );
});

test("twins with nothing to tell them apart are refused, not guessed", () => {
  const root = page("<p><span>Same</span><span>Same</span></p>");
  const handles = makeHandles();
  const handle = handles.mint(root, element(root.querySelector("span")));

  page("<p><span>Same</span><span>Same</span></p>");

  expect(handles.resolve(root, handle)).toBe(
    `${handle} was re-rendered and 2 elements now look like it; find it again`,
  );
});

test("an identified element is followed when only its text changed", () => {
  const root = page('<button aria-label="Basket">Basket (2)</button>');
  const handles = makeHandles();
  const handle = handles.mint(root, element(root.querySelector("button")));

  page('<button aria-label="Basket">Basket (3)</button>');

  expect(element(handles.resolve(root, handle)).textContent).toBe("Basket (3)");
});

test("an unkeyed list that rewrites its nodes in place does not fool it", () => {
  const root = page("<ul><li>Apples</li><li>Pears</li></ul>");
  const handles = makeHandles();
  const [first, second] = root.querySelectorAll("li");
  if (first === undefined || second === undefined) throw new Error("no li");
  const handle = handles.mint(root, first);

  // The same two nodes, now holding a new item and the old one moved down.
  first.textContent = "Plums";
  second.textContent = "Apples";

  expect(handles.resolve(root, handle)).toBe(second);
  expect(handles.mint(root, first)).not.toBe(handle);
});

test("an element is given the same handle each time it is listed", async () => {
  const kit = makeReadKit({ root: page("<p><span>One</span></p>") });

  const once = await call(kit, "findElements", { selector: "span" });
  const twice = await call(kit, "findElements", { selector: "span" });

  expect(handleIn(once)).toBe(handleIn(twice));
});

test("headings without a stable selector get handles too", async () => {
  const kit = makeReadKit({ root: page("<h1>Orders</h1><h2>Open</h2>") });
  const outline = await call(kit, "pageOutline", {});

  expect(outline).toContain("h2 Open  [@2]");
  expect(await call(kit, "pageText", { selector: "@2" })).toBe("Open");
});

test("a handle that was never made, or was forgotten, says so", () => {
  const root = page("<p></p>");
  const handles = makeHandles();
  const first = handles.mint(root, element(root.querySelector("p")));
  for (let n = 0; n < MAX_HANDLES; n++)
    handles.mint(root, root.body.appendChild(document.createElement("i")));

  expect(handles.resolve(root, first)).toBe(
    `${first} is too old to remember; find the element again`,
  );
  expect(handles.resolve(root, "@99999")).toBe(
    "there is no handle @99999; handles come from findElements and pageOutline",
  );
  expect(handles.resolve(root, "p")).toBeNull();
});

test("kits built separately do not share handles", async () => {
  const root = page("<p><span>One</span></p>");
  const listed = await call(makeReadKit({ root }), "findElements", {
    selector: "span",
  });

  expect(
    await call(makeReadKit({ root }), "pageText", {
      selector: handleIn(listed),
    }),
  ).toMatch(/^there is no handle @1/);
});

test("without a registry a handle is a sentence, not a bad selector", () => {
  expect(findTarget(page("<p></p>"), "@1")).toBe(
    "handles are not available to this tool; use a CSS selector",
  );
});
