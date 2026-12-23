# Changelog

All notable changes to this project will be documented in this file.

This project follows semantic versioning.

## Unreleased

## [0.12.26] - 2026-12-23

### Changed

- Bump the Pi SDK dev/test pins (`@earendil-works/pi-*`) to 1.10.0 and the other dev dependencies, and regenerate the behavior-v2 smoke evidence against the new SDK. No runtime behaviour change.

## [0.12.25] - 2026-12-14

### Fixed

- Report ripgrep failures instead of returning them as search results. `monofold_read` `mode=search` collapsed a failed `rg` run into ordinary output, so exit `2` — a malformed pattern such as `(`, an unreadable path, or a missing `rg` — came back through the search caps as if stderr were a list of match lines, with a truncation footer attached. Any exit code other than `0` or `1` is now a search failure: the tool raises `rg search failed (exit 2): <first stderr line>`, bounded to a short excerpt and never naming the resolved absolute workspace path. Both search entry points report it — the tool that `/monofold:explore` drives, and the legacy `/monofold:search` and `/monofold:read search` forms. Exit `1` still reports `No matches`, exit `0` keeps the capped result and the truncation footer, and the ripgrep arguments, the `.git`/`.github`/`node_modules` globs and the 10-second timeout are unchanged.

## [0.12.24] - 2026-12-13

### Fixed

- Scope `monofold_read` search to the selected workspace. `mode=search` `path` now passes the same workspace-internal guard that file and tree mode use, so `..`, a deeper traversal or an absolute path outside the workspace is refused before ripgrep runs — for the tool and for the legacy `/monofold:search` and `/monofold:read search --path` forms. The error names the workspace and the rejected path, and never the resolved absolute workspace path. Search also excludes `node_modules` at every depth (`--glob "!**/node_modules/**"`) so it agrees with the tree view, which already skipped `node_modules`; an explicit `path` inside `node_modules` is still workspace-internal, so it is not refused and simply reports `No matches`. Search caps, the truncation footer, match paths and ordering, the existing `.git`/`.github` globs, the timeout and the `--` separator are unchanged.

## [0.12.23] - 2026-12-09

### Fixed

- Stop `monofold_read` file mode from previewing a binary file as mojibake. The read now sniffs the first 8 KiB and, on a NUL byte or a high ratio of non-text bytes, returns metadata only (`Path`, `Byte size`, `Modified`) followed by `Binary file: content is not text, so no preview or full body is returned.` — no replacement-character body, no `[truncated]` marker and no wider-range hint, including when `includeContent: true` is passed. Tool `details` then carry `binary: true` with `truncated: false`; detection never scans past that bounded prefix, and valid UTF-8 text (CJK, emoji), `head`/`tail`, `maxChars` and empty-file responses are unchanged.

## [0.12.22] - 2026-12-08

### Fixed

- Keep an oversized first search match visible in capped `monofold_read` output: when the first matching line exceeds `maxChars`, `capSearchOutput()` now returns a bounded partial first line instead of an empty body, with the truncation hint and `returnedMatchCount` reflecting the shown content.

## [0.12.21] - 2026-12-07

### Fixed

- Refresh the README "Package contents" tree so the `scripts/` and `tests/` entries match the shipped files: list `auto-release.mjs`, `pi-sdk-smoke-process.mjs` and the `.d.mts` declaration files under `scripts/`, and add `tests/pi-sdk-smoke-process.test.mjs`.

## [0.12.20] - 2026-12-03

### Fixed

- Make the truncated file preview hint name only the read options the caller has not used yet, so `{ includeContent: true, maxChars }` reads no longer re-suggest `includeContent: true`, and count default-preview lines with the shared line splitter when a character cut lands on a newline instead of reporting an extra line. A default preview that keeps an empty last line still reports the lines it actually shows.

## [0.12.19] - 2026-12-03

### Fixed

- Refuse Windows absolute, drive-relative, UNC and leading-slash paths, plus `..` segments, in every workspace-internal path guard (`monofold_write` filename, legacy write command, route paths, context files and the read path), so the same string is rejected with the same message on every host platform. `focus-decision-note.ts` now exports the shared guard.
- Count CR-only line breaks in character-limited file previews without changing the displayed text.

## [0.12.18] - 2026-11-17

### Changed

- Verify `pi-monofold` against the Pi SDK 1.5.2 development/test pins using actual Pi host smoke coverage. No source changes were required.

## [0.12.17] - 2026-11-15

### Added

- Documented remembered Unknown Path allows in `docs/usage.md`: the three confirmation choices, the `.pi/monofold-unknown-path-allows.json` file location and shape, absolute normalized path entries, and how to revoke them with `/monofold:clear-unknown-path-allows`.

### Fixed

- Preserve Windows paths with a real `c` directory during MSYS path repair.
- Qualify the Unknown Path no-UI block in `docs/usage.md` so it matches the implementation: a no-UI call is blocked only when no remembered allow matches.

## [0.12.16] - 2026-11-07

### Changed

- Verify `pi-monofold` against the frozen Pi SDK 1.5.0 development/test pins using actual Pi host smoke coverage. No source changes were required.

## [0.12.15] - 2026-11-02

### Changed

- Keep Pi SDK smoke checks aligned with the exact SDK versions pinned in `package.json`.

## [0.12.14] - 2026-11-02

### Changed

- Reuse canonical target-path resolution for workspace guards and Unknown Path allow-list checks.

## [0.12.13] - 2026-10-16

### Changed

- Verify Pi SDK 1.2.0 compatibility and pin the SDK used by development and tests.

## [0.12.12] - 2026-10-12

### Changed

- Verify Pi SDK 1.1.0 compatibility and pin the SDK used by development and tests.

## [0.12.11] - 2026-09-30

### Changed

- Update `@earendil-works/pi-*` dependencies to `0.99.1`.

## [0.12.10] - 2026-09-27

- chore: periodic patch bump after 7+ days without npm publish
## [0.12.9] - 2026-09-28

- chore: periodic patch bump after 7+ days without npm publish
## [0.12.8] - 2026-09-28

- chore: periodic patch bump after 7+ days without npm publish
## [0.12.7] - 2026-09-28

- chore: periodic patch bump after 7+ days without npm publish
## [0.12.6] - 2026-09-28

- chore: periodic patch bump after 7+ days without npm publish
## [0.12.5] - 2026-09-12

### Fixed

- Normalize workspace lookup paths with the correct win32/posix path impl on Linux CI, fixing npm publish validation failures.
## [0.12.4] - 2026-08-22

### Changed

- Merge the 2026-08-22 managed OSS dependency and maintenance PR batch.
## [0.12.3] - 2026-08-04

### Changed

- Bump package version for the Discord release webhook verification.
## [0.12.2] - 2026-07-20

### Changed

- Sync README package contents tree with repository layout (DOT-1274).
- Pin GitHub Actions `checkout` and `setup-node` to commit SHAs across CI and release workflows.

### Added

- Regression tests for README package contents tree and GitHub Actions workflow pins.
## [0.12.1] - 2026-07-13

### Added

- Post-dogfood Focus context injection cap review (DOT-99): documented provisional caps in `docs/design-focus-preset.md` and recorded representative-session evidence in `docs/focus-context-injection-dogfood.md`.

### Changed

- Confirmed provisional injection caps unchanged (6 files / 6,000 chars per file / 12,000 total per turn); constants remain exported from `index.ts` for future tuning.
## [0.12.0] - 2026-07-05

### Added

- Optional workspace `pathOverlays` for multi-runtime configs, so one logical workspace can resolve to different absolute roots on different machines.
- Active runtime detection via `PI_MONOFOLD_RUNTIME` / `MONOFOLD_RUNTIME` override or auto-detected local runtime id.
- `monofold_list` now shows the active runtime and whether each resolved workspace path came from an overlay or the base path.

### Changed

- Manifest validation now checks only the active runtime's resolved workspace path, so inactive-machine overlay paths no longer break the current runtime.

### Added

- Cross-session Active Focus restore via `.pi/monofold-focus-session.json`, with safe fallback when saved state is missing, malformed, or stale.
- Footer status and manifest output show whether Active Focus was restored, fell back to default, or used a stale saved preset.
- `monofold_list` now includes a compact **Active Focus Health** block (preset, route override, unresolved targets, and validation warnings) as the first-line Focus status surface.

### Changed

- `monofold_list` Active Focus health now lists declared `focusSkills` for the active preset.
- Documented dogfood recommendations for when to enable `focusSkills`, including the all-declared-names-missing case (`docs/usage.md`, `docs/focus-skills-dogfood.md`).
## [0.11.1] - 2026-07-04

### Added

- Add Buy Me a Coffee sponsor button to README and native GitHub funding link via `.github/FUNDING.yml`.
## [0.10.0] - 2026-07-02

### Added

- Optional `decisionNoteDestination` on Focus presets exposes one reusable decision/note file when that preset is Active Focus.
- Missing decision-note workspaces or files emit actionable runtime warnings instead of failing silently.
- Active Focus manifest, status, and context injection surface the configured decision-note destination.
- Documented when to use `decisionNoteDestination` versus ordinary `monofold_write` decision routes.

# Changelog
## [0.9.0] - 2026-06-30

### Added

- Added `shift+ctrl+f` backward focus-cycle shortcut and `/monofold:focus-prev` command to move Active Focus to the previous preset in YAML order.
- Footer focus status now shows both forward and backward shortcuts.
## [0.8.0] - 2026-06-29

### Added

- Optional `defaultRouteOverride` on Focus presets biases write-route defaults while that preset is Active Focus.
- Unknown `defaultRouteOverride` values fail validation with actionable errors.
- Active Focus status and manifest output show the resolved route override when present.
- Explicit `routeType` / `--route` still override Focus-derived defaults.
- Documented configuration examples and precedence rules for `defaultRouteOverride`.
## [0.7.0] - 2026-06-28

### Added

- Optional `focusSkills` on Focus presets auto-loads a bounded set of declared Pi skills when that preset is active.
- Missing or unknown `focusSkills` names emit actionable runtime warnings instead of failing silently.
- Documented when to use `focusSkills` versus Pi Skill Shiori or ordinary triggerable skill discovery.
## [0.6.2] - 2026-06-21

### Added

- Bias tag-based Unique Target Inference toward Active Focus workspaces in `monofold_read`, `monofold_write`, and `monofold_git` when a tag query matches multiple candidates.
## [0.6.1] - 2026-06-19

### Changed

- Document Focus Preset as the Monofold-owned workspace-context switch pattern in the shared Pi extension OSS rules (vault reference; no package behavior change).
## [0.6.0] - 2026-06-16

### Added

- Inject Active Focus context files into agent turns with provisional file-count, per-file, and total-character caps.
- Recompose focused manifests so active Workspace Targets appear first and non-active targets are collapsed.
## [0.5.0] - 2026-06-09

### Changed

- Marked the safe-read behavior changes as a minor release boundary: `monofold_read` file reads now default to metadata plus a bounded preview instead of full file content.
- Documented capped search/tree output with truncation markers so exploratory reads stay safe for chat history.
- Noted legacy slash-command parity for the same safe file preview and capped search/tree behavior.
## [0.4.0] - 2026-06-08

### Added

- Added `/monofold:focus`, the `ctrl+shift+m` forward focus-cycle shortcut, and a footer status indicator for the active focus preset.
## [0.3.3] - 2026-06-06

### Removed

- Legacy underscored slash commands (`monofold_list`, `monofold_read`, `monofold_tree`, `monofold_search`, `monofold_add`, `monofold_project_add`, `monofold_clear_unknown_path_allows`). Use the colon-separated equivalents (`monofold:list`, `monofold:read`, etc.) instead.
## [0.3.2] - 2026-06-04

### Fixed

- Normalize MSYS/Git Bash mixed Windows paths such as `C:/c/Users/...` and `/c/Users/...` before workspace guard checks, preventing false Unknown Path confirmations for registered Development Workspaces.
- Document canonical Windows `cd` usage in `docs/usage.md`.
## [0.3.1] - 2026-06-03

### Changed

- Restructured README to match the Pi OSS minimal-docs policy: added CI, npm downloads, and Trusted Publishing badges; added Features, Quick start, Usage summary, Package contents, Development, Release, Security, Links, and License sections.
- Moved detailed configuration, commands, agent API, migration, and guard documentation to `docs/usage.md`.
- Added `docs/examples.md` and `docs/release.md`.

### Added

- CI workflow (`ci.yml`) for package validation on push and PR.
- `CHANGELOG.md` and `SECURITY.md`.
## [0.3.0] - prior release

See git history and GitHub releases for earlier changes.
## Unreleased

