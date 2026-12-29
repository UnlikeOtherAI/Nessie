# Local Ollama agents — verification record

This capability is an explicit `local_device` generative lane for a
person-owned agent on that same person's host. It is not the older
`delegate_local` executor tool proposal. The worker retains prompt assembly,
tool authorization, approvals, disclosure, checkpoints and messages; a local
host is only a bounded inference processor.

## Safety checks currently exercised

`DATABASE_URL=… pnpm exec turbo run test:context-integration --filter=@nessie/api`
includes `local-inference-binding-prepare-db.test.ts`, real-database coverage of
choosing a local model with no step on the computer: the owner prepares a
`pending` binding (no challenge is issued) and their Save pins it; an
organisation admin who may edit the agent, or another member binding their own
agent, gets `OWNER_CUSTODIAN_MISMATCH` on somebody else's computer, and the
admin's Save of the owner's prepared binding is refused; a model name or
manifest digest the computer does not report, or an inventory older than a
minute, gets `MODEL_NOT_LOCAL`. The removed confirmation routes answer 404.
`local-inference-binding-team-boundary-db.test.ts` keeps preparation inside the
selected team.
`local-inference-team-share-db.test.ts` covers [shared computers](../standards/local-ollama-agents.md#shared-computers):
only the owner's own computer with **Everyone in {team}** on shares a
team-visible agent (not a person or project share, another team, a private
agent, someone else's computer or a removed one), and a teammate's availability
reads `not_shared`, then online with the computer's label, then `busy` while
the slot is held. The worker's `test/db/local-inference-team-share.test.ts`
(`pnpm --filter @nessie/worker test:db`) runs a teammate's admission through
the real binding, run-proof and recipient checks, and turns the share off
between admission and dispatch.
The headless `pnpm --filter @nessie/admin test:e2e:local-ollama-agents` journey
uses an in-memory viewer for the default fixture. Before exercising controls it
waits for both the private conversation and its model chip to show the plan.
Set `LOCAL_OLLAMA_SCREENSHOTS` to an absolute evidence directory outside Git.
The journey renders the picker's share line before and after sharing (with its People-tab
link) and a teammate's *shared*, *busy* and *not shared* badges
(`team-share-picker-*.png`, `teammate-*.png`). It also chooses a model whose
computer reports no context window, enters it under the model and checks the
one `PUT …/model-context` (`local-model-context-*.png`; original desktop and
phone captures remain linked from [the evidence index](evidence/local-model-context/README.md)). The
context rule itself is covered by `api/test/local-inference-binding-prepare-db.test.ts`
(`CONTEXT_REQUIRED`, owner-only entry, a reported context never overridden)
and `api/test/local-inference-binding-reconfiguration-db.test.ts`.

The `?context=manual` scene holds the mock save until **Refuse context save**
or **Finish context save**. Retry after a refusal, then switch between Mystery
and Studio, which offer the same model on different computers. Check that the
field keeps the rejected value on its computer and starts empty on the other.
Expect one inline error after a refusal. Start another save on Mystery, choose
Studio before the response, then finish the pending save. Studio must stay
selected with an empty field. `admin/test/agent-model-context.test.tsx` covers
the mutation and editor autosave independently of browser keyboard support.
On web, iOS and Android, choose an unreported model on an existing agent,
change its name and save the window. Expect one name update, then a single
binding preparation for the selected computer. Repeat on a new private agent.
Create waits for the window. A reported window needs no entry. The native
model cases are `agent-model-context` and `AdminAgentModelContextTest`.

The native Windows suite verifies that private writes retain the account SID
as owner and refuse broad DACLs when normalizing an elevated creator's owner.
`executor/test/local-inference-poll-reservation.test.ts` holds a Windows
coordinator mutation while a second host receives an idle response. It proves
the busy release retains its request token, retries it and frees shared capacity
without restarting either host or discarding an uncertain generation.
`executor/test/local-inference-lock-recovery.test.ts` releases a second host's
mutex after shape validation but before its native DACL read. It also retains
live and replaced locks and propagates I/O and unsafe-DACL refusals. Set
`NESSIE_TEST_NATIVE_SECURITY_HELPER` to the built Windows helper for the focused
run to use real private DACLs and the native missing-path wire result. The native
Windows suite independently distinguishes file/path absence from access denial.

The 2026-09-21 shared-resource checks add real independent-process coordinator
competition and restart recovery (`executor/test/local-inference-coordinator.test.ts`),
lost-poll replay and same-host capacity greater than one
(`executor/test/local-inference-host.test.ts`), and two Prisma-client admission
competition (`packages/runtime/test/local-inference-resource-admission.test.ts`).
The API fixtures cover exact poll replay, paused replay refusing invocation,
owner-only capacity, shared pause, stale control revisions, and rejection of
cross-organisation enrollment for one resource key. Configured Ollama account
search fixtures cover fixed endpoints, credential errors and exhausted quota
without fallback.

Those focused fixtures passed through Turbo with an exported dedicated
`DATABASE_URL`; temporary test file lists were restored after each focused run.
Executor, runtime, schemas and host-protocol typechecks passed. Full Windows
executor tests still require the packaged state-security helper and symlink
permissions; unrelated browser/session and queue-fence suites stalled in this
checkout. This record does not claim installed native runtime, live Ollama,
real Ollama account search or end-to-end task-set research verification.

From the repository root, with dependencies installed:

```powershell
pnpm --filter @nessie/executor exec node --test --import tsx test/ollama-observed.test.ts
pnpm --filter @nessie/executor exec node --test --import tsx test/local-inference-host.test.ts
pnpm --filter @nessie/executor exec node --test --import tsx test/local-inference-receipts.test.ts
pnpm --filter @nessie/api exec tsx --test test/local-inference-attempt-result-route.test.ts
pnpm --filter @nessie/runtime exec node --test --import tsx test/uoa-live-entitlements.test.ts
pnpm --filter @nessie/runtime exec node --test --import tsx test/local-inference-policy.test.ts
pnpm --filter @nessie/admin exec node --test --import tsx test/local-inference-run-restart.test.ts
pnpm --filter @nessie/local-inference-host exec node --test --import tsx test/protocol.test.ts
pnpm --filter @nessie/worker exec node --test --import tsx src/run/execute/local-inference-binding.test.ts
cargo test --manifest-path desktop/src-tauri/Cargo.toml --lib local_inference
```

Results on 2026-09-20:

- `ollama-observed.test.ts`: 4 passed — read-only tags/show discovery, official
  remote markers, changed output digest, malformed/oversized observations.
- `local-inference-host.test.ts`: 9 passed — typed literal-loopback chat relay,
  signed heartbeat framing, per-chunk remote-marker rejection, and encrypted
  receipt replay without re-running an ambiguous model call. The live-shaped
  cases also cover Ollama's empty terminal content, disabled separate thinking,
  and models that do not report a context size.
- `local-inference-receipts.test.ts`: 2 passed — exact durable replay is
  idempotent, conflicting replay is rejected and expired protected receipts are
  not replayed.
- `local-inference-attempt-result-route.test.ts`: 4 passed — late and
  wrong-model receipts are fenced, an exact terminal replay is acknowledged,
  and a conflicting terminal replay is rejected.
- `uoa-live-entitlements.test.ts`: 6 passed — active link, authoritative denial
  and unavailable UOA authority remain distinct.
- `local-inference-policy.test.ts`: 2 passed — only the typed setting key is
  administrator-authored and its value is a boolean.
- `local-inference-run-restart.test.ts`: 2 passed — only an exact,
  server-authored local-host failure may render the fresh-run Restart control;
  malformed metadata cannot create it.
- `protocol.test.ts`: 4 passed — canonical signatures verify for executor and
  Desktop key encodings; endpoint ordering and conflicts stay deterministic.
- `local-inference-binding.test.ts`: 2 passed — admission pins exactly one
  binding revision/host epoch tuple and rejects a conflicting retry.
- `run-inference.test.ts`: 6 passed — a `local_device` pin is rejected at the
  provider boundary rather than resolving through the Ledger/cloud route.
- Desktop `local_inference`: 4 passed on Windows — native controls reject
  document/foreign-origin callers, release origins require TLS, a protected
  machine-key rotation advances both local fences, and the enrollment export is
  a public Ed25519 SPKI PEM only.

The direct Desktop bridge uses DPAPI for the current Windows user and native
Keychain/Secret Service stores on macOS/Linux; it has no plaintext fallback.
It creates or rotates its key only after an OS-native confirmation, stops on
Desktop exit, and exposes no general process or fetch command. Its host-loop
requests are machine-signed. Choosing a model asks nothing of Desktop.

## Transport retention and recovery

`api/test/local-inference-run-lifecycle-db.test.ts` exercises real signed polling,
acceptance, frame and result routes against a dedicated migrated database. It
holds a terminal run write on a second Prisma client and observes the poll's
database lock wait before committing; no request or physical admission may escape.
The cases also cover cancelled and parked runs, expired leases, settlement-only
poll replay, physical capacity retained after server fencing, and exact completed
receipt replay after run termination. The focused API `test:context-integration`
gate includes these cases and the existing control/frame/result/replay regressions.
`worker/test/db/local-inference-dispatch-lifecycle.test.ts` verifies the admitted
deadline in the encrypted request, immediate timeout/cancellation of queued work,
genuine drain recovery and no request creation for an inactive run. It is included
in the worker's `test:generic-workers` gate. Both gates run through Turbo with an
exported dedicated `DATABASE_URL`; a skipped database suite is not evidence.

Each attempt is bound to a canonical request digest, its selected model digest,
and a deterministic invocation id. Retrying the same logical request reuses
that receipt rather than starting another Ollama call or creating another tool
effect. The server accepts a receipt only before its deadline and only for the
pinned model digest. It keeps encrypted terminal attempts and acknowledged
frames for at most one hour; the API maintenance sweep holds a cluster-wide
lock while it clears that bounded transport state, including data for hosts
that never reconnect. A `response.error`
frame is an error delivery, never an empty successful answer. Live local text
uses the ordinary SSE redactor and emits its held tail exactly once after the
receipt completes.

`api/test/local-inference-frame-replay.test.ts` fills the eight-frame window,
replays the committed eighth frame after a lost acknowledgement, and verifies
that replay consumes no additional credit. Changed bytes at the same sequence
remain fenced, a ninth new frame waits for acknowledgement, and an inactive
attempt cannot accept replay. These route fixtures use fresh signed envelopes
while retaining the exact attempt, dispatch fence, frame sequence and digest.

The agent list, agent detail header and addressed-agent conversation drawer
consume the server-derived availability projection only when the record has a
local binding. They reuse `PresenceBadge` for online/offline/unknown readiness,
keep it separate from human Presence, and offer the registered Model repair
link only to the agent's owner/custodian. The channel drawer is a single-agent
surface, so it does not turn a roster or mention picker into one request per
agent.

In the Channels menu, compact local-readiness dots sit at the bottom-right
corner of the agent avatar, with the same offset and separating ring as human
presence. This covers agent DMs, starred agents and the Personal Assistant,
including local bindings and ChatGPT plans. The headless local-Ollama journey
checks the avatar position for both online and offline readiness; conversation
headers retain their existing status and repair controls.

The general type checks run through the workspace packages.

## Required release-gate coverage

The complete release suite must additionally run with `DATABASE_URL` explicitly
set and through Turbo, for example:

```powershell
$env:DATABASE_URL = 'postgresql://nessie:nessie@127.0.0.1:5432/nessie_test'
pnpm exec turbo run test --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/executor
pnpm --filter @nessie/worker build
```

It must include the reconciled stop-ship matrix: missing provider provenance,
UOA denied versus unavailable, prepare/Save/policy races, host key rotation,
remote Ollama markers, endpoint conflict, receipt expiry/replay, malicious tool
calls, upgrade rollback fencing and a no-op capability smoke. Browser and
native work must be inspected in headless Playwright; screenshots belong under
`e2e/screenshots/local-ollama-agents/`. Windows verification does not establish
macOS or Linux native support.

## Real Ollama boundary

Do not pull, delete, alter configuration, stop, or otherwise mutate a person's
Ollama installation. A real-device check is read-only and only follows the
owner's own selection: list the selected literal loopback endpoint and make the bounded
synthetic no-op inference probe.

Run the opt-in product-host smoke with:

```powershell
pnpm --filter @nessie/executor smoke:local-ollama
```

On 2026-09-20 it autodetected 11 models on the installed Ollama 0.34.1,
selected the smallest structurally local text model (`gemma4:12b`), and passed
one bounded 24-token attempt through `LocalInferenceHostLoop`. The terminal
receipt was local-only, its content matched the acknowledged stream exactly,
and its finish reason was `stop`. The smoke issued only the product's bounded
version/tags/show discovery requests and one `/api/chat`; it did not pull,
create, rename, delete, reconfigure or stop any model or daemon.

## Durable browser evidence

### Endpoint-scoped Strata picker labels

For the bounded friendly-label regression, set `STRATA_PICKER_BASE_ROOT` to an
extracted base source archive and `STRATA_PICKER_EVIDENCE_DIR` to a durable
directory outside the checkout, then run:

```powershell
node admin/e2e/local-ollama-agents/run-strata-picker.mjs
```

This runs the actual base and final `listLocalInferenceModelOptions` functions
with deterministic database/authority dependencies, then supplies their outputs
to the existing fixture's shared `AgentModelField`. It first verifies every
`admin/src` file is identical between the two archives. At 1280×800 and 390×844,
the same daylight picker searches for `Qwen`: the base opaque endpoint name
has no match; the final `Strata · qwen3.8-flash-next-gsq-rco-iq3_s` option is
searchable under OpenAI API. Selecting it and pressing Save must prepare the
original endpoint-scoped ID and manifest, then PATCH the prepared binding.

The runner writes only the paired picker screenshots and a JSON report with
source hashes, API outputs, calls, browser errors and HMR server shutdown.
It starts a fresh source HMR server and checks `@vite/client`; no admin bundle
is needed. The fixture Save and API boundary are mocked, so this proves neither
live authorization nor installed-host recovery, inference or a production save.
The organization-enrollment database gate supplies the separate server proof.

Run the deterministic headless component/API-boundary proof with the worktree's
configured ports:

```powershell
pnpm --filter @nessie/admin test:e2e:local-ollama-agents
```

It covers the browser's no-scan doorway and friendly online/offline/unknown
states, shared Connections/executor host controls, Save preparing and pinning
the exact model binding with no approval step, list/detail availability and editable team versus
inherited locked-person policy. It also checks keyboard reachability at phone
width. Screenshots are written to `e2e/screenshots/local-ollama-agents/` and
uploaded by `Browser Suites` as `local-ollama-agents-screenshots`.

The fixture is preview-only under `NESSIE_LOCAL_OLLAMA_AGENTS_E2E_FIXTURE=1`
and never appears in an ordinary production bundle. It exercises real shared
admin components over deterministic API responses; it intentionally does not
claim a live Ollama, native shell, executor or UOA integration check.
