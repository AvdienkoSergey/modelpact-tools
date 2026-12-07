/**
 * Where a path a model wrote lands, and whether it may.
 *
 * Two checks, because one is not enough. The lexical one refuses `..` and
 * absolute paths. The real-path one refuses a symbolic link inside the root
 * that points outside it, which the lexical check cannot see.
 */
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

const outside = (root: string, full: string): boolean => {
  const rel = relative(root, full);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
};

/** The absolute path, or `null` when the request leaves the root. */
export const within = (root: string, asked: string): string | null => {
  const full = resolve(root, asked);
  return outside(root, full) ? null : full;
};

/**
 * The real path of the nearest part of `full` that exists, so a file not yet
 * written is checked through the folder it would be written into.
 */
const nearestReal = async (full: string): Promise<string> => {
  let at = full;
  for (;;) {
    try {
      return await realpath(at);
    } catch {
      const up = dirname(at);
      if (up === at) return at;
      at = up;
    }
  }
};

/** `true` when no symbolic link on the way takes `full` out of `root`. */
export const staysInside = async (
  root: string,
  full: string,
): Promise<boolean> => {
  const [realRoot, realFull] = await Promise.all([
    nearestReal(root),
    nearestReal(full),
  ]);
  return !outside(realRoot, realFull);
};

/** As a model should write it back: relative, forward slashes. */
export const shown = (root: string, full: string): string =>
  relative(root, full).split(sep).join("/") || ".";
