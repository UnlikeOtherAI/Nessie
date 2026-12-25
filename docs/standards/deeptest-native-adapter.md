# DeepTest native adapters

Local, read-only/isolated child-process boundary. DeepTest owns API auth, project/review authority, external-inference consent, active-testing auth, findings, and reports. Never calls Nessie API or writes `ExecutorCommand`/receipts.

```text
<packaged-node> <runtime>/nessie-executor.cjs deeptest-source --source-grant-file <abs owner-only deeptest-source-grant.json>
```
Packaged builds enforce runtime-integrity checks. Source needs Git + paired folder with `file.list`/`file.read` (linked Git worktrees unsupported in v1).

- **Folder selection:** `source.snapshot` requires `expected_source_root` === canonical path of one paired folder (else `SOURCE_UNAVAILABLE`). `hello.workspace_label` lists folder names (first path segment). `deeptest-execution` refuses multi-folder grants (guest VM mounts 1).
- **Source grant (`deeptest-source-grant.json`, fixed abs path, owner-only file + parent):** `executorId`, `workspaceFolders` (`{name, path}`[]; legacy single `workspaceRoot` still read), `descriptor` (limits, operation keys, profiles, revision, optional permitted programs/folder names). No URL, epoch, key, helper path, or browser/Codex config.
- **Locking & recovery:** pairing/policy saves update grants under `executor-state-mutation.lock` (compare original state inside lock to stop stale overwrites). Changed projection deleted before state save, replaced after; connection-only saves preserve identical valid grant (never recreate absent grant). Forget deletes all 3 grants before paired state; Desktop cleanup handles orphans + drafts. Stale lock is never auto-removed — stop Desktop/daemon/CLI first, delete `executor-state-mutation.lock`, re-run:
```text
"<runtime>/nessie-executor-runtime" "<runtime>/nessie-executor.cjs" publish-deeptest-source-grant --state-dir "<abs paired-state>"
```

## Transport and binding

NDJSON stdin/stdout (source & inference: 1 MiB in / 20 MiB out; execution: 1 MiB in / 2 MiB out). No listener, shell strings, URLs, credentials, or model ops in source adapter. EOF exits and drops in-memory snapshots (no disk cache).

```ts
type Base = { account_id: string; operation: string; project_id: string; protocol_version: 1; request_id: string; review_id: string; session_id: string }
type Result = { protocol_version: 1; request_id: string; result: Record<string, unknown>; status: 'ok' | 'incomplete' }
type ErrorResult = { error: { code: string; message: string; retryable: boolean }; protocol_version: 1; request_id: string; status: 'error' }
```
First request must be `hello` — binds `account_id`, `project_id`, `review_id`, `session_id` for child lifetime (mismatch → `BINDING_MISMATCH`). Unlisted keys rejected. Request ids cannot repeat in inference child.

| Operation | Extra fields | Result |
| --- | --- | --- |
| `hello` | none | `capabilities` (`source.snapshot`, `source.inventory`, `source.read`, `source.release`), `executor_id`, `protocol_version`, `workspace_label` |
| `source.snapshot` | `expected_commit` (40 lc hex), `expected_source_root` (abs) | `snapshot_id`, `commit`, `manifest_digest`, `working_tree_state`, `coverage` |
| `source.inventory` | `snapshot_id`, optional decimal `cursor`, `max_entries` (1–500) | snapshot facts, `entries`, `next_cursor` |
| `source.read` | `snapshot_id`, `paths` (≤256) | result per requested path (missing/excluded included) |
| `source.release` | `snapshot_id` | `released: true`, id |

Oversized multi-file response → typed `OUTPUT_BYTES_LIMIT` incomplete receipt.

## Snapshot and coverage

- Re-verifies paired root === `expected_source_root`. Pre-Git validation checks config, `HEAD`, refs, reftable, shallow, packed-refs, full object DB as contained ordinary metadata (rejects crafted pointers, links, includes, shared ODB, linked worktrees).
- Git fixes `--git-dir`/`--work-tree`; disables system/global config, replace objects, promisor fetch, credential prompts, pagers, fsmonitor, optional locks; no remotes.
- Pins `HEAD`, reads tree blobs by immutable oid, hash-verifies in memory. `manifest_digest` covers commit, inventory, exclusions, before/after clean/dirty state. Commit/dirty change mid-capture → `SOURCE_CHANGED`. Uncommitted files excluded (`working_tree_state: 'dirty'` is informational).
- Inventory entries: `status: 'readable' | 'excluded'`, bytes, digest, UTF-8 or base64 path, exclusion reason (`binary_file`, `content_not_utf8`, `file_too_large`, `path_not_utf8`, `path_unsupported`, `snapshot_byte_limit`, `submodule`, `symbolic_link`, `unsupported_mode`). Any exclusion marks snapshot/inventory/affected reads `status: 'incomplete'`.
- Caps: file 2 MiB, snapshot content 128 MiB, tree 10,000 entries (`SOURCE_INVENTORY_LIMIT`), inventory page 500, read 256 paths / 16 MiB (`READ_BYTES_LIMIT` incomplete receipt).

## Authorization ownership

Rereads source grant per request and between blob loads; changed root/executor/revision or revoked `file.list`/`file.read` clears snapshots and denies access. No inference, execution, write, browser, URL, patch, or commit capability.

## Native execution grant

Separate opt-in owner-only `deeptest-execution-grant.json` (fixed abs path): `executorId`, `workspaceRoot`, `descriptor`, local VM runtime paths, browser allowed-origin policy (no API URL/key/epoch/provider creds/profiles/Codex auth). Shared mutation lock deletes grant before descriptor/workspace/VM/browser-policy change or Forget.

Commands (same packaged Node/bundle):
- `publish-deeptest-execution-grant --state-dir <paired-state> --confirm-active-testing`
- `revoke-deeptest-execution-grant --state-dir <paired-state>` (does not affect source grant)

## Local command and browser protocol

`deeptest-execution --execution-grant-file <abs path>` (machine-only; doorway: DeepTest active-testing setup). Same v1 binding, 1 MiB in / 2 MiB out. `hello` lists enabled capabilities separately from supported verbs.
- Verbs: `execution.command.run` (program + argv array, no shell string, no guest network egress), `execution.browser.open`, `execution.browser.observe`, `execution.browser.act` (closed action grammar + restricted origin proxy), `execution.release`.
- Start requires reviewed commit, exact `sha256:` manifest digest, unexpired ROE (scope, allowed origins — narrow-only, stop id; immutable per run).
- Materializes clean, complete snapshot blobs into disposable private temp tree → copies to guest manager lease (no ignored files/creds/Git config/hooks/history); removes temp tree before startup; verifies lease paths/bytes against snapshot. Refuses exclusions/drift.
- Monitors grant revocation + ROE expiry even while browser idle. Release/EOF stop active managers; failed release stays retryable (never reports success). Denied/failed = incomplete validation, never clean. No unisolated host fallback.

## Inference grant and protocol

Machine-only (doorway: DeepTest provider picker; DeepTest enforces UOA entitlement + consent). Separate from source/execution/pairing/coding grants.

```text
<packaged-node> <runtime>/nessie-executor.cjs publish-deeptest-inference-grant --state-dir <abs paired-state> --engines ollama,codex,claude --confirm-inference
<packaged-node> <runtime>/nessie-executor.cjs deeptest-inference --inference-grant-file <abs paired-state>/deeptest-inference-grant.json
<packaged-node> <runtime>/nessie-executor.cjs revoke-deeptest-inference-grant --state-dir <abs paired-state>
```

- Engines: `ollama` (literal loopback), `openai` (`local-inference endpoint`), `codex`, `claude`. Local endpoints reject remote-weight markers + redirects. Coding engines pin owner-only `coding-sessions.json` (single executable, no custom args, required isolation flags). Config change requires re-publish. Forget removes grant; revoking source/execution does not.
- Grant file (owner-only, fixed name): `executorId`, `engines`, optional `ollamaContextLength`, `openaiConfigDigest`, `codingConfigDigest` (SHA-256; no creds/folders/URL/args). Shared mutation lock. Rechecked per request + paired authority file existence (never reads creds from it); active requests poll every **250 ms** and abort on withdrawal.
- Transport: v1 binding, NDJSON, first `hello`, 1 MiB in / 20 MiB out, unique request ids, categorical errors (no partial text as success).
- `hello` capabilities: `inference.models`, `inference.chat`.
- `inference.models` returns `{ id: "<engine>:<base64url name>", label, engine, model_digest, context_length|null, max_output_tokens|null, capabilities: [text, tools, thinking?] }`. Live local list; coding offers configured model or CLI default; unavailable engine omitted (no fallback).
- `inference.chat` req: `model_id`, `model_digest`, `messages` (text-only `ProviderMessage`, assistant `toolCalls`, tool `toolCallId`), `tools` (`toolName`, `description`, `inputSchema`), optional `context_length`, `max_output_tokens`, `thinking`, `reasoning_effort` (`low|medium|high`).
  - Ollama: requires **≥0.40.0**; sends `truncate: false`, `shift: false` ([upstream API](https://github.com/ollama/ollama/blob/v0.40.0/api/types.go)). Omitted `context_length` omits `num_ctx`; optional `--ollama-context-length <1..1000000>` pins DeepTest-only `num_ctx` (advertises `min(pin, arch)`; requests cannot raise; republishing without resets). Explicit `context_length` capped at advertised capacity. `openai` fails closed on unknown limit.
  - Omitted output limit uncapped; unsupported limits fail; no wall clock or rerun quota; physical overflow → `OUTPUT_BYTES_LIMIT`.
- Result: model id/digest, `content|null`, `reasoning|null`, `tool_calls` (`toolCallId`, `toolName`, `arguments`), `finish_reason`, `usage` (`input_tokens|null`, `output_tokens|null`). Local rechecks model identity before/after generation.
- Coding CLI isolation: private empty temp dir; persistence/hooks/plugins/MCP/native commands disabled. Claude: no native tools; config/debug/cache/temp redirected, `CLAUDE_SECURESTORAGE_CONFIG_DIR` points only to existing credential authority (or empty default); isolated auth-status check runs pre-prompt. Codex: OS read-only sandbox, rejects any native tool event, log/SQLite redirected, history/telemetry disabled. App tools returned as validated JSON only (never executed). Process guard handles parent death/tree teardown; stderr drained unretained; temp dir deleted on stop.
- Smoke test: `executor/scripts/deeptest-inference-smoke.ts --model <ollama model> --confirm-local-inference` (via `tsx`; Windows uses installed Node runtime + `NESSIE_EXECUTOR_PACKAGED_CLI=1` for DACL helper). Temporary synthetic pairing, cleaned up.

## Local source and test grants

Summary: one approved local workspace read-only via source grant, disposable-copy validation via separate execution grant, local/CLI inference via separate inference grant — never routed through Nessie hosted command storage. DeepTest retains inference + per-run active-testing approvals.
