import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import piMultiWorkspace from "../index.js";
import { DEFAULT_PREVIEW_LINES } from "../file-read-preview.js";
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
        "--line-number", "--hidden", "--glob", "!.git/**", "--glob", "!.github/**",
        "-e", "-draft", "--", "src",
      ]);
      assert.equal(options?.cwd, cwd);
      assert.deepEqual(options?.allowExitCodes, [0, 1]);
      return { stdout: "src/a.txt:1:-draft", stderr: "", exitCode: 0 };
    }, cwd, "-draft", "src");
    assert.equal(calls, 1);
    assert.equal(result.rawOutput, "src/a.txt:1:-draft");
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
});
