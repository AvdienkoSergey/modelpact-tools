/**
 * The files under a folder, in a stable order, without the ones nobody means.
 */
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import type { ResolvedFilesConfig } from "./config.js";
import { stopped } from "./prose.js";

/**
 * Depth first, names sorted, stopping at `limit` files. Unreadable folders are
 * passed over: one locked folder should not cost the whole answer.
 */
export const walk = async (
  dir: string,
  config: ResolvedFilesConfig,
  limit: number,
  signal: AbortSignal,
): Promise<{ readonly files: readonly string[]; readonly more: boolean }> => {
  const files: string[] = [];
  let more = false;
  const visit = async (at: string): Promise<void> => {
    if (stopped(signal) || more) return;
    let entries;
    try {
      entries = await readdir(at, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (more || stopped(signal)) return;
      if (entry.name.startsWith(".") || config.skip.has(entry.name)) continue;
      const full = join(at, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile()) {
        if (files.length >= limit) more = true;
        else files.push(full);
      }
    }
  };
  await visit(dir);
  return { files, more };
};

/** A NUL in the first few kilobytes is the usual sign of a binary file. */
export const looksBinary = (text: string): boolean =>
  text.slice(0, 8_000).includes("\u0000");
