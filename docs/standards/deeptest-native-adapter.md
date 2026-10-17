# DeepTest native adapters

Nessie's DeepTest source adapter is a local, read-only source boundary. DeepTest owns
the authenticated connection to its service, the project and review authority,
external-inference consent, active-testing authorization, findings, and report.
The adapter never calls Nessie's API and never creates an `ExecutorCommand` or
command receipt. Source bytes and read results therefore cannot enter Nessie's
hosted command-result persistence.

The human doorway is DeepTest's local executor configuration. In Nessie source
mode, DeepTest launches the packaged Node runtime and fixed bundle as a child
of its local connector.

```text
<packaged-node> <runtime>/nessie-executor.cjs deeptest-source --source-grant-file <absolute owner-only deeptest-source-grant.json>
```

The command is part of the same bundled `nessie-executor.cjs` entry point as the
ordinary daemon. Packaged builds apply the existing runtime-integrity check
before accepting a frame. Workspace support itself needs only Git plus a paired
folder whose local policy contains `file.list` and `file.read`; it does not imply
that Hyper-V, browser, command, coding, or network capabilities are present.
Linked Git worktrees are not supported in protocol version 1 because their
object database is outside the approved folder.

An executor is paired against one or more named host folders, so a review names
the host directory it expects and **that directory selects the folder**: the
`expected_source_root` of `source.snapshot` must equal one paired folder's
canonical path, and anything else is `SOURCE_UNAVAILABLE`. Nothing is guessed
and no folder is preferred, so an adapter cannot be handed a snapshot of a
different folder than the review was opened against. `hello` reports the folder
names as its `workspace_label`, which is what a person reads and what an agent
types as the first segment of a path.

Active execution is different: it runs inside a guest VM, which mounts one
workspace, so `deeptest-execution` refuses a grant that names more than one
folder rather than snapshotting whichever came first.

The source child receives one credential-free projection, never the paired
executor state or its directory. `deeptest-source-grant.json` contains exactly
`executorId`, `workspaceFolders`, and `descriptor`; each folder is a `name` and
its canonical host `path`, and the descriptor contains only its limits,
operation keys, profiles, revision and — when the policy names them — its
permitted programs and folder names. A grant file written before folders had
names carries a single `workspaceRoot` and is still read: the name is derived
from that directory. The file and its parent
must be owner-only, and the adapter accepts only that fixed filename by an
absolute path. It contains no API URL, connection epoch, machine key, native
helper path, or browser/Codex sandbox configuration.

Pairing and local-policy saves publish this projection under a cross-process
state mutation lock. A changed projection is removed before the authoritative
state changes and replaced only after that save succeeds. A connection-only
save preserves an existing valid, identical projection. If a failed policy save
or publication left the grant absent, later connection-only saves keep it absent.
Forgetting a pairing removes the projection before the paired state. Confirmed
Desktop cleanup also handles an orphan grant and removes remaining runtime drafts.
An existing pairing created by
an older release can publish or recover its projection through the same lock:

```text
"/absolute/path/to/nessie-runtime/nessie-executor-runtime" \
  "/absolute/path/to/nessie-runtime/nessie-executor.cjs" \
  publish-deeptest-source-grant --state-dir "/absolute/path/to/paired-state"
```

Replace the runtime and paired-state paths first. The command prints the absolute
source-grant path for DeepTest configuration and requires no global executable
or pre-existing shell variables.
Each existing-state write also compares the paired state it originally read
with the state inside the lock. A delayed connection or configuration write
therefore cannot restore policy after a newer update or recreate a forgotten
pairing. An interrupted writer may leave `executor-state-mutation.lock` behind;
it blocks further mutations. After confirming that Nessie Desktop, its executor
daemon, and executor configuration commands are stopped, the owner may remove
that exact lock file and run the publication command again. The implementation
never guesses that a lock is stale or removes one automatically.

## Transport and binding

The child reads one JSON object per line from standard input and writes one JSON
object per line to standard output. An input frame is at most 1 MiB and a
serialized UTF-8 output frame is at most 20 MiB. The output ceiling supports
every admitted 2 MiB file even when JSON escaping expands each byte; a larger
multi-file answer becomes a typed `OUTPUT_BYTES_LIMIT` incomplete receipt. There is no local
listener, shell-string field, executable field, URL, credential, provider key,
or model operation in the source adapter. Closing standard input ends the adapter and releases every
snapshot. Snapshot bytes exist only in the child process's bounded memory, so
an abrupt process death leaves no source cache on disk.

Every request contains this exact base:

```ts
type Base = {
  account_id: string
  operation: string
  project_id: string
  protocol_version: 1
  request_id: string
  review_id: string
  session_id: string
}
```

The first request must be `hello`. Its account, project, review, and session
become the process binding. Every later request repeats all four and a mismatch
is `BINDING_MISMATCH`. DeepTest authenticates the remote connector before it
maps a file-plane call to this child; the repeated local binding prevents a
later frame or reused snapshot handle from crossing reviews.

Success and partial coverage use:

```ts
type Result = {
  protocol_version: 1
  request_id: string
  result: Record<string, unknown>
  status: 'ok' | 'incomplete'
}
```

An error uses:

```ts
type ErrorResult = {
  error: { code: string; message: string; retryable: boolean }
  protocol_version: 1
  request_id: string
  status: 'error'
}
```

The operation shapes are exact; unlisted keys are rejected.

| Operation | Additional request fields | Result |
| --- | --- | --- |
| `hello` | none | `capabilities`, `executor_id`, `protocol_version`, `workspace_label` |
| `source.snapshot` | `expected_commit` (40 lowercase hex), `expected_source_root` (absolute local path) | `snapshot_id`, `commit`, `manifest_digest`, `working_tree_state`, `coverage` |
| `source.inventory` | `snapshot_id`, optional decimal `cursor`, optional `max_entries` (1–500) | snapshot facts, `entries`, and `next_cursor` |
| `source.read` | `snapshot_id`, `paths` (at most 256) | one result for every requested path |
| `source.release` | `snapshot_id` | `released: true` and the released id |

The capability list in version 1 is exactly `source.snapshot`,
`source.inventory`, `source.read`, and `source.release`.

## Snapshot and coverage

`source.snapshot` resolves the configured workspace and DeepTest's settled
local source root again and requires them to be the same repository root. Before
any Git command it validates local config plus HEAD, refs, reftable, shallow,
packed-refs, and the complete object database as contained ordinary metadata.
This rejects crafted pointers, metadata links, config includes, shared object
databases, and linked worktrees. Every Git call fixes `--git-dir` and
`--work-tree`. Git runs with
system/global config, replacement objects, lazy promisor fetch, credential
prompts, pagers, fsmonitor, and optional locks disabled. The adapter requests no
remote operation.

The adapter pins `HEAD` by commit and reads the exact tree's blobs by immutable
object id. Each admitted blob is hash-verified and retained in memory. The
manifest digest covers the commit, every inventory entry, every exclusion, and
the clean/dirty state observed before and after the snapshot. A changed commit
or changed dirty state during capture is `SOURCE_CHANGED`; uncommitted files are
not part of the snapshot, and `working_tree_state: 'dirty'` tells DeepTest to
say so. Because `expected_commit` is mandatory, the declared scope is that
committed tree and dirty metadata remains informational rather than making the
requested committed scope incomplete.

The inventory includes every encountered tree entry. Each entry contains
`status: 'readable' | 'excluded'`, byte count, digest when available, UTF-8 path
or base64 path bytes, and an exclusion reason. Version 1 reasons are
`binary_file`, `content_not_utf8`, `file_too_large`, `path_not_utf8`, `path_unsupported`,
`snapshot_byte_limit`, `submodule`, `symbolic_link`, and `unsupported_mode`.
Any excluded entry makes snapshot, inventory, and affected reads
`status: 'incomplete'`; consumers must not present whole-repository coverage.

An individual file is capped at 2 MiB and admitted snapshot content at 128 MiB.
Serialized protocol frames and normal runtime bookkeeping add to process RSS.
The tree is capped at 10,000 entries, an inventory page at 500 entries, a read
at 256 paths, and returned content at 16 MiB. Hitting a whole-tree bound refuses the
snapshot with `SOURCE_INVENTORY_LIMIT`. Hitting the read-content bound returns
an incomplete `READ_BYTES_LIMIT` receipt so the caller can split the request.
Missing and excluded requested paths each receive their own excluded result;
none disappear from the answer.

## Authorization ownership

The paired Nessie root and local `file.list`/`file.read` policy are the source
grant ceiling. The adapter rereads the credential-free source grant for every request and between
blob loads; a changed root, executor, policy revision, or withdrawn capability
invalidates access. Revocation clears retained snapshots, and transport closure
releases them. These grants allow no provider inference and no live execution. DeepTest
must retain its separate, user-visible provider/material policy and active-test
authorization. This adapter cannot write, promote, run a command, open a
browser, dial a URL, patch assessed code, or commit it.

## Native execution grant

Source access remains read-only. It never creates or implies a native execution
capability. An owner must separately opt in to active testing before the local
executor publishes `deeptest-execution-grant.json`. The owner-only file is read
only through its absolute fixed filename and carries exactly the executor id,
workspace root, descriptor (operations, profiles, limits, and revision), local
VM runtime paths, and the browser allowed-origin policy. It contains no hosted
API endpoint, machine key, connection epoch, provider credential, private browser
profile, or Codex authentication material.

The state mutation lock protects execution grants together with source grants.
Any descriptor, workspace, VM runtime, or browser-policy change removes the
execution grant before the paired state changes; forgetting the pairing does
the same. A delayed paired-state save still compares its original state while
holding that lock, so it cannot resurrect a revoked grant. Each native
execution request carries per-run ROE scope, expiry, and stop metadata
separately; those are not durable opt-in configuration.

Publish with `publish-deeptest-execution-grant --state-dir <paired-state>
--confirm-active-testing`; revoke with `revoke-deeptest-execution-grant
--state-dir <paired-state>`. Both commands use the same packaged Node and
executor bundle shown for source publication above. Revocation removes the
execution grant without granting or withdrawing source access.

## Local command and browser protocol

The separate `deeptest-execution --execution-grant-file <absolute path>` command
is a machine-only interface for DeepTest's connector. Its human doorway is
DeepTest's active-testing setup; publishing the local grant does not authorize
a particular assessment. The source command and grant remain unchanged.

Execution uses the same version-1 account/project/review/session binding over
standard input/output, with a 1 MiB input and 2 MiB output ceiling. `hello`
reports enabled capabilities separately from the protocol's supported verbs.
Requests select `execution.command.run`, `execution.browser.open`,
`execution.browser.observe`, `execution.browser.act`, or `execution.release`.
Commands use a program and argument array, never an interpolated shell string.
Command guests have no network egress. Browser actions reuse the executor's
closed action grammar and its restricted origin proxy.

Starting a command or browser requires the reviewed commit, its exact
`sha256:` manifest digest, and an unexpired ROE containing the run's scope,
allowed origins, and stop id. The origin list may narrow the local grant;
it cannot widen it. A run cannot replace its ROE, stop id, or snapshot tuple. A command or
browser executes through the existing guest manager in a disposable workspace.
The adapter admits only a clean, complete source snapshot matching that tuple.
It materializes the snapshot's retained blob bytes into a temporary private
tree, then gives the guest manager a copy of that tree. Ignored files, local
credentials, Git configuration, hooks, and object history never enter the
guest. The temporary source is removed before startup; the resulting lease's
exact paths and bytes are checked against the snapshot. Changed copies and
snapshots with exclusions are refused. Cancellation and failed preparation
release temporary files and the lease.

The child monitors grant revocation and ROE expiry, including while an opened
browser is idle. Release and transport closure stop active managers. A failed
release remains retryable cleanup work and does not report success. Denied
capabilities and failed execution are incomplete validation, never a clean
security result. Runtime availability remains a prerequisite; the protocol
does not supply an unisolated host fallback. Tool results return directly to
DeepTest and never enter Nessie's hosted command-result store.

## Inference grant and protocol

DeepTest may separately use the executor's local models and configured Codex or
Claude Code login as inference engines. This is a machine-only interface whose
human doorway is DeepTest's provider picker. DeepTest authorizes the current
user through its UOA entitlement and retains provider/material consent. A source
grant, execution grant, pairing, or coding permission does not enable inference.

Publish the separate local grant with the installed runtime and bundle:

```text
<packaged-node> <runtime>/nessie-executor.cjs publish-deeptest-inference-grant --state-dir <absolute paired-state> --engines ollama,codex,claude --confirm-inference
<packaged-node> <runtime>/nessie-executor.cjs deeptest-inference --inference-grant-file <absolute paired-state>/deeptest-inference-grant.json
<packaged-node> <runtime>/nessie-executor.cjs revoke-deeptest-inference-grant --state-dir <absolute paired-state>
```

Choose only engines wanted on this computer: `ollama`, `openai`, `codex`, and
`claude`. Ollama uses the existing literal loopback transport; `openai` requires
the separately configured local endpoint described by `local-inference endpoint`.
Both reject remote-weight markers and redirects. Coding engines require an
existing owner-only `coding-sessions.json` configuration with that agent, a
single executable command and no custom arguments; unsafe wrappers and older
CLIs lacking the required isolation flags are unavailable. The grant pins those
configurations. Changing one requires publishing again. Forgetting the pairing
removes the inference grant; withdrawing source or execution alone does not.

The fixed owner-only filename contains `executorId`, `engines`, optional
`ollamaContextLength`, and, when needed, `openaiConfigDigest` and `codingConfigDigest`. Digests are SHA-256
pins of the normalized protected configuration. It contains no credentials,
repository folders, endpoint URL or native arguments. Publication and revocation
share the paired-state mutation lock. Every request rechecks the file and
configuration and the paired authority file's owner-only existence; it never
reads credentials from that file. A running request checks every 250 ms and
aborts on withdrawal. Desktop Forget revokes all three native grant files
before deleting that authority, and its existing doorway also handles orphan grants.

The child uses the source protocol's version-1 account/project/review/session
binding, strict newline-delimited JSON, first `hello`, 1 MiB input frames and
20 MiB serialized output frames. Success uses `status: 'ok'` plus `result`;
failure uses a categorical error and never returns partial text as a completed
generation. Request ids cannot repeat in a child. No listener, hosted Nessie
command, receipt journal, source cache or conversation store is involved.

`hello` returns `executor_id`, `protocol_version` and capabilities
`inference.models`, `inference.chat`. `inference.models` returns `models` with
`id`, `label`, `engine`, `model_digest`, nullable `context_length`, nullable
`max_output_tokens`, and `capabilities` (`text`, `tools`, optionally `thinking`).
Ids encode the engine and native model name as `<engine>:<base64url name>`;
the digest is a separate exact revision pin. The local model list is live;
each coding engine offers its explicitly configured model, or its CLI default.
An unavailable engine contributes no models and never causes fallback.

`inference.chat` requires `model_id`, `model_digest`, `messages` and `tools`.
Messages use `@nessie/schemas` text-only `ProviderMessage` shapes, including
assistant `toolCalls` and tool `toolCallId`; tools use `toolName`, `description`
and `inputSchema`. Optional fields are `context_length`, `max_output_tokens`,
`thinking`, and `reasoning_effort` (`low`, `medium`, `high`). An omitted context
preserves the owner's Ollama context configuration by omitting `num_ctx`; the
advertised architectural capacity is metadata, not a physical allocation.
An owner can publish `--engines ollama --ollama-context-length 32768
--confirm-inference` to configure a DeepTest-only physical allocation. This
optional positive integer is at most 1,000,000 and is accepted only with the
Ollama engine. Its catalog advertises the smaller of that allocation and the
model's architectural capacity; omitted request context then pins this
allocation through `num_ctx`. Requests cannot raise it. Publication without
the option restores the daemon's default behavior. This does not alter the
global Ollama service or its model files. An explicit request context remains
bounded by the advertised capacity. OpenAI-compatible
inference uses the owner's configured context; an unknown local limit fails closed.
DeepTest requires Ollama 0.40.0 or later and sends `truncate: false` and
`shift: false`, so a physical context overflow is a failed request rather than
a successful review of silently shortened input. These fields are supported
by the [pinned upstream API](https://github.com/ollama/ollama/blob/v0.40.0/api/types.go).
An omitted output limit is uncapped by the adapter. Explicit unsupported limits
fail, and there is no generation wall clock or hidden rerun quota. Physical
output bounds return `OUTPUT_BYTES_LIMIT`, never a successful review.

The result contains the model id/digest, nullable `content` and `reasoning`,
`tool_calls` (`toolCallId`, `toolName`, `arguments`), `finish_reason`, and
`usage` with nullable `input_tokens`/`output_tokens`. Local models use the one
existing backend stream and recheck model identity before and after generation.
Coding CLIs run in a private empty temporary directory, with session persistence,
hooks, plugins, MCP and native commands disabled. Claude has no native tools;
Codex also uses its OS read-only sandbox and refuses any native tool event.
Neither receives an assessed repository path. Application tools are proposed
as strict JSON data, validated against the supplied names, and returned to
DeepTest for its own authorization/execution. They are never executed by the
coding CLI. CLI usage is returned when reported and otherwise remains null.

Claude's config, debug, caches and temporary files are redirected into that
disposable directory. Its native `CLAUDE_SECURESTORAGE_CONFIG_DIR` points only to
the existing credential authority (or its empty default selector), preserving
the existing credential file/keychain identity without copying credentials.
An isolated local auth-status check must succeed before any prompt is sent;
older CLIs that cannot keep these stores separate are unavailable. Codex pins
its log and SQLite directories there and disables history and telemetry.

The existing coding-agent process guard handles parent death and process-tree
teardown. Stdin/output closure, SIGINT/SIGTERM and local grant withdrawal stop
active inference. CLI stderr is drained without retention, and the temporary
directory is removed after the child stops. DeepTest's project retention and
deletion contract remains authoritative for any account-visible result.

The owner-invoked `executor/scripts/deeptest-inference-smoke.ts --model
<installed Ollama model> --confirm-local-inference` creates a temporary synthetic
pairing, exercises the real grant publisher and native hello/models/chat path,
then revokes and deletes it. Run it with the repository's `tsx` loader; on
Windows use the installed executor Node runtime with
`NESSIE_EXECUTOR_PACKAGED_CLI=1` so its adjacent helper verifies actual DACLs.
It never touches an existing pairing or selects a paid coding engine.

## Local source and test grants

DeepTest may read one locally approved workspace and, under a separate grant,
validate in its disposable copy through packaged child-process adapters;
source and results never use Nessie's hosted command path. DeepTest retains
separate inference and per-run active-testing approvals.
