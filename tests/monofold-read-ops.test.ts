import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import piMultiWorkspace from "../index.js";
import { BINARY_FILE_NOTICE, BINARY_SNIFF_BYTES, DEFAULT_PREVIEW_LINES } from "../file-read-preview.js";
import { DEFAULT_MAX_ENTRIES, DEFAULT_MAX_MATCHES } from "../read-caps.js";
import { buildMonofoldTree, MAX_TREE_DEPTH, readMonofoldFile, runMonofoldSearch } from "../monofold-read-ops.js";

describe("readMonofoldFile", () => {
  it("matches monofold_read safe preview defaults for large files", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-"));
    try {
      const filePath = path.join(dir, "large.txt");
      const lines = Array.from({ length: DEFAULT_PREVIEW_LINES + 10 }, (_, index) => `line ${index + 1}`);
      await writeFile(filePath, `${lines.join("\n")}\n`, "utf8");

      const result = await readMonofoldFile(filePath, "large.txt");
      assert.equal(result.details.truncated, true);
      assert.match(result.text, /line 1/);
      assert.doesNotMatch(result.text, /line 30/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns full content when includeContent is true", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-"));
    try {
      const filePath = path.join(dir, "full.txt");
      await writeFile(filePath, "alpha\nbeta\n", "utf8");
      const result = await readMonofoldFile(filePath, "full.txt", { includeContent: true });
      assert.equal(result.details.truncated, false);
      assert.match(result.text, /beta/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reports a binary file as metadata only instead of previewing replacement characters", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-"));
    try {
      const filePath = path.join(dir, "logo.png");
      await writeFile(filePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

      const result = await readMonofoldFile(filePath, "logo.png");

      assert.equal(result.details.binary, true);
      assert.equal(result.details.truncated, false);
      assert.equal(result.details.byteSize, 6);
      assert.doesNotMatch(result.text, /\uFFFD/);
      assert.doesNotMatch(result.text, /--- preview ---|\[truncated\]|Characters:|Lines:/);
      assert.doesNotMatch(result.text, /includeContent|head|tail|maxChars|larger bounded range/);
      assert.match(result.text, /^Path: logo\.png\nByte size: 6\nModified: /);
      assert.ok(result.text.endsWith(BINARY_FILE_NOTICE));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("withholds a binary body when includeContent is true", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-"));
    try {
      const filePath = path.join(dir, "logo.png");
      await writeFile(filePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

      const preview = await readMonofoldFile(filePath, "logo.png");
      const full = await readMonofoldFile(filePath, "logo.png", { includeContent: true });

      assert.equal(full.details.binary, true);
      assert.equal(full.details.truncated, false);
      assert.equal(full.details.includeContent, true);
      assert.equal(full.text, preview.text);
      assert.doesNotMatch(full.text, /\uFFFD/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("still previews a UTF-8 file with non-ASCII text", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-"));
    try {
      const filePath = path.join(dir, "notes.md");
      await writeFile(filePath, "中文ノート\nemoji 😀🚀\n", "utf8");

      const result = await readMonofoldFile(filePath, "notes.md");

      assert.equal(result.details.binary, undefined);
      assert.equal(result.details.truncated, false);
      assert.doesNotMatch(result.text, /\uFFFD/);
      assert.ok(result.text.endsWith("\n--- preview ---\n中文ノート\nemoji 😀🚀"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps the existing response for an empty file", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-"));
    try {
      const filePath = path.join(dir, "empty.txt");
      await writeFile(filePath, "", "utf8");

      const result = await readMonofoldFile(filePath, "empty.txt");

      assert.equal(result.details.binary, undefined);
      assert.equal(result.details.truncated, false);
      assert.equal(result.details.characterCount, 0);
      assert.equal(result.details.lineCount, 1);
      assert.match(result.text, /^Path: empty\.txt\nByte size: 0\nCharacters: 0\nLines: 1\nModified: /);
      assert.doesNotMatch(result.text, /--- preview ---/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("decides binary from a bounded prefix instead of scanning the whole file", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-"));
    try {
      const filePath = path.join(dir, "late-nul.txt");
      // A NUL byte past the sniff window stays unseen: detection is bounded by BINARY_SNIFF_BYTES.
      await writeFile(
        filePath,
        Buffer.concat([Buffer.from("a".repeat(BINARY_SNIFF_BYTES), "utf8"), Buffer.from([0x00])]),
      );

      const result = await readMonofoldFile(filePath, "late-nul.txt");

      assert.equal(result.details.binary, undefined);
      assert.match(result.text, /--- preview ---/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("buildMonofoldTree", () => {
  it("reports an exact-fit directory as truncated only when an eligible child is omitted", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-tree-"));
    try {
      const childDir = path.join(dir, "src");
      const caps = { maxEntries: 1 };
      await mkdir(childDir);

      const empty = await buildMonofoldTree(dir, 1, caps);
      assert.equal(empty.truncated, false);
      assert.equal(empty.text, "src/");

      await mkdir(path.join(childDir, ".git"));
      await mkdir(path.join(childDir, "node_modules"));
      const excludedOnly = await buildMonofoldTree(dir, 1, caps);
      assert.equal(excludedOnly.truncated, false);
      assert.equal(excludedOnly.text, "src/");

      await writeFile(path.join(childDir, "index.ts"), "", "utf8");
      const omitted = await buildMonofoldTree(dir, 1, caps);
      assert.equal(omitted.truncated, true);
      assert.equal(omitted.returnedEntryCount, 1);
      assert.match(omitted.text, /^src\/\n\n\[truncated: showing/);
      assert.doesNotMatch(omitted.text, /index\.ts/);

      const depthLimited = await buildMonofoldTree(dir, 0, caps);
      assert.equal(depthLimited.truncated, false);
      assert.equal(depthLimited.text, "src/");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("caps tree output at the default entry limit", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-tree-"));
    try {
      for (let index = 0; index < DEFAULT_MAX_ENTRIES + 5; index += 1) {
        await writeFile(path.join(dir, `entry-${index}.txt`), "x", "utf8");
      }
      const result = await buildMonofoldTree(dir, 0);
      assert.equal(result.returnedEntryCount, DEFAULT_MAX_ENTRIES);
      assert.equal(result.truncated, true);
      assert.match(result.text, /\[truncated: showing/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  describe("depth clamp boundaries", () => {
    async function makeNestedFixture(): Promise<string> {
      const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-tree-clamp-"));
      let current = dir;
      for (let level = 1; level <= MAX_TREE_DEPTH + 2; level += 1) {
        current = path.join(current, `level-${level}`);
        await mkdir(current);
      }
      await writeFile(path.join(current, "leaf.txt"), "x", "utf8");
      return dir;
    }

    it("clamps depths above MAX_TREE_DEPTH to the same output as MAX_TREE_DEPTH", async () => {
      const dir = await makeNestedFixture();
      try {
        const atMax = await buildMonofoldTree(dir, MAX_TREE_DEPTH);
        const aboveMax = await buildMonofoldTree(dir, MAX_TREE_DEPTH + 2);
        assert.equal(aboveMax.text, atMax.text);
        assert.equal(aboveMax.returnedEntryCount, atMax.returnedEntryCount);
        assert.equal(aboveMax.truncated, atMax.truncated);
        assert.match(atMax.text, new RegExp(`level-${MAX_TREE_DEPTH + 1}/`));
        assert.doesNotMatch(atMax.text, new RegExp(`level-${MAX_TREE_DEPTH + 2}/`));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("clamps negative depths to the same output as depth 0", async () => {
      const dir = await makeNestedFixture();
      try {
        const zero = await buildMonofoldTree(dir, 0);
        const negative = await buildMonofoldTree(dir, -1);
        assert.equal(negative.text, zero.text);
        assert.equal(zero.text, "level-1/");
        assert.equal(zero.truncated, false);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("keeps in-range depths distinct so depth 2 reaches one level deeper than depth 1", async () => {
      const dir = await makeNestedFixture();
      try {
        const shallow = await buildMonofoldTree(dir, 1);
        const deeper = await buildMonofoldTree(dir, 2);
        assert.equal(shallow.text, "level-1/\nlevel-1/level-2/");
        assert.equal(deeper.text, "level-1/\nlevel-1/level-2/\nlevel-1/level-2/level-3/");
        assert.equal(deeper.returnedEntryCount, shallow.returnedEntryCount + 1);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
});

describe("tree depth clamp call sites", () => {
  it("keeps both index.ts tree clamps on the shared MAX_TREE_DEPTH constant", () => {
    const source = readFileSync("index.ts", "utf8");
    assert.doesNotMatch(source, /Math\.min\(\s*5\s*,\s*(?:params\.depth|Number\.isFinite\(depth\))/);
    assert.match(source, /Math\.min\(MAX_TREE_DEPTH, params\.depth \?\? 1\)/);
    assert.match(source, /Math\.min\(MAX_TREE_DEPTH, Number\.isFinite\(depth\) \? depth : 1\)/);
  });

  it("returns the same tree from monofold_tree and /monofold:tree above MAX_TREE_DEPTH", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-tree-parity-"));
    try {
      let current = path.join(root, "tree");
      for (let level = 1; level <= MAX_TREE_DEPTH + 2; level += 1) {
        current = path.join(current, `level-${level}`);
        await mkdir(current, { recursive: true });
      }
      await writeFile(path.join(current, "leaf.txt"), "x", "utf8");
      await mkdir(path.join(root, ".pi"), { recursive: true });
      await writeFile(
        path.join(root, ".pi", "monofold.yaml"),
        [
          "version: 1",
          "workspaces:",
          "  - name: Tree",
          "    path: ./tree",
          "    tags: [tree]",
          "    capabilities: [read]",
          "",
        ].join("\n"),
        "utf8",
      );

      const tools = new Map<string, any>();
      const commands = new Map<string, any>();
      const messages: Array<{ content?: string }> = [];
      piMultiWorkspace({
        on() {},
        registerTool(tool: { name: string }) {
          tools.set(tool.name, tool);
        },
        registerCommand(name: string, options: unknown) {
          commands.set(name, options);
        },
        registerShortcut() {},
        sendMessage(message: { content?: string }) {
          messages.push(message);
        },
        sendUserMessage() {},
      } as any);

      const ctx = { cwd: root, hasUI: false, ui: { notify() {}, setStatus() {} } };
      const treeTool = tools.get("monofold_read");
      const treeCommand = commands.get("monofold:tree");
      assert.ok(treeTool, "monofold_read tool must be registered");
      assert.ok(treeCommand, "/monofold:tree command must be registered");

      const toolResult = await treeTool.execute(
        "tree-call",
        { mode: "tree", workspaceName: "Tree", depth: MAX_TREE_DEPTH + 2 },
        undefined,
        undefined,
        ctx,
      );
      await treeCommand.handler(`--depth ${MAX_TREE_DEPTH + 2}`, ctx);

      const toolText = String(toolResult.content[0].text);
      assert.equal(messages.length, 1);
      assert.ok(
        String(messages[0].content).endsWith(toolText),
        "the slash command must render the same tree as the tool above the clamp",
      );
      assert.match(toolText, new RegExp(`level-${MAX_TREE_DEPTH + 1}/`));
      assert.doesNotMatch(toolText, new RegExp(`level-${MAX_TREE_DEPTH + 2}/`));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("runMonofoldSearch", () => {
  it("passes a leading-hyphen regex as the explicit ripgrep pattern", async () => {
    const cwd = path.join(os.tmpdir(), "monofold-read-ops-search");
    let calls = 0;
    const result = await runMonofoldSearch(async (command, args, options) => {
      calls += 1;
      assert.equal(command, "rg");
      assert.deepEqual(args, [
        "--line-number", "--hidden", "--glob", "!.git/**", "--glob", "!.github/**", "--glob", "!**/node_modules/**",
        "-e", "-draft", "--", "src",
      ]);
      assert.equal(options?.cwd, cwd);
      assert.deepEqual(options?.allowExitCodes, [0, 1, 2]);
      return { stdout: "src/a.txt:1:-draft", stderr: "", exitCode: 0 };
    }, cwd, "-draft", "src");
    assert.equal(calls, 1);
    assert.equal(result.rawOutput, "src/a.txt:1:-draft");
  });

  it("excludes node_modules with the same globs, timeout and separator as before", async () => {
    const cwd = path.join(os.tmpdir(), "monofold-read-ops-search");
    const result = await runMonofoldSearch(async (_command, args, options) => {
      // shallowTree skips node_modules at every depth, so the glob must not be anchored to the search root only.
      assert.deepEqual(
        args.filter((arg, index) => args[index - 1] === "--glob"),
        ["!.git/**", "!.github/**", "!**/node_modules/**"],
      );
      assert.ok(args.indexOf("--") < args.indexOf("node_modules/dep"), "the search root must stay behind --");
      assert.equal(options?.timeout, 10000);
      return { stdout: "", stderr: "", exitCode: 1 };
    }, cwd, "needle", "node_modules/dep", { maxMatches: 7, maxChars: 700 });
    assert.equal(result.text, "No matches");
    assert.equal(result.matchCount, 0);
    assert.equal(result.truncated, false);
    assert.equal(result.maxMatches, 7);
    assert.equal(result.maxChars, 700);
  });

  it("applies the same search caps as monofold_read mode=search", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-search-"));
    try {
      await mkdir(path.join(dir, "src"), { recursive: true });
      await writeFile(path.join(dir, "src", "a.ts"), "needle\n", "utf8");
      const lines = Array.from({ length: DEFAULT_MAX_MATCHES + 5 }, (_, index) => `file.ts:${index}:needle`);
      const runCommand = async () => ({ stdout: lines.join("\n"), stderr: "", exitCode: 0 });
      const result = await runMonofoldSearch(runCommand, dir, "needle");
      assert.equal(result.returnedMatchCount, DEFAULT_MAX_MATCHES);
      assert.equal(result.truncated, true);
      assert.match(result.text, /\[truncated: showing/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reports an rg exit of 2 as a search failure instead of a match list", async () => {
    const cwd = path.join(os.tmpdir(), "monofold-read-ops-search-failure");
    // rg prints a multi-line diagnostic for a malformed pattern; only its first line is quoted.
    const stderr = "regex parse error:\n    (\n    ^\nerror: unclosed group\n";
    await assert.rejects(
      () =>
        runMonofoldSearch(
          async (_command, _args, options) => {
            assert.deepEqual(options?.allowExitCodes, [0, 1, 2]);
            assert.equal(options?.timeout, 10000);
            return { stdout: "src/a.txt:1:(", stderr, exitCode: 2 };
          },
          cwd,
          "(",
          "src",
        ),
      (error: Error) => {
        assert.equal(error.message, "rg search failed (exit 2): regex parse error:");
        assert.ok(!error.message.includes(cwd), "the error must not name the resolved workspace path");
        assert.doesNotMatch(error.message, /src\/a\.txt|No matches|truncated: showing/);
        return true;
      },
    );
  });

  it("keeps an rg exit of 1 as No matches", async () => {
    const cwd = path.join(os.tmpdir(), "monofold-read-ops-search-failure");
    const result = await runMonofoldSearch(
      async () => ({ stdout: "", stderr: "", exitCode: 1 }),
      cwd,
      "needle",
      "src",
    );
    assert.equal(result.text, "No matches");
    assert.equal(result.matchCount, 0);
    assert.equal(result.truncated, false);
    assert.equal(result.rawOutput, "");
  });

  it("bounds a long ripgrep diagnostic and keeps the absolute workspace path out of it", async () => {
    const cwd = path.join(os.tmpdir(), "monofold-read-ops-search-failure");
    const stderr = `${path.join(cwd, "locked")}: Permission denied (os error 13) ${"x".repeat(400)}\n`;
    await assert.rejects(
      () => runMonofoldSearch(async () => ({ stdout: "", stderr, exitCode: 2 }), cwd, "needle", "."),
      (error: Error) => {
        assert.ok(error.message.startsWith("rg search failed (exit 2): ."), error.message);
        assert.ok(error.message.endsWith("…"), "an over-long diagnostic must be cut short");
        assert.ok(error.message.length < 260, `the failure message must stay short: ${error.message.length}`);
        assert.ok(!error.message.includes(cwd), "the error must not name the resolved workspace path");
        return true;
      },
    );
  });
});

describe("monofold search path scoping", () => {
  const OUTSIDE_NEEDLE = "needle outside the workspace";
  const GUARD_MESSAGE =
    "search path for #0 Scoped [scoped] ./workspace must be a workspace-internal relative path: ";

  async function makeSearchFixture(): Promise<{ root: string; workspace: string }> {
    const root = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-search-scope-"));
    const workspace = path.join(root, "workspace");
    await mkdir(path.join(workspace, "src"), { recursive: true });
    await writeFile(path.join(workspace, "src", "a.ts"), "needle\n", "utf8");
    await writeFile(path.join(root, "outside.ts"), `${OUTSIDE_NEEDLE}\n`, "utf8");
    await mkdir(path.join(root, ".pi"), { recursive: true });
    await writeFile(
      path.join(root, ".pi", "monofold.yaml"),
      [
        "version: 1",
        "workspaces:",
        "  - name: Scoped",
        "    path: ./workspace",
        "    tags: [scoped]",
        "    capabilities: [read]",
        "",
      ].join("\n"),
      "utf8",
    );
    return { root, workspace };
  }

  function registerMonofold() {
    const tools = new Map<string, any>();
    const commands = new Map<string, any>();
    const messages: Array<{ content?: string; details?: Record<string, unknown> }> = [];
    piMultiWorkspace({
      on() {},
      registerTool(tool: { name: string }) {
        tools.set(tool.name, tool);
      },
      registerCommand(name: string, options: unknown) {
        commands.set(name, options);
      },
      registerShortcut() {},
      sendMessage(message: { content?: string; details?: Record<string, unknown> }) {
        messages.push(message);
      },
      sendUserMessage() {},
    } as any);
    return { tools, commands, messages };
  }

  /** `..`, a deep traversal and an absolute path outside the workspace must all be refused. */
  function escapingSearchPaths(root: string): string[] {
    return ["..", "../../..", root];
  }

  it("refuses an escaping monofold_read search path before ripgrep runs", async () => {
    const { root, workspace } = await makeSearchFixture();
    try {
      const { tools, messages } = registerMonofold();
      const read = tools.get("monofold_read");
      assert.ok(read, "monofold_read tool must be registered");
      const ctx = { cwd: root, hasUI: false, ui: { notify() {}, setStatus() {} } };

      for (const escaping of escapingSearchPaths(root)) {
        await assert.rejects(
          () =>
            read.execute(
              "search-call",
              { mode: "search", query: "needle", path: escaping, workspaceName: "Scoped" },
              undefined,
              undefined,
              ctx,
            ),
          (error: Error) => {
            assert.ok(error.message.startsWith(GUARD_MESSAGE), error.message);
            assert.ok(error.message.endsWith(escaping), "the error must name the rejected path");
            assert.ok(!error.message.includes(workspace), "the error must not name the resolved workspace path");
            assert.ok(!error.message.includes(OUTSIDE_NEEDLE));
            return true;
          },
        );
      }
      assert.equal(messages.length, 0, "a refused search must not emit output");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses the same escaping search paths in the legacy /monofold:search command", async () => {
    const { root, workspace } = await makeSearchFixture();
    try {
      const { commands, messages } = registerMonofold();
      const search = commands.get("monofold:search");
      assert.ok(search, "/monofold:search command must be registered");
      const ctx = { cwd: root, hasUI: false, ui: { notify() {}, setStatus() {} } };

      for (const escaping of escapingSearchPaths(root)) {
        messages.length = 0;
        await search.handler(`needle --path ${escaping}`, ctx);
        assert.equal(messages.length, 1);
        assert.equal(messages[0].details?.error, `${GUARD_MESSAGE}${escaping}`);
        const content = String(messages[0].content);
        assert.match(content, /^## monofold:read\n\nError: /);
        assert.ok(!content.includes(workspace), "the error must not name the resolved workspace path");
        assert.doesNotMatch(content, /outside\.ts|needle outside the workspace/);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps both search call sites on the shared workspace-internal guard", () => {
    const source = readFileSync("index.ts", "utf8");
    assert.match(source, /workspaceSearchPath\(workspace, params\.path \?\? "\."\)/);
    assert.match(source, /workspaceSearchPath\(workspace, stringFlag\(parsed\.flags, "path", "p"\) \?\? "\."\)/);
    assert.doesNotMatch(source, /runMonofoldSearch\([^)]*params\.path \?\? "\."/);
    assert.doesNotMatch(source, /runMonofoldSearch\([^)]*stringFlag\(parsed\.flags, "path", "p"\)/);
  });
});

const ripgrepAvailable = spawnSync("rg", ["--version"], { encoding: "utf8" }).status === 0;

describe("monofold_read search against ripgrep", { skip: ripgrepAvailable ? false : "ripgrep is not installed" }, () => {
  async function makeDependencyFixture(): Promise<string> {
    const root = await mkdtemp(path.join(os.tmpdir(), "monofold-read-ops-search-deps-"));
    const workspace = path.join(root, "workspace");
    const nested = path.join(workspace, "packages", "app");
    await mkdir(path.join(workspace, "src"), { recursive: true });
    await mkdir(path.join(workspace, "node_modules", "dep"), { recursive: true });
    await mkdir(path.join(nested, "src"), { recursive: true });
    await mkdir(path.join(nested, "node_modules", "dep"), { recursive: true });
    await writeFile(path.join(workspace, "src", "a.ts"), "needle\n", "utf8");
    await writeFile(path.join(nested, "src", "b.ts"), "needle\n", "utf8");
    await writeFile(path.join(nested, "src", "c.ts"), "needle\n", "utf8");
    await writeFile(path.join(workspace, "node_modules", "dep", "index.js"), "needle\n", "utf8");
    await writeFile(path.join(nested, "node_modules", "dep", "index.js"), "needle\n", "utf8");
    await mkdir(path.join(root, ".pi"), { recursive: true });
    await writeFile(
      path.join(root, ".pi", "monofold.yaml"),
      [
        "version: 1",
        "workspaces:",
        "  - name: Scoped",
        "    path: ./workspace",
        "    tags: [scoped]",
        "    capabilities: [read]",
        "",
      ].join("\n"),
      "utf8",
    );
    return root;
  }

  function registerReadTool() {
    const tools = new Map<string, any>();
    piMultiWorkspace({
      on() {},
      registerTool(tool: { name: string }) {
        tools.set(tool.name, tool);
      },
      registerCommand() {},
      registerShortcut() {},
      sendMessage() {},
      sendUserMessage() {},
    } as any);
    return tools.get("monofold_read");
  }

  it("returns workspace matches at any depth but never a node_modules match", async () => {
    const root = await makeDependencyFixture();
    try {
      const read = registerReadTool();
      const ctx = { cwd: root, hasUI: false, ui: { notify() {}, setStatus() {} } };
      const result = await read.execute(
        "search-call",
        { mode: "search", query: "needle", workspaceName: "Scoped" },
        undefined,
        undefined,
        ctx,
      );
      // ripgrep prints host-native separators, so compare on a normalized copy.
      const text = String(result.content[0].text).replaceAll("\\", "/");
      assert.match(text, /src\/a\.ts:1:needle/);
      assert.match(text, /packages\/app\/src\/b\.ts:1:needle/);
      assert.match(text, /packages\/app\/src\/c\.ts:1:needle/);
      assert.doesNotMatch(text, /node_modules/);
      assert.equal(result.details.matchCount, 3);
      assert.equal(result.details.truncated, false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps caps and the truncation footer for an in-workspace path", async () => {
    const root = await makeDependencyFixture();
    try {
      const read = registerReadTool();
      const ctx = { cwd: root, hasUI: false, ui: { notify() {}, setStatus() {} } };
      const result = await read.execute(
        "search-call",
        { mode: "search", query: "needle", path: "packages/app", maxMatches: 1, workspaceName: "Scoped" },
        undefined,
        undefined,
        ctx,
      );
      const text = String(result.content[0].text).replaceAll("\\", "/");
      assert.match(
        text,
        /^packages\/app\/src\/[bc]\.ts:1:needle\n\n\[truncated: showing 1 of 2 matches \(maxMatches=1, maxChars=8000\)\./,
      );
      assert.doesNotMatch(text, /node_modules/);
      assert.equal(result.details.matchCount, 2);
      assert.equal(result.details.returnedMatchCount, 1);
      assert.equal(result.details.maxMatches, 1);
      assert.equal(result.details.truncated, true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reports no matches for an explicit node_modules path instead of refusing it", async () => {
    const root = await makeDependencyFixture();
    try {
      const read = registerReadTool();
      const ctx = { cwd: root, hasUI: false, ui: { notify() {}, setStatus() {} } };
      const result = await read.execute(
        "search-call",
        { mode: "search", query: "needle", path: "node_modules/dep", workspaceName: "Scoped" },
        undefined,
        undefined,
        ctx,
      );
      assert.equal(String(result.content[0].text), "No matches");
      assert.equal(result.details.matchCount, 0);
      assert.equal(result.details.truncated, false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reports a malformed pattern as a search failure in the tool and the legacy command", async () => {
    const root = await makeDependencyFixture();
    try {
      const tools = new Map<string, any>();
      const commands = new Map<string, any>();
      const messages: Array<{ content?: string; details?: Record<string, unknown> }> = [];
      piMultiWorkspace({
        on() {},
        registerTool(tool: { name: string }) {
          tools.set(tool.name, tool);
        },
        registerCommand(name: string, options: unknown) {
          commands.set(name, options);
        },
        registerShortcut() {},
        sendMessage(message: { content?: string; details?: Record<string, unknown> }) {
          messages.push(message);
        },
        sendUserMessage() {},
      } as any);
      const read = tools.get("monofold_read");
      const search = commands.get("monofold:search");
      assert.ok(read, "monofold_read tool must be registered");
      assert.ok(search, "/monofold:search command must be registered");
      const ctx = { cwd: root, hasUI: false, ui: { notify() {}, setStatus() {} } };

      // "(" is an unclosed group, so ripgrep exits 2 without printing any match line.
      await assert.rejects(
        () =>
          read.execute(
            "search-call",
            { mode: "search", query: "(", workspaceName: "Scoped" },
            undefined,
            undefined,
            ctx,
          ),
        (error: Error) => {
          assert.match(error.message, /^rg search failed \(exit 2\): /);
          assert.ok(!error.message.includes(root), "the error must not name the resolved workspace path");
          assert.doesNotMatch(error.message, /needle|truncated: showing|No matches/);
          return true;
        },
      );

      await search.handler("(", ctx);
      assert.equal(messages.length, 1, "the legacy command must report the failure once");
      assert.match(String(messages[0].details?.error), /^rg search failed \(exit 2\): /);
      const content = String(messages[0].content);
      assert.match(content, /^## monofold:read\n\nError: rg search failed \(exit 2\): /);
      assert.ok(!content.includes(root), "the legacy error must not name the resolved workspace path");
      assert.doesNotMatch(content, /src\/a\.ts|needle|truncated: showing/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
