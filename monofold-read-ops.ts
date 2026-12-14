import { open, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  BINARY_SNIFF_BYTES,
  buildBinaryFileReadResponse,
  buildFileReadResponse,
  looksBinary,
  type FileReadOptions,
} from "./file-read-preview.js";
import {
  capSearchOutput,
  capTreeLines,
  resolveSearchCaps,
  resolveTreeCaps,
  type SearchCapResult,
  type TreeCapResult,
} from "./read-caps.js";

export type ShallowTreeBudget = {
  remaining: number;
  truncated: boolean;
};

export type MonofoldFileReadResult = {
  text: string;
  details: ReturnType<typeof buildFileReadResponse>["details"];
};

export type RunCommandFn = (
  command: string,
  args: string[],
  options?: {
    cwd?: string;
    timeout?: number;
    signal?: AbortSignal;
    allowExitCodes?: Array<number | string>;
  },
) => Promise<{ stdout: string; stderr: string; exitCode: number | string | null | undefined }>;

/** Maximum depth allowed for {@link buildMonofoldTree} and shallow tree walks. */
export const MAX_TREE_DEPTH = 5;

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, "/");
}

export async function shallowTree(
  root: string,
  depth: number,
  prefix = "",
  budget?: ShallowTreeBudget,
): Promise<string[]> {
  if (depth < 0) return [];
  const entries = await readdir(path.join(root, prefix), { withFileTypes: true });
  const lines: string[] = [];
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    // An exhausted budget is only truncation if this eligible entry cannot fit.
    if (budget && budget.remaining <= 0) {
      budget.truncated = true;
      break;
    }
    const rel = normalizeSlashes(path.join(prefix, entry.name));
    lines.push(entry.isDirectory() ? `${rel}/` : rel);
    if (budget) budget.remaining -= 1;
    if (entry.isDirectory() && depth > 0) {
      const childLines = await shallowTree(root, depth - 1, rel, budget);
      for (const childLine of childLines) {
        lines.push(childLine);
      }
    }
  }
  return lines;
}

/**
 * Read at most {@link BINARY_SNIFF_BYTES} leading bytes of a file.
 *
 * Detection must never scan a whole file, so the sniff is bounded by the prefix
 * length rather than by the file size.
 */
async function readLeadingBytes(absolutePath: string): Promise<Buffer> {
  const handle = await open(absolutePath, "r");
  try {
    const sample = Buffer.alloc(BINARY_SNIFF_BYTES);
    const { bytesRead } = await handle.read(sample, 0, BINARY_SNIFF_BYTES, 0);
    return sample.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function readMonofoldFile(
  absolutePath: string,
  relativePath: string,
  options: FileReadOptions = {},
): Promise<MonofoldFileReadResult> {
  const [leadingBytes, fileStat] = await Promise.all([readLeadingBytes(absolutePath), stat(absolutePath)]);
  const statInfo = { size: fileStat.size, mtime: fileStat.mtime };
  // A binary file is never decoded: even includeContent must not push mojibake into the transcript.
  if (looksBinary(leadingBytes)) {
    const binary = buildBinaryFileReadResponse(options, statInfo, { relativePath });
    return { text: binary.text, details: binary.details };
  }
  const content = await readFile(absolutePath, "utf8");
  const preview = buildFileReadResponse(content, options, statInfo, { relativePath });
  return { text: preview.text, details: preview.details };
}

/**
 * Build a bounded directory tree for a workspace root.
 *
 * @param root - Absolute path to the workspace root.
 * @param depth - Requested traversal depth; clamped to [0, {@link MAX_TREE_DEPTH}].
 * @param options - Optional caps such as `maxEntries`.
 */
export async function buildMonofoldTree(
  root: string,
  depth: number,
  options?: { maxEntries?: number },
): Promise<TreeCapResult> {
  const treeDepth = Math.max(0, Math.min(MAX_TREE_DEPTH, depth));
  const treeCaps = resolveTreeCaps({ maxEntries: options?.maxEntries });
  const treeBudget: ShallowTreeBudget = { remaining: treeCaps.maxEntries, truncated: false };
  const rawLines = await shallowTree(root, treeDepth, "", treeBudget);
  return capTreeLines(rawLines, treeCaps, treeBudget.truncated);
}

/** Bound for the ripgrep stderr excerpt quoted in a search failure message. */
const SEARCH_FAILURE_STDERR_CHARS = 200;

function firstNonEmptyLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

/**
 * Build a bounded failure message for a ripgrep run that did not exit 0 or 1.
 *
 * rg echoes paths in some diagnostics, so any occurrence of the absolute search root is
 * rewritten to its workspace-relative form: the message never names the resolved path.
 */
function searchFailureMessage(exitCode: number | string | null | undefined, stderr: string, cwd: string): string {
  const roots = [...new Set([cwd, normalizeSlashes(cwd)])].filter((root) => root.length > 0);
  const detail = roots.reduce((text, root) => text.split(root).join("."), firstNonEmptyLine(stderr));
  const bounded =
    detail.length > SEARCH_FAILURE_STDERR_CHARS ? `${detail.slice(0, SEARCH_FAILURE_STDERR_CHARS)}…` : detail;
  const code = exitCode === null || exitCode === undefined || exitCode === "" ? "unknown" : String(exitCode);
  return bounded ? `rg search failed (exit ${code}): ${bounded}` : `rg search failed (exit ${code})`;
}

export async function runMonofoldSearch(
  runCommand: RunCommandFn,
  cwd: string,
  query: string,
  searchPath = ".",
  options?: { signal?: AbortSignal; maxMatches?: number; maxChars?: number },
): Promise<SearchCapResult & { rawOutput: string }> {
  const searchCaps = resolveSearchCaps({ maxMatches: options?.maxMatches, maxChars: options?.maxChars });
  const result = await runCommand(
    "rg",
    [
      "--line-number",
      "--hidden",
      "--glob",
      "!.git/**",
      "--glob",
      "!.github/**",
      // shallowTree skips node_modules at every depth, so search excludes it at every depth too.
      "--glob",
      "!**/node_modules/**",
      "-e",
      query,
      "--",
      searchPath,
    ],
    {
      cwd,
      signal: options?.signal,
      timeout: 10000,
      // rg documents 0 = matches, 1 = no matches, 2 = failure. Exit 2 must resolve here so the
      // failure below is reported as a bounded search error, not the runner's generic rejection.
      allowExitCodes: [0, 1, 2],
    },
  );
  // Anything other than 0 or 1 is a broken pattern, an unreadable path or a missing rg: never a match list.
  if (result.exitCode !== 0 && result.exitCode !== 1) {
    throw new Error(searchFailureMessage(result.exitCode, result.stderr, cwd));
  }
  const rawOutput = result.stdout.trim();
  const capped = capSearchOutput(rawOutput, searchCaps);
  return { ...capped, rawOutput };
}
