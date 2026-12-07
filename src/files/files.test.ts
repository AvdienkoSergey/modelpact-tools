import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { estimateRequestTokens } from "../budget.js";
import { selectTools } from "../select.js";
import { describeKitContract } from "../testing/contract.js";
import {
  makeFilesKits,
  makeFilesReadKit,
  makeFilesWriteKit,
  type FilesKitConfig,
  type WriteRequest,
} from "./index.js";

const signal = new AbortController().signal;

let base: string;
let root: string;
let outside: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "modelpact-files-"));
  root = join(base, "root");
  outside = join(base, "outside");
  await mkdir(join(root, "src", "deep"), { recursive: true });
  await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
  await mkdir(join(root, ".git"), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(root, "README.md"), "# Blink\n\nAn LED on pin 13.\n");
  await writeFile(
    join(root, "src", "main.ino"),
    "void setup() {\n  pinMode(13, OUTPUT);\n}\n",
  );
  await writeFile(join(root, "src", "deep", "notes.txt"), "pin 13 again\n");
  await writeFile(join(root, "node_modules", "pkg", "index.js"), "pin 13\n");
  await writeFile(join(root, ".git", "HEAD"), "pin 13\n");
  await writeFile(join(root, "blob.bin"), "a\u0000b");
  await writeFile(
    join(root, "long.txt"),
    Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join("\n"),
  );
  await writeFile(join(outside, "secret.txt"), "the secret\n");
  await symlink(outside, join(root, "escape"));
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

const run = (
  config: Partial<FilesKitConfig>,
  name: string,
  input: Record<string, unknown>,
): Promise<string> => {
  const { read, write } = makeFilesKits({ root, ...config });
  const tool = [...read.tools, ...write.tools].find((t) => t.name === name);
  if (tool === undefined) throw new Error(`no ${name}`);
  return Promise.resolve(tool.execute(input, signal));
};

describe("the contract", () => {
  // Built lazily: `root` exists only once beforeAll has run, and the suite's
  // tests run after it.
  describeKitContract("the files read kit", () =>
    makeFilesReadKit({ root: join(tmpdir(), "modelpact-files-contract") }),
  );
  describeKitContract("the files write kit", () =>
    makeFilesWriteKit({
      root: join(tmpdir(), "modelpact-files-contract"),
      confirm: () => false,
    }),
  );
});

describe("confinement", () => {
  test.each([
    ["../outside/secret.txt"],
    ["/etc/passwd"],
    ["escape/secret.txt"],
  ])("refuses %s", async (path) => {
    expect(await run({}, "readFile", { path })).toMatch(/outside the folder/);
    expect(await run({}, "writeFile", { path, content: "x" })).toMatch(
      /outside the folder/,
    );
  });

  test("a write through a link out of the root changes nothing outside", async () => {
    await run({}, "writeFile", { path: "escape/new.txt", content: "x" });
    await expect(readFile(join(outside, "new.txt"), "utf8")).rejects.toThrow();
  });
});

describe("listFiles", () => {
  test("lists every file below, skipping dot folders and node_modules", async () => {
    expect((await run({}, "listFiles", {})).split("\n")).toEqual([
      "README.md",
      "blob.bin",
      "long.txt",
      "src/deep/notes.txt",
      "src/main.ino",
    ]);
  });

  test("one folder, and says when there are more than it lists", async () => {
    expect(await run({}, "listFiles", { path: "src" })).toBe(
      "src/deep/notes.txt\nsrc/main.ino",
    );
    expect(await run({ maxItems: 2 }, "listFiles", {})).toBe(
      "README.md\nblob.bin\n…[more than 2 files]",
    );
  });

  test("a file or a missing folder is a sentence", async () => {
    expect(await run({}, "listFiles", { path: "README.md" })).toMatch(
      /is a file, not a folder/,
    );
    expect(await run({}, "listFiles", { path: "nope" })).toBe(
      'there is no "nope"',
    );
  });
});

describe("readFile", () => {
  test("reads a text file", async () => {
    expect(await run({}, "readFile", { path: "src/main.ino" })).toBe(
      "void setup() {\n  pinMode(13, OUTPUT);\n}\n",
    );
  });

  test("cuts a long file and says where to read on", async () => {
    const first = await run({ maxChars: 100 }, "readFile", {
      path: "long.txt",
    });
    const next = /fromLine (\d+)\]$/.exec(first)?.[1];
    expect(next).toBeDefined();
    const second = await run({ maxChars: 100 }, "readFile", {
      path: "long.txt",
      fromLine: Number(next),
    });
    expect(second.startsWith(`line ${next}\n`)).toBe(true);
  });

  test("refuses a binary, an oversized file, a folder and a missing one", async () => {
    expect(await run({}, "readFile", { path: "blob.bin" })).toMatch(
      /not a text file/,
    );
    expect(
      await run({ maxFileBytes: 10 }, "readFile", { path: "README.md" }),
    ).toMatch(/over the 10-byte limit/);
    expect(await run({}, "readFile", { path: "src" })).toMatch(
      /is a folder, not a file/,
    );
    expect(await run({}, "readFile", { path: "nope.txt" })).toBe(
      'there is no "nope.txt"',
    );
  });
});

describe("searchFiles", () => {
  test("finds lines by text, ignoring case, outside skipped folders", async () => {
    expect(await run({}, "searchFiles", { query: "PIN 13" })).toBe(
      "README.md:3: An LED on pin 13.\nsrc/deep/notes.txt:1: pin 13 again",
    );
  });

  test("within one folder, and says when nothing matches", async () => {
    expect(
      await run({}, "searchFiles", { query: "pinMode", path: "src" }),
    ).toBe("src/main.ino:2: pinMode(13, OUTPUT);");
    expect(await run({}, "searchFiles", { query: "relay" })).toBe(
      'no line in "." contains "relay"',
    );
  });
});

describe("writeFile", () => {
  test("writes, makes folders, and appends", async () => {
    expect(
      await run({}, "writeFile", { path: "new/dir/a.txt", content: "one\n" }),
    ).toBe('wrote 4 characters to "new/dir/a.txt"');
    await run({}, "writeFile", {
      path: "new/dir/a.txt",
      content: "two\n",
      mode: "append",
    });
    expect(await readFile(join(root, "new", "dir", "a.txt"), "utf8")).toBe(
      "one\ntwo\n",
    );
  });

  test("asks first, and a no or a broken confirm leaves the file alone", async () => {
    const asked: WriteRequest[] = [];
    const said = await run(
      {
        confirm: (request) => {
          asked.push(request);
          return false;
        },
      },
      "writeFile",
      { path: "README.md", content: "gone" },
    );
    expect(said).toMatch(/declined/);
    expect(asked).toEqual([{ path: "README.md", mode: "write", chars: 4 }]);
    await run(
      {
        confirm: () => {
          throw new Error("no terminal");
        },
      },
      "writeFile",
      { path: "README.md", content: "gone" },
    );
    expect(await readFile(join(root, "README.md"), "utf8")).toMatch(/^# Blink/);
  });
});

test("the kits are cheap, and split along the risk line", () => {
  const kits = makeFilesKits({ root: "." });
  expect(kits.read.entries.every((e) => e.effect === "read")).toBe(true);
  expect(kits.write.entries.every((e) => e.effect === "write")).toBe(true);
  expect(
    selectTools([kits.read, kits.write], { effect: "read" }).map((t) => t.name),
  ).toEqual(["listFiles", "readFile", "searchFiles"]);
  expect(
    estimateRequestTokens([...kits.read.tools, ...kits.write.tools]),
  ).toBeLessThan(600);
});
