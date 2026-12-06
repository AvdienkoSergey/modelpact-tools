/**
 * Handles: a short name for an element that has no stable selector, which
 * still points at the same thing after the page re-renders it.
 *
 * [selector.ts](./selector.ts) answers `null` rather than build a path that
 * will drift, and until now that left the model knowing an element exists and
 * unable to address it. A handle closes the gap: `@3` costs two tokens, needs
 * nothing installed, and is never a valid CSS selector, so a tool can take
 * either in the same `selector` argument with no way to confuse the two.
 *
 * "Survives a re-render" is the hard half. A framework that re-renders a list
 * replaces its nodes, and the node a handle was minted for is detached. So a
 * handle keeps two things: the node, weakly, for the cheap case where it is
 * still on the page; and a fingerprint — tag, the attributes that identify it,
 * its text, and the nearest ancestor that has a stable selector — to find its
 * replacement. The fingerprint must match exactly one element, or the handle
 * says so in a sentence. Resolving to a *different* element is the failure
 * this file exists to avoid, so ambiguity is never broken by position: that is
 * the `nth-child` path again, under another name.
 *
 * Names no global but `WeakRef`, which node has, so this runs in the main
 * entry.
 */
import { shorten, tidyWhitespace } from "./prose.js";
import { stableSelector } from "./selector.js";

/** Attributes that say which element this is, rather than what state it is in. */
const IDENTIFYING = [
  "name",
  "type",
  "role",
  "aria-label",
  "placeholder",
  "href",
  "title",
  "alt",
  "for",
] as const;

const MAX_FINGERPRINT_TEXT = 80;

/** How far up to look for an anchor. Further than this and it scopes nothing. */
const MAX_ANCHOR_DEPTH = 6;

/** Handles are cheap but not free; the oldest are forgotten first. */
export const MAX_HANDLES = 256;

const HANDLE = /^\s*@(\d+)\s*$/;

interface Fingerprint {
  readonly tag: string;
  readonly attributes: readonly (string | null)[];
  readonly text: string;
  /** The nearest ancestor's stable selector, or `null` to search the root. */
  readonly anchor: string | null;
}

interface Minted {
  node: WeakRef<Element>;
  /** Refreshed on every resolve, so a counter that ticks is followed. */
  fingerprint: Fingerprint;
}

export interface Handles {
  /** A handle for `element`, the same one each time it is asked for. */
  readonly mint: (root: Document | Element, element: Element) => string;
  /**
   * The element a handle names now, or a sentence saying why there is none.
   * `null` when `text` is not a handle at all, so the caller treats it as CSS.
   */
  readonly resolve: (
    root: Document | Element,
    text: string,
  ) => Element | string | null;
  /**
   * Whether `text` is a handle this registry still remembers. Says nothing
   * about whether its element is on the page now: that is what waiting is for.
   */
  readonly knows: (text: string) => boolean;
}

/** Whether a string is shaped like a handle, whether or not one was minted. */
export const isHandle = (text: string): boolean => HANDLE.test(text);

const readText = (element: Element): string =>
  shorten(tidyWhitespace(element.textContent), MAX_FINGERPRINT_TEXT);

const readAttributes = (element: Element): (string | null)[] =>
  IDENTIFYING.map((name) => element.getAttribute(name));

const sameAttributes = (
  a: readonly (string | null)[],
  b: readonly (string | null)[],
): boolean => a.every((value, position) => value === b[position]);

const findAnchor = (
  root: Document | Element,
  element: Element,
): string | null => {
  let ancestor = element.parentElement;
  for (let depth = 0; ancestor !== null && depth < MAX_ANCHOR_DEPTH; depth++) {
    if (ancestor === root) return null;
    const selector = stableSelector(root, ancestor);
    if (selector !== null) return selector;
    ancestor = ancestor.parentElement;
  }
  return null;
};

const fingerprintOf = (
  root: Document | Element,
  element: Element,
): Fingerprint => ({
  tag: element.tagName.toLowerCase(),
  attributes: readAttributes(element),
  text: readText(element),
  anchor: findAnchor(root, element),
});

/** Still on the page, and still inside the part of it this kit reads. */
const isLive = (root: Document | Element, element: Element): boolean =>
  element.isConnected && (root === element || root.contains(element));

/**
 * A live node can still be the wrong one: a list rendered without keys keeps
 * its nodes and rewrites what is in them, so the `<li>` a handle was minted
 * for now holds the next item. The node is trusted if its text is unchanged,
 * or if it has an identifying attribute and those are unchanged.
 */
const stillFits = (element: Element, print: Fingerprint): boolean =>
  readText(element) === print.text ||
  (print.attributes.some((value) => value !== null) &&
    sameAttributes(readAttributes(element), print.attributes));

const gone = (handle: string): string =>
  `the element ${handle} named is gone from the page; find it again`;

const ambiguous = (handle: string, count: number): string =>
  `${handle} was re-rendered and ${count} elements now look like it; find it again`;

/**
 * The replacement for a detached node, or why there is none.
 *
 * Text is matched exactly, with one exception: an element that had an
 * identifying attribute and is the only one still carrying it may have changed
 * its text — a "Cart (2)" that became "Cart (3)" is the same button. An
 * element with nothing but its text to go on gets no such allowance.
 */
const rematch = (
  root: Document | Element,
  handle: string,
  print: Fingerprint,
): Element | string => {
  let scope: Element | Document = root;
  if (print.anchor !== null) {
    let found: Element | null;
    try {
      found = root.querySelector(print.anchor);
    } catch {
      found = null;
    }
    // The ancestor that scoped it is gone too: a row that was deleted, not
    // re-rendered. Searching the whole root would find the next row's twin.
    if (found === null) return gone(handle);
    scope = found;
  }

  const alike = [...scope.querySelectorAll(print.tag)].filter((candidate) =>
    sameAttributes(readAttributes(candidate), print.attributes),
  );
  const sameText = alike.filter(
    (candidate) => readText(candidate) === print.text,
  );

  const [only] = sameText;
  if (sameText.length === 1 && only !== undefined) return only;
  if (sameText.length > 1) return ambiguous(handle, sameText.length);

  const identified = print.attributes.some((value) => value !== null);
  const [lone] = alike;
  if (identified && alike.length === 1 && lone !== undefined) return lone;
  if (alike.length > 1) return ambiguous(handle, alike.length);
  return gone(handle);
};

/**
 * One registry per set of kits: a handle `findElements` hands out has to
 * resolve in `pageText`, so they share this. See `makeDomKits`.
 */
export const makeHandles = (): Handles => {
  const minted = new Map<number, Minted>();
  const byElement = new WeakMap<Element, number>();
  let next = 1;

  const mint = (root: Document | Element, element: Element): string => {
    const known = byElement.get(element);
    if (known !== undefined && minted.has(known)) return `@${known}`;

    const id = next++;
    minted.set(id, {
      node: new WeakRef(element),
      fingerprint: fingerprintOf(root, element),
    });
    byElement.set(element, id);
    while (minted.size > MAX_HANDLES) {
      const oldest = minted.keys().next().value;
      if (oldest === undefined) break;
      minted.delete(oldest);
    }
    return `@${id}`;
  };

  const resolve = (
    root: Document | Element,
    text: string,
  ): Element | string | null => {
    const parsed = HANDLE.exec(text);
    if (parsed === null) return null;
    const id = Number(parsed[1]);
    const handle = `@${id}`;

    const entry = minted.get(id);
    if (entry === undefined)
      return id > 0 && id < next
        ? `${handle} is too old to remember; find the element again`
        : `there is no handle ${handle}; handles come from findElements and pageOutline`;

    const node = entry.node.deref();
    const found =
      node !== undefined &&
      isLive(root, node) &&
      stillFits(node, entry.fingerprint)
        ? node
        : rematch(root, handle, entry.fingerprint);
    // The old node no longer answers to this handle; minting for it again
    // must give it a new one, not hand back a name that means something else.
    if (node !== undefined && found !== node && byElement.get(node) === id)
      byElement.delete(node);
    if (typeof found === "string") return found;

    if (found !== node) {
      entry.node = new WeakRef(found);
      byElement.set(found, id);
    }
    entry.fingerprint = fingerprintOf(root, found);
    return found;
  };

  const knows = (text: string): boolean => {
    const parsed = HANDLE.exec(text);
    return parsed !== null && minted.has(Number(parsed[1]));
  };

  return { mint, resolve, knows };
};

/**
 * The selector a listing tool prints for an element: a stable CSS selector
 * when there is one, since it explains itself and outlives this registry, and
 * a handle otherwise.
 */
export const addressOf = (
  root: Document | Element,
  element: Element,
  handles: Handles,
): string => stableSelector(root, element) ?? handles.mint(root, element);
