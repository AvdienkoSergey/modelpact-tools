/**
 * Waiting for the page to catch up, instead of reading it too early.
 *
 * A model that clicks "Pay" and reads the page in the same breath reads the
 * spinner. Without this it has two bad options: read again and again, a tool
 * call and a share of the window each time, or give up. `waitFor` is one call
 * that answers when the thing it is waiting for happens, or when the time it
 * was given runs out — either way with a sentence saying what it saw.
 *
 * It reads and never changes the page, so it sits in the read kit. And it is
 * the first tool here that takes time, which makes the signal real: the turn's
 * abort stops the wait and the tool answers at once. A wait that ignored it
 * would hold a cancelled turn open for the whole timeout.
 */
import { readEntry, type ToolEntry } from "../kit.js";
import { isHandle } from "../shared/handles.js";
import { NO_PAGE, notAString, tidyWhitespace } from "../shared/prose.js";
import { asDocument, ownerDocument, resolveRoot } from "../shared/root.js";
import { argumentsSchema } from "../shared/schema.js";
import { findAll } from "../shared/target.js";
import { waitBudget, withHandles, type DomKitConfig } from "./config.js";
import { formatMatches, readMatch } from "./find-elements.js";
import { readVisibleText } from "./page-text.js";

/** A backstop for what no mutation announces: a stylesheet, a transition. */
const POLL_MS = 100;

const DEFAULT_TIMEOUT_MS = 5_000;

/** Enough for the matched element's own line, and no more. */
const MAX_ANSWER_CHARS = 300;

const STATES = ["visible", "hidden"] as const;
type State = (typeof STATES)[number];

const ARGUMENTS = argumentsSchema({
  type: "object",
  properties: {
    selector: { type: "string", description: "CSS or @handle." },
    text: { type: "string", description: "Text to find." },
    state: {
      type: "string",
      enum: [...STATES],
      description: "Default visible.",
    },
    timeoutMs: { type: "integer", description: "Max ms to wait." },
  },
  additionalProperties: false,
});

interface Seen {
  readonly met: boolean;
  readonly matched: readonly Element[];
  readonly visible: number;
  /** Why a handle has no element right now, for the answer if time runs out. */
  readonly reason: string | null;
}

/**
 * What a person would call visible. `checkVisibility` where the browser has
 * it, with a box test because it calls a zero-size element visible; computed
 * style where it does not, which is jsdom, where there is no layout to ask.
 */
export const isVisible = (element: Element): boolean => {
  if (!element.isConnected) return false;
  const check = (element as { checkVisibility?: unknown }).checkVisibility;
  if (typeof check === "function") {
    if (check.call(element, { visibilityProperty: true }) !== true)
      return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  }
  const view = element.ownerDocument.defaultView;
  if (view === null) return true;
  if (view.getComputedStyle(element).visibility === "hidden") return false;
  for (let node: Element | null = element; node !== null;) {
    if (view.getComputedStyle(node).display === "none") return false;
    node = node.parentElement;
  }
  return true;
};

const normalise = (text: string): string =>
  tidyWhitespace(text).replace(/\s+/g, " ").toLowerCase();

/** The whole root, when no selector narrows it: the body of a document. */
const wholeRoot = (root: Document | Element): Element[] => {
  const page = asDocument(root);
  if (page === null) return [root as Element];
  // `Document.body` is typed non-null but is null until the parser reaches it.
  const body = page.body as HTMLElement | null;
  return body === null ? [] : [body];
};

type Checker = () => Seen | string;

const makeChecker = (
  root: Document | Element,
  selector: string | undefined,
  text: string | undefined,
  state: State,
  config: ReturnType<typeof withHandles>,
): Checker => {
  const wanted = text === undefined ? undefined : normalise(text);
  return () => {
    let candidates: Element[];
    let reason: string | null = null;
    if (selector === undefined) {
      candidates = wholeRoot(root);
    } else {
      const found = findAll(root, selector, config.handles);
      if (typeof found === "string") {
        // A handle whose element is away is something to wait out; any other
        // sentence is a mistake in the arguments, and waiting will not fix it.
        if (!isHandle(selector)) return found;
        reason = found;
        candidates = [];
      } else {
        candidates = found;
      }
    }
    const matched =
      wanted === undefined
        ? candidates
        : candidates.filter((element) =>
            normalise(readVisibleText(element)).includes(wanted),
          );
    const visible = matched.filter(isVisible).length;
    const met = state === "visible" ? visible > 0 : visible === 0;
    return { met, matched, visible, reason };
  };
};

/** Hidden and gone both satisfy "hidden"; the model is told which it was. */
const phraseOf = (state: State, seen: Seen): string =>
  state === "visible" ? "visible" : seen.matched.length > 0 ? "hidden" : "gone";

const subjectOf = (selector?: string, text?: string): string =>
  selector !== undefined && text !== undefined
    ? `"${selector}" with text "${text}"`
    : selector !== undefined
      ? `"${selector}"`
      : `text "${text ?? ""}"`;

/** `undefined` for the default, a number, or the sentence that rejects it. */
const resolveTimeout = (value: unknown, ceiling: number): number | string => {
  if (value === undefined) return Math.min(DEFAULT_TIMEOUT_MS, ceiling);
  if (typeof value !== "number" || !Number.isFinite(value))
    return "timeoutMs must be a number";
  if (value < 0) return "timeoutMs must not be negative";
  return Math.min(Math.floor(value), ceiling);
};

const resolveText = (
  value: unknown,
  field: string,
): string | undefined | { readonly error: string } => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return { error: notAString(field) };
  if (value.trim() === "") return { error: `${field} must not be empty` };
  return value;
};

/**
 * The browser hands `execute` nothing but the arguments (modelpact's `Tool`),
 * so the signal the type promises may not be there.
 */
const readSignal = (signal: unknown): AbortSignal | null =>
  typeof signal === "object" &&
  signal !== null &&
  "aborted" in signal &&
  "addEventListener" in signal
    ? (signal as AbortSignal)
    : null;

type MutationObserverClass = new (callback: () => void) => {
  observe: (target: Node, options: MutationObserverInit) => void;
  disconnect: () => void;
};

/** From the page's own window, not a global: node has none, and a fake root brings none. */
const observerClass = (
  root: Document | Element,
): MutationObserverClass | null => {
  const view: unknown = ownerDocument(root)?.defaultView;
  if (typeof view !== "object" || view === null) return null;
  const found = (view as { MutationObserver?: unknown }).MutationObserver;
  return typeof found === "function" ? (found as MutationObserverClass) : null;
};

const CANCELLED = "stopped waiting: the turn was cancelled";

export const makeWaitForTool = (options: DomKitConfig = {}): ToolEntry => {
  const config = withHandles(options);
  return readEntry({
    name: "waitFor",
    description: "Wait for an element or text to show or go, up to a timeout.",
    inputSchema: ARGUMENTS,
    execute: (input, rawSignal) => {
      const root = resolveRoot(config);
      if (root === null) return NO_PAGE;

      const selector = resolveText(input.selector, "selector");
      if (typeof selector === "object") return selector.error;
      const text = resolveText(input.text, "text");
      if (typeof text === "object") return text.error;
      if (selector === undefined && text === undefined)
        return "give a selector, a text, or both";
      if (
        selector !== undefined &&
        isHandle(selector) &&
        !config.handles.knows(selector)
      )
        return config.handles.resolve(root, selector) as string;

      const rawState = input.state ?? "visible";
      if (!STATES.includes(rawState as State))
        return `state must be one of ${STATES.join(", ")}`;
      const state = rawState as State;

      const timeout = resolveTimeout(input.timeoutMs, waitBudget(config));
      if (typeof timeout === "string") return timeout;

      const subject = subjectOf(selector, text);
      const check = makeChecker(root, selector, text, state, config);

      const describe = (seen: Seen): string => {
        const [first] = seen.matched;
        if (first === undefined || state === "hidden") return "";
        const line = formatMatches(
          "",
          [readMatch(root, first, config.handles)],
          1,
          MAX_ANSWER_CHARS,
        ).split("\n")[1];
        return line === undefined ? "" : `: ${line.replace(/^1\. /, "")}`;
      };

      const timedOut = (seen: Seen): string => {
        const why = seen.reason === null ? "" : `; ${seen.reason}`;
        const still =
          state === "visible"
            ? `is still not visible (${seen.matched.length} on the page, none visible)`
            : `is still visible (${seen.visible} of ${seen.matched.length})`;
        return `waited ${timeout} ms and ${subject} ${still}${why}`;
      };

      const first = check();
      if (typeof first === "string") return first;
      if (first.met)
        return `${subject} was already ${phraseOf(state, first)}${describe(first)}`;

      const signal = readSignal(rawSignal);
      if (signal?.aborted === true) return CANCELLED;
      if (timeout === 0) return timedOut(first);

      const started = Date.now();
      return new Promise<string>((resolve) => {
        let settled = false;
        let last: Seen = first;
        const Observer = observerClass(root);
        const observer = Observer === null ? null : new Observer(() => tick());
        const poll = setInterval(() => tick(), POLL_MS);
        const timer = setTimeout(() => finish(timedOut(last)), timeout);
        const onAbort = (): void => finish(CANCELLED);

        function finish(answer: string): void {
          if (settled) return;
          settled = true;
          observer?.disconnect();
          clearInterval(poll);
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(answer);
        }

        function tick(): void {
          if (settled) return;
          const seen = check();
          if (typeof seen === "string") {
            finish(seen);
            return;
          }
          last = seen;
          if (seen.met)
            finish(
              `${subject} is ${phraseOf(state, seen)} after ${Date.now() - started} ms${describe(seen)}`,
            );
        }

        signal?.addEventListener("abort", onAbort, { once: true });
        observer?.observe(root, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
      });
    },
  });
};
