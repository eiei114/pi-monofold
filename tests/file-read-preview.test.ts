import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BINARY_FILE_NOTICE,
  DEFAULT_PREVIEW_CHARS,
  DEFAULT_PREVIEW_LINES,
  buildBinaryFileReadResponse,
  buildFileReadResponse,
  looksBinary,
  truncationHint,
  type FileReadDetails,
} from "../file-read-preview.js";

const stat = { size: 100, mtime: new Date("2026-06-01T12:00:00.000Z") };

describe("buildFileReadResponse", () => {
  it("returns full content for small files within default preview bounds", () => {
    const content = "line one\nline two\n";
    const result = buildFileReadResponse(content, {}, stat, { relativePath: "small.txt" });

    assert.equal(result.details.truncated, false);
    assert.equal(result.details.characterCount, content.length);
    assert.equal(result.details.lineCount, 2);
    assert.match(result.text, /line one/);
    assert.match(result.text, /line two/);
    assert.doesNotMatch(result.text, /\[truncated\]/);
  });

  it("truncates large files by default with metadata and hint", () => {
    const lines = Array.from({ length: DEFAULT_PREVIEW_LINES + 10 }, (_, index) => `line ${index + 1}`);
    const content = `${lines.join("\n")}\n`;
    const result = buildFileReadResponse(content, {}, stat, { relativePath: "large.txt" });

    assert.equal(result.details.truncated, true);
    assert.equal(result.details.previewLineCount, DEFAULT_PREVIEW_LINES);
    assert.ok(result.details.previewCharacterCount <= DEFAULT_PREVIEW_CHARS);
    assert.match(result.text, /line 1\n/);
    assert.match(result.text, /\[truncated\]/);
    assert.match(result.text, new RegExp(truncationHint(result.details).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(result.text, /line 30/);
  });

  it("returns full content when includeContent is true", () => {
    const lines = Array.from({ length: 50 }, (_, index) => `line ${index + 1}`);
    const content = `${lines.join("\n")}\n`;
    const result = buildFileReadResponse(content, { includeContent: true }, stat, {
      relativePath: "large.txt",
    });

    assert.equal(result.details.truncated, false);
    assert.equal(result.details.includeContent, true);
    assert.match(result.text, /line 50/);
    assert.doesNotMatch(result.text, /\[truncated\]/);
  });

  it("honors maxChars opt-in", () => {
    const content = "abcdefghij";
    const result = buildFileReadResponse(content, { maxChars: 4 }, stat, { relativePath: "chars.txt" });

    assert.equal(result.details.truncated, true);
    assert.equal(result.details.maxChars, 4);
    assert.equal(result.details.previewCharacterCount, 4);
    assert.match(result.text, /abcd/);
    assert.doesNotMatch(result.text, /efgh/);
  });

  for (const [name, newline] of [["CR", "\r"], ["LF", "\n"], ["CRLF", "\r\n"]] as const) {
    it(`counts ${name} lines without changing preview text when only maxChars is set`, () => {
      const content = ["first", "second", "third"].join(newline);
      const preview = `first${newline}sec`;
      const result = buildFileReadResponse(content, { maxChars: preview.length }, stat, {
        relativePath: "chars.txt",
      });

      assert.equal(result.details.lineCount, 3);
      assert.equal(result.details.previewLineCount, 2);
      assert.equal(result.details.truncated, true);
      assert.ok(result.text.includes(`\n--- preview ---\n${preview}\n\n[truncated] Showing 2 of 3 lines`));
    });
  }

  it("backs off when an emoji straddles maxChars", () => {
    const result = buildFileReadResponse("a😀b", { maxChars: 2 }, stat, { relativePath: "emoji.txt" });

    assert.equal(result.details.truncated, true);
    assert.equal(result.details.previewCharacterCount, 1);
    assert.match(result.text, /\n--- preview ---\na\n\n\[truncated\]/);
  });

  it("keeps an emoji that fits exactly at the truncation boundary", () => {
    const result = buildFileReadResponse("a😀b", { maxChars: 3 }, stat, { relativePath: "emoji.txt" });

    assert.equal(result.details.truncated, true);
    assert.equal(result.details.previewCharacterCount, 3);
    assert.match(result.text, /\n--- preview ---\na😀\n\n\[truncated\]/);
  });

  it("does not report truncation when content ending in an emoji fits exactly", () => {
    const result = buildFileReadResponse("a😀", { maxChars: 3 }, stat, { relativePath: "emoji.txt" });

    assert.equal(result.details.truncated, false);
    assert.equal(result.details.previewCharacterCount, 3);
    assert.ok(result.text.endsWith("\n--- preview ---\na😀"));
  });

  it("honors head and tail opt-in", () => {
    const content = "a\nb\nc\nd\ne\n";
    const result = buildFileReadResponse(content, { head: 2, tail: 2 }, stat, {
      relativePath: "head-tail.txt",
    });

    assert.equal(result.details.truncated, true);
    assert.match(result.text, /\na\n/);
    assert.match(result.text, /omitted/);
    assert.match(result.text, /\nd\n/);
    assert.match(result.text, /\ne/);
    assert.doesNotMatch(result.text, /\nc\n/);
  });

  it("excludes the omission marker from the displayed source line count", () => {
    const preview = "a\n... [1 line omitted] ...\nc";
    const result = buildFileReadResponse("a\nb\nc", { head: 1, tail: 1 }, stat, { relativePath: "three.txt" });

    assert.equal(result.details.truncated, true);
    assert.equal(result.details.previewLineCount, 2);
    assert.equal(result.details.previewCharacterCount, preview.length);
    assert.ok(result.text.includes(`\n--- preview ---\n${preview}\n\n[truncated] Showing 2 of 3 lines`));
  });

  it("does not count clipped marker text or a separator before unseen tail text", () => {
    const content = "a\nb\ncat";
    for (const [preview, count] of [
      ["a", 1],
      ["a\n... [1", 1],
      ["a\n... [1 line omitted] ...\n", 1],
      ["a\n... [1 line omitted] ...\nc", 2],
    ] as const) {
      const result = buildFileReadResponse(content, { head: 1, tail: 1, maxChars: preview.length }, stat, {
        relativePath: "capped.txt",
      });

      assert.equal(result.details.truncated, true);
      assert.equal(result.details.previewLineCount, count, JSON.stringify(preview));
      assert.equal(result.details.previewCharacterCount, preview.length);
      assert.ok(result.text.includes(`\n--- preview ---\n${preview}\n\n[truncated] Showing ${count} of 3 lines`));
    }
  });

  it("counts every source line when head and tail cover the full file", () => {
    const content = "a\n... [1 line omitted] ...\nc";
    const result = buildFileReadResponse(content, { head: 2, tail: 2 }, stat, { relativePath: "full.txt" });

    assert.equal(result.details.truncated, false);
    assert.equal(result.details.previewLineCount, 3);
    assert.equal(result.details.previewCharacterCount, content.length);
    assert.ok(result.text.endsWith(`\n--- preview ---\n${content}`));
  });

  it("does not re-suggest includeContent when a maxChars cap clipped the full-content read", () => {
    const content = "line\n".repeat(500);
    const result = buildFileReadResponse(content, { includeContent: true, maxChars: 50 }, stat, {
      relativePath: "capped.txt",
    });

    assert.equal(result.details.truncated, true);
    assert.equal(result.details.includeContent, true);
    assert.equal(result.details.maxChars, 50);
    assert.equal(result.details.previewLineCount, 10);
    assert.equal(result.details.previewCharacterCount, 50);
    // The cap clips the full body, so neither a line window nor the 20-line default preview applies.
    assert.ok(result.text.includes(`\n--- preview ---\n${content.slice(0, 50)}\n\n[truncated]`));
    assert.ok(
      result.text.endsWith(
        "[truncated] Showing 10 of 500 lines and 50 of 2500 characters." +
          " Use head, tail, and/or maxChars for a larger bounded range.",
      ),
    );
    assert.doesNotMatch(result.text, /includeContent/);
    assert.match(result.text, /maxChars/);
  });

  it("restores the full body when includeContent pairs with a maxChars at or above the file size", () => {
    const content = `${Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n")}\n`;
    for (const maxChars of [content.length, content.length + 100]) {
      const result = buildFileReadResponse(content, { includeContent: true, maxChars }, stat, {
        relativePath: "large.txt",
      });

      assert.equal(result.details.truncated, false, String(maxChars));
      assert.equal(result.details.includeContent, true);
      assert.equal(result.details.maxChars, maxChars);
      assert.equal(result.details.previewLineCount, 40, String(maxChars));
      assert.equal(result.details.previewCharacterCount, content.length, String(maxChars));
      assert.ok(result.text.endsWith(`\n--- preview ---\n${content}`), String(maxChars));
      assert.doesNotMatch(result.text, /\[truncated\]/);
    }
  });

  it("keeps the head/tail branch when includeContent is combined with a line window", () => {
    const content = "a\nb\nc\nd\ne\n";
    const preview = "a\n... [3 lines omitted] ...\ne";
    const shown = `Showing 2 of 5 lines and ${preview.length} of ${content.length} characters.`;
    const result = buildFileReadResponse(content, { includeContent: true, head: 1, tail: 1 }, stat, {
      relativePath: "head-tail.txt",
    });

    assert.equal(result.details.includeContent, true);
    assert.equal(result.details.head, 1);
    assert.equal(result.details.tail, 1);
    assert.equal(result.details.truncated, true);
    assert.equal(result.details.previewLineCount, 2);
    assert.equal(result.details.previewCharacterCount, preview.length);
    assert.ok(
      result.text.endsWith(
        `\n--- preview ---\n${preview}\n\n[truncated] ${shown}` +
          " Use a larger head and/or tail for a wider bounded range.",
      ),
    );
    assert.doesNotMatch(result.text, /includeContent/);
  });

  it("keeps the shipped hint wording for a default preview read", () => {
    const content = `${Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n")}\n`;
    const result = buildFileReadResponse(content, {}, stat, { relativePath: "large.txt" });

    assert.equal(result.details.truncated, true);
    assert.ok(
      result.text.endsWith(
        "[truncated] Showing 20 of 30 lines and 150 of 231 characters." +
          " Pass includeContent: true for full content, or use head, tail, and/or maxChars for a larger bounded range.",
      ),
    );
  });

  it("counts an empty last preview line of a clipped default preview instead of dropping it", () => {
    const lines = Array.from({ length: 60 }, (_, index) =>
      index === 19 ? "" : `line ${index + 1} ${"p".repeat(6)}`,
    );
    const result = buildFileReadResponse(lines.join("\n"), {}, stat, { relativePath: "empty-line.txt" });

    assert.equal(result.details.truncated, true);
    assert.equal(result.details.lineCount, 60);
    assert.equal(result.details.previewLineCount, 20);
    assert.ok(
      result.text.endsWith(
        "[truncated] Showing 20 of 60 lines and 276 of 876 characters." +
          " Pass includeContent: true for full content, or use head, tail, and/or maxChars for a larger bounded range.",
      ),
    );
  });

  it("keeps the real line count when the default preview is not clipped", () => {
    const trailingEmptyLine = `${Array.from({ length: 19 }, (_, index) => `line ${index + 1}`).join("\n")}\n\n`;
    const trailingResult = buildFileReadResponse(trailingEmptyLine, {}, stat, { relativePath: "trailing.txt" });

    assert.equal(trailingResult.details.truncated, false);
    assert.equal(trailingResult.details.lineCount, 20);
    assert.equal(trailingResult.details.previewLineCount, 20);

    const singleBlank = buildFileReadResponse("a\n\n", {}, stat, { relativePath: "blank.txt" });

    assert.equal(singleBlank.details.truncated, false);
    assert.equal(singleBlank.details.lineCount, 2);
    assert.equal(singleBlank.details.previewLineCount, 2);
  });

  for (const [name, newline] of [["CR", "\r"], ["LF", "\n"], ["CRLF", "\r\n"]] as const) {
    it(`does not count a phantom ${name} line when the maxChars cut lands on the newline`, () => {
      const content = ["first", "second", "third"].join(newline);
      const result = buildFileReadResponse(content, { maxChars: `first${newline}`.length }, stat, {
        relativePath: "chars.txt",
      });

      assert.equal(result.details.truncated, true);
      assert.equal(result.details.lineCount, 3);
      assert.equal(result.details.previewLineCount, 1);
      assert.equal(result.details.previewCharacterCount, `first${newline}`.length);
    });

    it(`does not count a phantom ${name} line when the default preview clip lands on a newline`, () => {
      // 124-character lines make the 2,000-character clip stop exactly after 16 newlines.
      const content = `${Array.from({ length: 60 }, () => "x".repeat(124)).join(newline)}${newline}`;
      const result = buildFileReadResponse(content, {}, stat, { relativePath: "wide.txt" });

      assert.equal(result.details.truncated, true);
      assert.equal(result.details.lineCount, 60);
      assert.equal(result.details.previewLineCount, 16);
      assert.equal(result.details.previewCharacterCount, DEFAULT_PREVIEW_CHARS);
    });
  }
});

describe("truncationHint", () => {
  const details: FileReadDetails = {
    byteSize: 100,
    characterCount: 100,
    lineCount: 10,
    modifiedTime: "2026-06-01T12:00:00.000Z",
    truncated: true,
    previewLineCount: 2,
    previewCharacterCount: 20,
    includeContent: false,
  };
  const shown = "Showing 2 of 10 lines and 20 of 100 characters.";

  it("names every unused option for the shapes that still have one", () => {
    for (const [options, advice] of [
      [{}, "Pass includeContent: true for full content, or use head, tail, and/or maxChars for a larger bounded range."],
      [
        { maxChars: 20 },
        "Pass includeContent: true for full content, or use head, tail, and/or maxChars for a larger bounded range.",
      ],
      [{ includeContent: true, maxChars: 20 }, "Use head, tail, and/or maxChars for a larger bounded range."],
      [{ head: 1, tail: 1 }, "Pass includeContent: true for full content."],
      [
        { head: 1, tail: 1, maxChars: 20 },
        "Pass includeContent: true for full content, or use a larger maxChars for a wider bounded range.",
      ],
      [{ includeContent: true, head: 1, tail: 1 }, "Use a larger head and/or tail for a wider bounded range."],
      [
        { includeContent: true, head: 1, tail: 1, maxChars: 20 },
        "Use a larger maxChars for a wider bounded range.",
      ],
    ] as const) {
      assert.equal(truncationHint({ ...details, ...options }), `${shown} ${advice}`, JSON.stringify(options));
    }
  });

  it("never repeats a flag the caller already passed", () => {
    assert.doesNotMatch(truncationHint({ ...details, includeContent: true, maxChars: 20 }), /includeContent/);
    assert.doesNotMatch(truncationHint({ ...details, head: 1, tail: 1 }), /head|tail/);
  });
});

describe("looksBinary", () => {
  it("flags a sample containing a NUL byte as binary", () => {
    assert.equal(looksBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])), true);
  });

  it("flags a high ratio of non-text bytes without a NUL byte as binary", () => {
    assert.equal(looksBinary(Buffer.alloc(64, 0x80)), true);
  });

  it("keeps valid UTF-8 text with CJK and emoji as text", () => {
    assert.equal(looksBinary(Buffer.from("中文ノート\nemoji 😀🚀\n", "utf8")), false);
    assert.equal(looksBinary(Buffer.from("plain ascii\twith\r\nwhitespace\n", "utf8")), false);
  });

  it("keeps a long text file with a single stray invalid byte as text", () => {
    const sample = Buffer.concat([Buffer.from("a".repeat(1_000), "utf8"), Buffer.from([0xff])]);
    assert.equal(looksBinary(sample), false);
  });

  it("treats an empty sample as text so an empty file keeps its preview response", () => {
    assert.equal(looksBinary(Buffer.alloc(0)), false);
  });
});

describe("buildBinaryFileReadResponse", () => {
  it("returns metadata plus the binary notice without a preview body or hint", () => {
    const result = buildBinaryFileReadResponse({}, stat, { relativePath: "assets/logo.png" });

    assert.equal(result.details.binary, true);
    assert.equal(result.details.truncated, false);
    assert.equal(result.details.byteSize, 100);
    assert.equal(result.details.previewLineCount, 0);
    assert.equal(result.details.previewCharacterCount, 0);
    assert.equal(
      result.text,
      [
        "Path: assets/logo.png",
        "Byte size: 100",
        `Modified: ${stat.mtime.toISOString()}`,
        "",
        BINARY_FILE_NOTICE,
      ].join("\n"),
    );
    assert.doesNotMatch(result.text, /--- preview ---/);
    assert.doesNotMatch(result.text, /\[truncated\]/);
    assert.doesNotMatch(result.text, /includeContent|head|tail|maxChars|larger bounded range/);
  });

  it("reports the same notice when includeContent, head, tail and maxChars were requested", () => {
    const plain = buildBinaryFileReadResponse({}, stat, { relativePath: "assets/logo.png" });
    const full = buildBinaryFileReadResponse({ includeContent: true, head: 5, tail: 5, maxChars: 40 }, stat, {
      relativePath: "assets/logo.png",
    });

    assert.equal(full.details.binary, true);
    assert.equal(full.details.truncated, false);
    assert.equal(full.details.includeContent, true);
    assert.equal(full.details.head, 5);
    assert.equal(full.details.tail, 5);
    assert.equal(full.details.maxChars, 40);
    assert.equal(full.text, plain.text);
  });
});
