/**
 * The file tools: list, read and search a folder, and write into it.
 *
 * Confined to one root folder ([paths.ts](./paths.ts)). Paths in and out are
 * relative to it with forward slashes, so what one tool answers the next
 * accepts as it is.
 */
import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { readEntry, writeEntry, type ToolEntry } from "../kit.js";
import { cutToFit, notAString, shorten } from "../shared/prose.js";
import { argumentsSchema } from "../shared/schema.js";
import type { ResolvedFilesConfig } from "./config.js";
import { shown, staysInside, within } from "./paths.js";
import {
  BINARY,
  DECLINED,
  failed,
  NOT_A_FILE,
  NOT_A_FOLDER,
  NOT_FOUND,
  OUTSIDE_ROOT,
  STOPPED,
  stopped,
  TOO_LARGE,
} from "./prose.js";
import { looksBinary, walk } from "./walk.js";

const MAX_LINE_CHARS = 160;

/** The absolute path for an argument, or the sentence that refuses it. */
const place = async (
  config: ResolvedFilesConfig,
  value: unknown,
  field: string,
  fallback?: string,
): Promise<{ readonly full: string } | string> => {
  const asked = value === undefined ? fallback : value;
  if (typeof asked !== "string" || asked.trim() === "")
    return notAString(field);
  const full = within(config.root, asked.trim());
  if (full === null || !(await staysInside(config.root, full)))
    return OUTSIDE_ROOT(shorten(asked, 80));
  return { full };
};

const kindOf = async (
  full: string,
): Promise<"file" | "folder" | "missing" | "other"> => {
  try {
    const info = await stat(full);
    return info.isFile() ? "file" : info.isDirectory() ? "folder" : "other";
  } catch {
    return "missing";
  }
};

const PATH = { type: "string", description: "Path inside the folder." };
const FOLDER = {
  type: "string",
  description: "A folder inside the root. Omit for the root.",
};

export const makeListFilesTool = (config: ResolvedFilesConfig): ToolEntry =>
  readEntry({
    name: "listFiles",
    description:
      "List the files in the folder, or in one folder inside it, with every subfolder.",
    inputSchema: argumentsSchema({
      type: "object",
      properties: { path: FOLDER },
      additionalProperties: false,
    }),
    execute: async (input, signal) => {
      if (stopped(signal)) return STOPPED;
      const at = await place(config, input.path, "path", ".");
      if (typeof at === "string") return at;
      const name = shown(config.root, at.full);
      const kind = await kindOf(at.full);
      if (kind === "missing") return NOT_FOUND(name);
      if (kind !== "folder") return NOT_A_FOLDER(name);
      const { files, more } = await walk(
        at.full,
        config,
        config.maxItems,
        signal,
      );
      if (stopped(signal)) return STOPPED;
      if (files.length === 0) return `"${name}" has no files`;
      const listed = files.map((file) => shown(config.root, file)).join("\n");
      const tail = more ? `\n…[more than ${config.maxItems} files]` : "";
      return cutToFit(listed + tail, config.maxChars);
    },
  });

export const makeReadFileTool = (config: ResolvedFilesConfig): ToolEntry =>
  readEntry({
    name: "readFile",
    description:
      "Read a text file in the folder. Long files are cut; read on with fromLine.",
    inputSchema: argumentsSchema({
      type: "object",
      properties: {
        path: PATH,
        fromLine: { type: "number", description: "First line, from 1." },
      },
      required: ["path"],
      additionalProperties: false,
    }),
    execute: async (input, signal) => {
      if (stopped(signal)) return STOPPED;
      const at = await place(config, input.path, "path");
      if (typeof at === "string") return at;
      const name = shown(config.root, at.full);
      let size: number;
      try {
        const info = await stat(at.full);
        if (info.isDirectory()) return NOT_A_FILE(name);
        size = info.size;
      } catch {
        return NOT_FOUND(name);
      }
      if (size > config.maxFileBytes)
        return TOO_LARGE(name, size, config.maxFileBytes);
      let text: string;
      try {
        text = await readFile(at.full, { encoding: "utf8", signal });
      } catch (error) {
        return stopped(signal) ? STOPPED : failed(name, error);
      }
      if (looksBinary(text)) return BINARY(name);
      if (text === "") return `"${name}" is empty`;
      const from =
        typeof input.fromLine === "number" && input.fromLine >= 1
          ? Math.floor(input.fromLine)
          : 1;
      const lines = text.split("\n");
      if (from > lines.length)
        return `"${name}" has ${lines.length} lines; there is no line ${from}`;
      const body = lines.slice(from - 1).join("\n");
      if (body.length <= config.maxChars) return body;
      const kept = body.slice(0, config.maxChars);
      const next = from + kept.split("\n").length - 1;
      return `${kept}\n…[cut at line ${next} of ${lines.length}; read on with fromLine ${next}]`;
    },
  });

export const makeSearchFilesTool = (config: ResolvedFilesConfig): ToolEntry =>
  readEntry({
    name: "searchFiles",
    description:
      "Find lines containing some text in the folder's files, ignoring case. Answers file:line: text.",
    inputSchema: argumentsSchema({
      type: "object",
      properties: {
        query: { type: "string", description: "The text to find." },
        path: FOLDER,
      },
      required: ["query"],
      additionalProperties: false,
    }),
    execute: async (input, signal) => {
      if (stopped(signal)) return STOPPED;
      if (typeof input.query !== "string" || input.query.trim() === "")
        return notAString("query");
      const needle = input.query.trim().toLowerCase();
      const at = await place(config, input.path, "path", ".");
      if (typeof at === "string") return at;
      const name = shown(config.root, at.full);
      const kind = await kindOf(at.full);
      if (kind === "missing") return NOT_FOUND(name);
      if (kind !== "folder") return NOT_A_FOLDER(name);
      const { files } = await walk(at.full, config, 10_000, signal);
      const hits: string[] = [];
      let more = false;
      for (const file of files) {
        if (stopped(signal)) return STOPPED;
        if (more) break;
        let text: string;
        try {
          if ((await stat(file)).size > config.maxFileBytes) continue;
          text = await readFile(file, "utf8");
        } catch {
          continue;
        }
        if (looksBinary(text)) continue;
        const lines = text.split("\n");
        for (const [index, line] of lines.entries()) {
          if (!line.toLowerCase().includes(needle)) continue;
          if (hits.length >= config.maxItems) {
            more = true;
            break;
          }
          hits.push(
            `${shown(config.root, file)}:${index + 1}: ${shorten(line.trim(), MAX_LINE_CHARS)}`,
          );
        }
      }
      if (hits.length === 0)
        return `no line in "${name}" contains "${shorten(input.query.trim(), 80)}"`;
      const tail = more ? `\n…[more than ${config.maxItems} matches]` : "";
      return cutToFit(hits.join("\n") + tail, config.maxChars);
    },
  });

export const makeWriteFileTool = (config: ResolvedFilesConfig): ToolEntry =>
  writeEntry({
    name: "writeFile",
    description:
      "Changes files: write a text file in the folder, making folders as needed.",
    inputSchema: argumentsSchema({
      type: "object",
      properties: {
        path: PATH,
        content: { type: "string", description: "The text." },
        mode: {
          type: "string",
          enum: ["write", "append"],
          description: "append adds to the end; default write.",
        },
      },
      required: ["path", "content"],
      additionalProperties: false,
    }),
    execute: async (input, signal) => {
      if (stopped(signal)) return STOPPED;
      if (typeof input.content !== "string") return notAString("content");
      const at = await place(config, input.path, "path");
      if (typeof at === "string") return at;
      const name = shown(config.root, at.full);
      if ((await kindOf(at.full)) === "folder") return NOT_A_FILE(name);
      const mode = input.mode === "append" ? "append" : "write";
      const content = input.content;
      if (config.confirm !== undefined) {
        let allowed: boolean;
        try {
          allowed = await config.confirm({
            path: name,
            mode,
            chars: content.length,
          });
        } catch {
          allowed = false;
        }
        if (!allowed) return DECLINED(name);
      }
      if (stopped(signal)) return STOPPED;
      try {
        await mkdir(dirname(at.full), { recursive: true });
        if (mode === "append") await appendFile(at.full, content, "utf8");
        else await writeFile(at.full, content, { encoding: "utf8", signal });
      } catch (error) {
        return stopped(signal) ? STOPPED : failed(name, error);
      }
      return `${mode === "append" ? "appended" : "wrote"} ${content.length} characters to "${name}"`;
    },
  });
