/**
 * `modelpact-tools/files`: list, read, search and write files inside one
 * folder.
 *
 * Node only — it imports `node:fs` — which is why it is an entry of its own:
 * an app that runs on a page never loads it. Every path is confined to the
 * configured root, symbolic links included.
 *
 * Two kits for the two sides of the risk line. The read kit cannot change a
 * byte; the write kit asks `confirm` first when the app gives it one.
 */
import { resolve } from "node:path";

import { defineKit, type Kit } from "../kit.js";
import {
  FILES_DEFAULTS,
  type FilesKitConfig,
  type ResolvedFilesConfig,
} from "./config.js";
import {
  makeListFilesTool,
  makeReadFileTool,
  makeSearchFilesTool,
  makeWriteFileTool,
} from "./tools.js";

export {
  FILES_DEFAULTS,
  type FilesKitConfig,
  type WriteRequest,
} from "./config.js";

/** The defaults filled in and the root made absolute, once. */
export const resolveFilesConfig = (
  config: FilesKitConfig,
): ResolvedFilesConfig => ({
  root: resolve(config.root),
  maxChars: config.maxChars ?? FILES_DEFAULTS.maxChars,
  maxItems: config.maxItems ?? FILES_DEFAULTS.maxItems,
  maxFileBytes: config.maxFileBytes ?? FILES_DEFAULTS.maxFileBytes,
  skip: new Set(config.skip ?? FILES_DEFAULTS.skip),
  confirm: config.confirm,
});

export const listFilesTool = (config: FilesKitConfig) =>
  makeListFilesTool(resolveFilesConfig(config));
export const readFileTool = (config: FilesKitConfig) =>
  makeReadFileTool(resolveFilesConfig(config));
export const searchFilesTool = (config: FilesKitConfig) =>
  makeSearchFilesTool(resolveFilesConfig(config));
export const writeFileTool = (config: FilesKitConfig) =>
  makeWriteFileTool(resolveFilesConfig(config));

export const makeFilesReadKit = (config: FilesKitConfig): Kit => {
  const resolved = resolveFilesConfig(config);
  return defineKit("files-read", [
    makeListFilesTool(resolved),
    makeReadFileTool(resolved),
    makeSearchFilesTool(resolved),
  ]);
};

export const makeFilesWriteKit = (config: FilesKitConfig): Kit =>
  defineKit("files-write", [makeWriteFileTool(resolveFilesConfig(config))]);

/** Both kits over the same root. */
export const makeFilesKits = (
  config: FilesKitConfig,
): { readonly read: Kit; readonly write: Kit } => ({
  read: makeFilesReadKit(config),
  write: makeFilesWriteKit(config),
});
