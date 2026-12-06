/**
 * Turning the model's `selector` argument into nodes, or into a sentence
 * saying why not.
 *
 * A string return is the failure: the same discriminator the reference tool
 * uses, and it keeps the branch at the call site to one `typeof`.
 *
 * The argument is a CSS selector or a handle (`@3`, see
 * [handles.ts](./handles.ts)). A handle is never valid CSS, so the two cannot
 * be mistaken for each other and every tool that takes a selector takes both.
 */
import { isHandle, type Handles } from "./handles.js";
import { noMatch, notASelector, notAString } from "./prose.js";

const NO_HANDLES = "handles are not available to this tool; use a CSS selector";

const byHandle = (
  root: Document | Element,
  selector: string,
  handles: Handles | undefined,
): Element | string | null => {
  if (!isHandle(selector)) return null;
  if (handles === undefined) return NO_HANDLES;
  return handles.resolve(root, selector);
};

/** An absent or empty selector means the whole root, as `pageText` has it. */
export const findTarget = (
  root: Document | Element,
  selector: unknown,
  handles?: Handles,
): Document | Element | string => {
  if (selector === undefined || selector === "") return root;
  if (typeof selector !== "string") return notAString("selector");
  const handled = byHandle(root, selector, handles);
  if (handled !== null) return handled;
  try {
    return root.querySelector(selector) ?? noMatch(selector);
  } catch {
    return notASelector(selector);
  }
};

/** For tools whose selector is required, where empty is a mistake, not "all". */
export const findAll = (
  root: Document | Element,
  selector: unknown,
  handles?: Handles,
): Element[] | string => {
  if (typeof selector !== "string") return notAString("selector");
  if (selector.trim() === "") return "selector must not be empty";
  const handled = byHandle(root, selector, handles);
  if (handled !== null)
    return typeof handled === "string" ? handled : [handled];
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return notASelector(selector);
  }
};
