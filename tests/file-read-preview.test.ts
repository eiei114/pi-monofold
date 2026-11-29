import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PREVIEW_CHARS,
  DEFAULT_PREVIEW_LINES,
  buildFileReadResponse,
  truncationHint,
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
});
