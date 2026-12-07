/**
 * One config for every tool in the file kits, and the numbers it defaults to.
 *
 * The kits are built together ([index.ts](./index.ts)) so a read kit and a
 * write kit always agree on the folder they are confined to.
 */

/** What a write is about to do, for the app to show a person before it runs. */
export interface WriteRequest {
  /** Relative to the root, with forward slashes. */
  readonly path: string;
  readonly mode: "write" | "append";
  readonly chars: number;
}

export interface FilesKitConfig {
  /**
   * The folder every path is resolved against and confined to. Absolute, or
   * relative to the process's working directory at build time.
   */
  readonly root: string;
  /** Ceiling on a tool's whole answer. Cuts are announced in the answer. */
  readonly maxChars?: number;
  /** Ceiling on how many files or matches one answer lists. */
  readonly maxItems?: number;
  /** A file larger than this is not read. */
  readonly maxFileBytes?: number;
  /**
   * Directory names never listed or searched, at any depth. Names starting
   * with a dot are always skipped as well.
   */
  readonly skip?: readonly string[];
  /**
   * Asked before every write; `false` leaves the file as it was and tells the
   * model the person declined. Absent, writes go ahead — building the write
   * kit was the app's consent.
   */
  readonly confirm?: (request: WriteRequest) => boolean | Promise<boolean>;
}

/**
 * `maxChars` is twice the DOM kit's: a file is read to be worked on, where a
 * page is read to be found in. `maxFileBytes` keeps a stray log or binary out
 * of the window and out of memory.
 */
export const FILES_DEFAULTS = {
  maxChars: 8_000,
  maxItems: 200,
  maxFileBytes: 1_000_000,
  skip: ["node_modules"],
} as const;

export interface ResolvedFilesConfig {
  readonly root: string;
  readonly maxChars: number;
  readonly maxItems: number;
  readonly maxFileBytes: number;
  readonly skip: ReadonlySet<string>;
  readonly confirm: FilesKitConfig["confirm"];
}
