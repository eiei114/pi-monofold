import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import piMultiWorkspace from "../index.js";
import { assertWorkspaceInternalRelative } from "../focus-decision-note.js";
import { resetActiveFocusSessionState } from "../focus-preset.js";

describe("shared workspace-internal relative path guard", () => {
  const rejectedPaths = [
    { label: "a forward-slash Windows drive path", path: "C:/notes/ACTIVE.md" },
    { label: "a backslash Windows drive path", path: String.raw`C:\notes\ACTIVE.md` },
    { label: "a drive-relative path", path: "D:notes/ACTIVE.md" },
    { label: "a UNC share path", path: String.raw`\\server\share\note.md` },
    { label: "a POSIX absolute path", path: "/tmp/note.md" },
    { label: "a parent traversal segment", path: "a/../b.md" },
  ];

  for (const testCase of rejectedPaths) {
    it(`rejects ${testCase.label} with the shared message`, () => {
      assert.throws(
        () => assertWorkspaceInternalRelative("filename", testCase.path),
        (error: unknown) => {
          assert.equal(
            (error as Error).message,
            `filename must be a workspace-internal relative path: ${testCase.path}`,
          );
          return true;
        },
      );
    });
  }

  const acceptedPaths = [
    { label: "a plain relative path", path: "Decisions/ACTIVE.md" },
    { label: "a dot-prefixed relative path", path: "./Decisions/ACTIVE.md" },
    { label: "a segment containing a colon", path: "notes/2026-11-30T10:00.md" },
  ];

  for (const testCase of acceptedPaths) {
    it(`still accepts ${testCase.label}`, () => {
      assert.doesNotThrow(() => assertWorkspaceInternalRelative("filename", testCase.path));
    });
  }
});

describe("monofold_write filename guard", () => {
  beforeEach(() => {
    resetActiveFocusSessionState();
  });

  async function makeWorkspaceRoot() {
    const root = await mkdtemp(path.join(tmpdir(), "pi-monofold-path-guard-"));
    await mkdir(path.join(root, ".pi"), { recursive: true });
    await mkdir(path.join(root, "control", "Notes"), { recursive: true });
    await writeFile(
      path.join(root, ".pi", "monofold.yaml"),
      `version: 1
workspaces:
  - name: Control
    path: ./control
    tags: [control]
    capabilities: [read, writeDocs]
    routes:
      default: Notes
`,
      "utf8",
    );
    return root;
  }

  function loadWriteTool() {
    const tools = new Map<string, { execute: (...args: any[]) => Promise<any> }>();
    piMultiWorkspace({
      on() {},
      registerTool(options: { name: string; execute: (...args: any[]) => Promise<any> }) {
        tools.set(options.name, options);
      },
      registerCommand() {},
      registerShortcut() {},
      sendMessage() {},
      sendUserMessage() {},
    } as any);
    const write = tools.get("monofold_write");
    assert.ok(write);
    return write;
  }

  const rejectedFilenames = ["C:notes.md", String.raw`\\server\share\note.md`];

  for (const filename of rejectedFilenames) {
    it(`rejects filename ${filename} before writing any file`, async () => {
      const root = await makeWorkspaceRoot();
      const notesDir = path.join(root, "control", "Notes");
      assert.deepEqual(await readdir(notesDir), []);

      await assert.rejects(
        () =>
          loadWriteTool().execute(
            "1",
            { title: "Note", body: "body", filename },
            undefined,
            undefined,
            { cwd: root, hasUI: false, ui: { notify: () => {} } },
          ),
        (error: unknown) => {
          assert.equal(
            (error as Error).message,
            `filename must be a workspace-internal relative path: ${filename}`,
          );
          return true;
        },
      );

      assert.deepEqual(await readdir(notesDir), []);
      assert.deepEqual(await readdir(path.join(root, "control")), ["Notes"]);
    });
  }
});
