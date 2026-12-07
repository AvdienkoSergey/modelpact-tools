/**
 * What keeps the entries apart, checked from the source.
 *
 * Each `exports` subpath is a group a bundle takes or leaves whole. That only
 * holds if no group reaches into another: the main entry and the DOM group
 * must run on a page, so neither may import `node:` or a file of the `files`
 * group, and `files` must not reach for the DOM group. An import across that
 * line would load in every app that takes the main entry.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith(".ts") && !/\.test(-d)?\.ts$/.test(entry.name)
      ? [full]
      : [];
  });

const importsOf = (file: string): string[] =>
  [...readFileSync(file, "utf8").matchAll(/from\s+"([^"]+)"/g)].map(
    (match) => match[1] ?? "",
  );

const groupOf = (file: string): string => {
  const [first = "", second] = relative(SRC, file).split(/[\\/]/);
  return second === undefined ? "main" : first;
};

test.each(sources(SRC).map((file) => [relative(SRC, file), file]))(
  "%s stays inside its group",
  (_, file) => {
    const group = groupOf(file);
    for (const spec of importsOf(file)) {
      if (group === "main" || group === "shared" || group === "dom")
        expect(spec, `${group} imports ${spec}`).not.toMatch(/^node:/);
      if (group !== "files")
        expect(spec, `${group} imports ${spec}`).not.toMatch(/files\//);
      if (group === "files")
        expect(spec, `files imports ${spec}`).not.toMatch(/dom\//);
    }
  },
);
