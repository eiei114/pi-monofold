export const DEFAULT_PREVIEW_LINES = 20;
export const DEFAULT_PREVIEW_CHARS = 2_000;

/** Leading bytes sniffed to decide whether a file is text before it is decoded. */
export const BINARY_SNIFF_BYTES = 8_192;

/** Share of non-text bytes in the sniffed prefix that makes a file binary. */
const BINARY_NON_TEXT_RATIO = 0.3;

/** Shown instead of a preview when the sniffed prefix is not text. */
export const BINARY_FILE_NOTICE = "Binary file: content is not text, so no preview or full body is returned.";

// Tab, LF, FF and CR are ordinary text whitespace; every other control byte is not.
const TEXT_CONTROL_BYTES = new Set([0x09, 0x0a, 0x0c, 0x0d]);

export type FileReadOptions = {
  includeContent?: boolean;
  maxChars?: number;
  head?: number;
  tail?: number;
};

export type FileReadFileStat = {
  size: number;
  mtime: Date;
};

export type FileReadDetails = {
  byteSize: number;
  characterCount: number;
  lineCount: number;
  modifiedTime: string;
  truncated: boolean;
  previewLineCount: number;
  previewCharacterCount: number;
  includeContent: boolean;
  /** Set when the leading bytes are not text; the preview body is then withheld. */
  binary?: boolean;
  maxChars?: number;
  head?: number;
  tail?: number;
};

export type FileReadResponse = {
  text: string;
  details: FileReadDetails;
};

export function assertPositiveInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

/**
 * Decide whether a leading byte sample is text.
 *
 * A NUL byte is binary on its own. Otherwise control bytes and bytes that do not
 * decode as UTF-8 (each reported as one U+FFFD) are counted, and a sample above
 * {@link BINARY_NON_TEXT_RATIO} non-text is binary. Valid UTF-8 text, including
 * CJK and emoji, never counts a byte.
 *
 * @param sample - At most {@link BINARY_SNIFF_BYTES} leading bytes of the file.
 */
export function looksBinary(sample: Uint8Array): boolean {
  if (sample.length === 0) return false;
  let nonTextBytes = 0;
  for (const byte of sample) {
    if (byte === 0x00) return true;
    if (byte >= 0x20 && byte !== 0x7f) continue;
    if (TEXT_CONTROL_BYTES.has(byte)) continue;
    nonTextBytes += 1;
  }
  const decoded = new TextDecoder().decode(sample);
  for (let index = 0; index < decoded.length; index += 1) {
    if (decoded.charCodeAt(index) === 0xfffd) nonTextBytes += 1;
  }
  return nonTextBytes / sample.length > BINARY_NON_TEXT_RATIO;
}

function splitLines(content: string): string[] {
  if (content.length === 0) {
    return [""];
  }
  const normalized = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  if (lines.at(-1) === "" && (content.endsWith("\n") || content.endsWith("\r"))) {
    lines.pop();
  }
  return lines.length === 0 ? [""] : lines;
}

function takeHeadLines(lines: string[], count: number): string[] {
  return lines.slice(0, count);
}

function takeTailLines(lines: string[], count: number): string[] {
  if (count >= lines.length) {
    return lines;
  }
  return lines.slice(lines.length - count);
}

function truncateChars(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  const before = text.charCodeAt(maxChars - 1);
  const after = text.charCodeAt(maxChars);
  // Keep the UTF-16 budget, but never cut between a high and low surrogate.
  const splitsPair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
  return { text: text.slice(0, splitsPair ? maxChars - 1 : maxChars), truncated: true };
}

function widerRangeAdvice(details: FileReadDetails): string {
  const lineWindowUsed = details.head !== undefined || details.tail !== undefined;
  if (!lineWindowUsed) {
    return "use head, tail, and/or maxChars for a larger bounded range";
  }
  if (details.maxChars !== undefined) {
    return "use a larger maxChars for a wider bounded range";
  }
  if (details.includeContent) {
    // A line window ignores includeContent, so only head/tail can widen it.
    return "use a larger head and/or tail for a wider bounded range";
  }
  return "";
}

function nextStepHint(details: FileReadDetails): string {
  const advice = [
    details.includeContent ? "" : "Pass includeContent: true for full content",
    widerRangeAdvice(details),
  ]
    .filter((part) => part.length > 0)
    .join(", or ");
  return `${advice.charAt(0).toUpperCase()}${advice.slice(1)}.`;
}

export function truncationHint(details: FileReadDetails): string {
  const parts: string[] = [];
  if (details.truncated) {
    parts.push(
      `Showing ${details.previewLineCount} of ${details.lineCount} lines and ${details.previewCharacterCount} of ${details.characterCount} characters.`,
    );
  }
  // Name only the options this caller has not used yet.
  parts.push(nextStepHint(details));
  return parts.join(" ");
}

function buildHeadTailPreview(
  lines: string[],
  head: number | undefined,
  tail: number | undefined,
): { text: string; omissionLineIndex?: number } {
  const headCount = head ?? 0;
  const tailCount = tail ?? 0;
  if (headCount > 0 && tailCount > 0) {
    const headLines = takeHeadLines(lines, headCount);
    const tailLines = takeTailLines(lines, tailCount);
    if (headCount + tailCount >= lines.length) {
      return { text: lines.join("\n") };
    }
    const omitted = lines.length - headLines.length - tailLines.length;
    return {
      text: [...headLines, `... [${omitted} line${omitted === 1 ? "" : "s"} omitted] ...`, ...tailLines].join("\n"),
      omissionLineIndex: headLines.length,
    };
  }
  if (headCount > 0) {
    return { text: takeHeadLines(lines, headCount).join("\n") };
  }
  if (tailCount > 0) {
    return { text: takeTailLines(lines, tailCount).join("\n") };
  }
  return { text: takeHeadLines(lines, DEFAULT_PREVIEW_LINES).join("\n") };
}

function resolveExplicitLimits(options: FileReadOptions): {
  includeContent: boolean;
  maxChars?: number;
  head?: number;
  tail?: number;
} {
  const includeContent = options.includeContent === true;
  const maxChars = options.maxChars === undefined ? undefined : assertPositiveInt(options.maxChars, "maxChars");
  const head = options.head === undefined ? undefined : assertPositiveInt(options.head, "head");
  const tail = options.tail === undefined ? undefined : assertPositiveInt(options.tail, "tail");
  return { includeContent, maxChars, head, tail };
}

export function buildFileReadResponse(
  content: string,
  options: FileReadOptions,
  fileStat: FileReadFileStat,
  context: { relativePath: string },
): FileReadResponse {
  const limits = resolveExplicitLimits(options);
  const lines = splitLines(content);
  const lineCount = lines.length;
  const characterCount = content.length;

  let previewText: string;
  let truncated: boolean;
  let previewLineCount: number;
  let previewCharacterCount: number;

  if (limits.includeContent && limits.maxChars === undefined && limits.head === undefined && limits.tail === undefined) {
    previewText = content;
    truncated = false;
    previewLineCount = lineCount;
    previewCharacterCount = characterCount;
  } else if (limits.head !== undefined || limits.tail !== undefined) {
    const headCount = limits.head ?? 0;
    const tailCount = limits.tail ?? 0;
    const preview = buildHeadTailPreview(lines, limits.head, limits.tail);
    const maxChars = limits.maxChars ?? Number.POSITIVE_INFINITY;
    const charResult = truncateChars(preview.text, maxChars);
    previewText = charResult.text;
    const linesFullyShown =
      headCount + tailCount >= lineCount ||
      (headCount > 0 && tailCount === 0 && headCount >= lineCount) ||
      (tailCount > 0 && headCount === 0 && tailCount >= lineCount);
    truncated = charResult.truncated || !linesFullyShown;
    previewLineCount = previewText === "" ? 0 : previewText.split("\n").length;
    if (preview.omissionLineIndex !== undefined) {
      // A clipped separator does not show the next nonempty source line.
      if (charResult.truncated && previewText.endsWith("\n") && preview.text[previewText.length] !== "\n") {
        previewLineCount--;
      }
      if (previewLineCount > preview.omissionLineIndex) {
        previewLineCount--;
      }
    }
    previewCharacterCount = previewText.length;
  } else if (limits.maxChars !== undefined) {
    const charResult = truncateChars(content, limits.maxChars);
    previewText = charResult.text;
    truncated = charResult.truncated || previewText.length < content.length;
    previewLineCount = previewText === "" ? 0 : splitLines(previewText).length;
    previewCharacterCount = previewText.length;
  } else {
    const defaultLines = takeHeadLines(lines, DEFAULT_PREVIEW_LINES);
    previewText = defaultLines.join("\n");
    const charResult = truncateChars(previewText, DEFAULT_PREVIEW_CHARS);
    previewText = charResult.text;
    truncated = charResult.truncated || defaultLines.length < lines.length;
    // Join/split is not reversible when the last included line is empty: the trailing
    // "\n" would make splitLines drop that real line. Only re-split when the clip is
    // the reason the text is shorter, which is the case that used to count a phantom line.
    previewLineCount =
      previewText === "" ? 0 : charResult.truncated ? splitLines(previewText).length : defaultLines.length;
    previewCharacterCount = previewText.length;
  }

  const details: FileReadDetails = {
    byteSize: fileStat.size,
    characterCount,
    lineCount,
    modifiedTime: fileStat.mtime.toISOString(),
    truncated,
    previewLineCount,
    previewCharacterCount,
    includeContent: limits.includeContent,
    ...(limits.maxChars === undefined ? {} : { maxChars: limits.maxChars }),
    ...(limits.head === undefined ? {} : { head: limits.head }),
    ...(limits.tail === undefined ? {} : { tail: limits.tail }),
  };

  const metadataLines = [
    `Path: ${context.relativePath}`,
    `Byte size: ${details.byteSize}`,
    `Characters: ${details.characterCount}`,
    `Lines: ${details.lineCount}`,
    `Modified: ${details.modifiedTime}`,
  ];

  const sections = [metadataLines.join("\n")];
  if (previewText.length > 0) {
    sections.push("", "--- preview ---", previewText);
  }
  if (truncated) {
    sections.push("", `[truncated] ${truncationHint(details)}`);
  }

  return {
    text: sections.join("\n"),
    details,
  };
}

/**
 * Build the metadata-only response for a file whose leading bytes are not text.
 *
 * Nothing is decoded, so no preview body, no character or line counts and no
 * wider-range hint are returned: `includeContent`, `head`, `tail` and `maxChars`
 * cannot make a binary file readable as text.
 *
 * @param options - The read options this call was made with, echoed into `details`.
 * @param fileStat - Size and modification time of the binary file.
 * @param context - Workspace-relative path shown to the caller.
 */
export function buildBinaryFileReadResponse(
  options: FileReadOptions,
  fileStat: FileReadFileStat,
  context: { relativePath: string },
): FileReadResponse {
  const limits = resolveExplicitLimits(options);
  const details: FileReadDetails = {
    byteSize: fileStat.size,
    characterCount: 0,
    lineCount: 0,
    modifiedTime: fileStat.mtime.toISOString(),
    truncated: false,
    previewLineCount: 0,
    previewCharacterCount: 0,
    includeContent: limits.includeContent,
    binary: true,
    ...(limits.maxChars === undefined ? {} : { maxChars: limits.maxChars }),
    ...(limits.head === undefined ? {} : { head: limits.head }),
    ...(limits.tail === undefined ? {} : { tail: limits.tail }),
  };

  const metadataLines = [
    `Path: ${context.relativePath}`,
    `Byte size: ${details.byteSize}`,
    `Modified: ${details.modifiedTime}`,
  ];

  return {
    text: [...metadataLines, "", BINARY_FILE_NOTICE].join("\n"),
    details,
  };
}
