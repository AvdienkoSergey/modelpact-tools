/**
 * One config for every tool in the DOM kits, and the numbers it defaults to.
 *
 * Flat and shared rather than per-tool: the kits are built together
 * ([index.ts](./index.ts)) so that what one tool produces the next can
 * resolve, and a per-tool config is where those drift apart.
 */
import { makeHandles, type Handles } from "../shared/handles.js";
import type { RootConfig } from "../shared/root.js";

export interface DomKitConfig extends RootConfig {
  /** Ceiling on a tool's whole answer. Cuts are announced in the answer. */
  readonly maxChars?: number;
  /** Ceiling on how many headings, matches or rows one answer lists. */
  readonly maxItems?: number;
  /**
   * Where handles live. Leave it out: `makeReadKit` and `makeDomKits` make one
   * and give it to every tool they build, which is what lets a handle one tool
   * hands out resolve in the next. Pass one only to share it with a tool built
   * on its own.
   */
  readonly handles?: Handles;
  /** Ceiling on how long `waitFor` waits, in milliseconds. */
  readonly maxWaitMs?: number;
}

/**
 * `maxChars` matches the reference tool. `maxItems` is set so a listing tool's
 * answer stays roughly within it: 40 lines of a heading and a selector is
 * about 2 kB. `maxWaitMs` is long enough for a network round and a render,
 * and short enough that a turn spent waiting for nothing still ends.
 */
export const DOM_DEFAULTS = {
  maxChars: 4_000,
  maxItems: 40,
  maxWaitMs: 10_000,
} as const;

export const charBudget = (config: DomKitConfig): number =>
  config.maxChars ?? DOM_DEFAULTS.maxChars;

export const itemBudget = (config: DomKitConfig): number =>
  config.maxItems ?? DOM_DEFAULTS.maxItems;

export const waitBudget = (config: DomKitConfig): number =>
  config.maxWaitMs ?? DOM_DEFAULTS.maxWaitMs;

/**
 * The config with a handle registry in it, made once by whoever builds the
 * tools. A tool built alone gets its own, and its handles resolve only in it.
 */
export const withHandles = (
  config: DomKitConfig,
): DomKitConfig & { readonly handles: Handles } =>
  config.handles === undefined
    ? { ...config, handles: makeHandles() }
    : { ...config, handles: config.handles };
