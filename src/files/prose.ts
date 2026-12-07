/**
 * The sentences the file tools answer with when they cannot do what was asked.
 * Every mistake reachable from the arguments is one of these; only a bug is a
 * throw.
 */

export const OUTSIDE_ROOT = (path: string): string =>
  `"${path}" is outside the folder these tools may use`;

export const NOT_FOUND = (path: string): string => `there is no "${path}"`;

export const NOT_A_FILE = (path: string): string =>
  `"${path}" is a folder, not a file`;

export const NOT_A_FOLDER = (path: string): string =>
  `"${path}" is a file, not a folder`;

export const TOO_LARGE = (path: string, bytes: number, limit: number): string =>
  `"${path}" is ${bytes} bytes, over the ${limit}-byte limit for reading`;

export const BINARY = (path: string): string => `"${path}" is not a text file`;

export const DECLINED = (path: string): string =>
  `the person declined the write to "${path}"; it is unchanged`;

export const STOPPED = "stopped: the turn was cancelled";

/** An error from the file system, as a sentence with its code. */
export const failed = (path: string, error: unknown): string => {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "error";
  return `could not use "${path}" (${code})`;
};

/**
 * A call rather than a property read: after an `await` the compiler still
 * believes the flag it checked before, and the signal may have fired since.
 */
export const stopped = (signal: AbortSignal): boolean => signal.aborted;
