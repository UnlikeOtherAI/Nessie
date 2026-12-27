# Local Ollama agents

**Scope:** Person-owned agents (and private copies of built-ins) pinned to Ollama or OpenAI-compatible local model servers on a paired executor or Nessie Desktop (`@nessie/local-inference-host`, `worker/src/run/execute/local-inference-recipient.ts`, `@nessie/team-admin`). `local_cli` (Claude Code / Codex) shares these rules ([local-cli-engines](local-cli-engines.md)).
**Gate:** `test:local-inference-reconnect`, `test:local-usage-recovery` (`@nessie/worker`, Turbo, `--concurrency=1`, migrated `DATABASE_URL` + test encryption ring); [local-ollama-agents tests](../testing/local-ollama-agents.md).

## Authority and scope

- **Owner-host-only:** agent owner (or built-in's private-choice user), host custodian, and UOA subject are the same person. Team policy enables setup via typed setting cascade (org/team/person) without discovering machines, selecting models, granting access, or activating agents.
- **Live UOA decisions:** `allowed`, `denied`, `unavailable` are distinct; `unavailable` fails closed for new disclosure without fabricating revocation.
- **Built-ins:** shared row; binding stores `scope_user_id` (must equal custodian; ≤1 active per `(agent, person)`), referenced by `model_subscription_agent_grants.local_inference_binding_id`. Prepared/saved by that person alone; active only in sole-reader conversations (else shared model). Switching to another/shared model revokes binding. Ownership/key changes fence binding + older host epochs. Live local-model setting checked at every use.
- **Server types:** Ollama or OpenAI-compatible server reporting its own models (same signed `local/ollama` lane id; vision mirrored per model, inline bytes only).

## Shared computers

Covers local weights only (not personal ChatGPT hosts; [team Codex](local-cli-engines.md#funding-and-sharing) has independent grants).

- **Predicate (`localInferenceTeamShareAllows` in `@nessie/team-admin`):** person-owned, team-visible agent in selected team whose owner = custodian; physical local-weights host; unremoved/unrevoked executor paired by that owner with `ExecutorTeamAccess` + `everyone` on. Private agents, built-in choices, and project-only shares never qualify.
- **Per-run check:** non-owner turns check share before preparing authority (refuse `not_shared` — *not shared with this team*). Run proof = asking teammate's (`preparePersonalInferenceRunAuthority`); editor proof = one of owner's open team sign-ins; share rechecked in dispatch txn (`sourceStillAuthorized`). No cloud fallback.
- **Sender & triggers:** prompt sent as asking teammate (only what they can read; owner sees nothing). Unattended team-wide triggers carry creator's `authorizerOrigin` (owner-armed runs w/o share; teammate-armed requires share + teammate readability).
- **Disclosure, funding, slots:** teammates see computer label w/ `sharedWithTeam` (*Runs on {computer}, shared with your team*; hides owner name). Free (`local_device`, no Ledger credits/budget alerts); usage/audit name teammate. Shared FIFO slots (default 1; busy shows `busy`; 5 min pickup deadline).

## Selection and Save

- **Discovery:** read-only, user-initiated, literal loopback Ollama only (never starts Ollama, scans LAN, alters models/firewall/proxy, or follows server URLs). Browser never scans host.
- **Locality:** non-empty manifest digest + local metadata + empty Ollama `remote_host`/`remote_model`; rechecked pre- and post-generation. Unknown locality ineligible; remote models never chosen.
- **Follow running models (`followRunningLocalModels`):** inventory heartbeats mirror digest, context, capabilities, and output ceiling onto active bindings (same name, or sole running local model updates binding + agent model name). Toolless models still run with 0 tools. Changes bump binding revision (fences in-flight runs).
- **Context.** Use the reported window (`context_length` or lower `num_ctx`, OpenAI-compatible served window ≤ training context). If absent, the owner enters it via `PUT /api/v1/inference/local/hosts/:hostId/model-context` (`local_inference_model_contexts`). A reported value always wins. Never substitute the protocol maximum. The agent editor keeps an incomplete selection visible and saves unrelated edits separately. Create and binding preparation wait for the window. Saving a window refreshes the binding only if the same model on the same computer is still selected. The API rejects missing context with `CONTEXT_REQUIRED`.
- **No machine-side confirmation:** `POST /api/v1/inference/agents/:agentId/local-inference/prepare` creates `pending` binding iff caller=custodian+owner (else `OWNER_CUSTODIAN_MISMATCH`), host active, setting+live entitlement allow, model+digest observed ≤1 min ago (else `MODEL_NOT_LOCAL`).
- Save activates atomically via `activateLocalInferenceBinding` (`@nessie/team-admin`), re-proving saver, custodian, agent edit rev, host auth rev + epoch, policy version, setting, entitlement, inventory. Legacy `consented_pending_activation`/consent cols stay unused.

## Execution and storage

- **Fail-closed free lane:** no cloud fallback for main or utility calls. `billingSource = local_device` (`admitRunFunding` sets `organizationPays` once for gate + probe). Conversation title keeps interim first line ([reply-threads](reply-threads.md)). Closed provenance required on every provider input component (unclassified refuses persistence/delivery). Recipient entitlement re-read at dispatch.
- **Encryption & deadlines:** attempts/receipts encrypted, epoch+deadline-fenced, idempotent (frames unstored). 5 min pickup (`local_pickup_deadline`); unbounded gen while alive (`WORK_IDLE_LIMIT_MS`→`work_idle`, [tech-and-run-budgets](tech-and-run-budgets.md)); day-long `LOCAL_ATTEMPT_BACKSTOP_MS`; Stop/Pause→`cancelled`.
- **Locking:** claim/replay/accept/results lock owning run before attempt (running, uncancelled, live deadline+lease; completed receipts stay replayable). Timeout/cancel fences delivery leaving slot occupied until terminal proof. Worker drain preserves invocation.
- **One WebSocket (`GET /api/local-inference/daemon/socket`):** signed challenge→`connected`+`connectionId`; later msgs signed over `{connectionId,body}` + purpose + in-memory seq. Only handshake + 20 s inventory heartbeat touch DB.
- Reconnect 1 s→30 s jittered under **same** epoch (new process only claims new epoch). Server pushes `attempt_available` (incl. sibling hosts) & `control` via `nessie_local_inference` (`queued`,`leased`,`result`,`cancelled`) + 1 min reconciliation sweep.
- **Streaming relay:** unstored frames via `/api/internal/local-inference/channel` (`NESSIE_INTERNAL_SERVICE_SECRET`; embedded in-process). Only DB write = 1 `firstFrameAt` stamp. Host coalesces (150 ms or 4 KiB, split on reasoning/text switch; last `final`; dropped frames never fail gen).
- Receipt is sole capture (publishes missing tail) w/ `generationMs`. Natural terminal+EOF alone prove stop. Diagnostics: attempt id, termination-proof flag, closed codes, HTTP status only.
- **Thinking:** shown turn w/ effort≠`none` asks Ollama `thinking` models (`reasoning_text.delta`→`reasoning`; silent never asks; per-model levels unused, [inference-reasoning](inference-reasoning.md)). OpenAI-compatible `enable_thinking` sends `reasoning_effort` (shown) or `chat_template_kwargs` off (silent).
- **Completion review:** continues main call prefix (no thinking, `follow_up_review` usage, strict schema + 1 retry, no Jev, no response-format field).
- **Hostile tool calls:** invocation-scoped IDs enter normal schema/auth/approval/ledger gates (unknown tool or non-object args relayed as `_malformedArguments` get correctable result; only nameless call or empty `tool_calls` finish is protocol error).
- **Failure codes:** `lease_expired` (distinct from `deadline_exceeded`; pre-`acceptedAt` = did not confirm receipt, post-`acceptedAt` = stopped confirming) vs pickup/unfinished/bad-response/config-changed. Only restart-like errors retry transiently. Usage recorded `local_device`.
- **Recipient check (`localInferenceRecipientRefusal`, `local-inference-recipient.ts`):** live binding + recipient checks run together (uncached). Sender (owner, or asking teammate on shared computer) must read every source in consumed basis (computer ≠ recipient; authors govern sharing/export/external writes, [private-conversation-lineage](disclosure-boundaries/private-conversation-lineage.md)).
- Refusal log `local_inference.recipient_refused` (run id + reason only): source permission, `requester_identity`, `identity_authority_unavailable`, `local_configuration`.
- **Standing grant:** Save proves exact sign-in; later runs admit owner via any open team sign-in (`listOpenUoaSignIns` in `@nessie/runtime`, current first, ≤3, custody locked+rechecked). Policy version is Save's CAS token only.
- **Repair:** no open sign-in→`LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED` (`unknown`/`entitlement_unavailable`; never "choose again"). Refused requester checked first→`PERSONAL_RUN_PROOF_REQUIRED`. **Choose again** only on real fence (`needs_rebinding`, missing/mismatched source, changed ChatGPT account). Edits keeping binding omit activation field.

### Reclaim after a lost connection answer

Executor `local_weights` / `local_cli` hosts auto-reclaim with a new one-use challenge bound to same host, org, current server epoch, paired machine key, and parent Computer connection (consumes exact challenge, advances epoch once). Rejects future epoch, old parent, removed/revoked Computer, withdrawn CLI, or bad signature. Desktop and ChatGPT retain exact host-epoch admission. Presence returns only on next authenticated inventory heartbeat. Gate: `test:local-inference-reconnect`.

## Presence and surfaces

- **Shared coordinator (`~/.nessie/local-inference`):** Desktop + executors under same OS account share Ed25519 resource key (custodian-scoped; each org enrols its own host under live Computer authority). Server locks shared resource row; capacity default 1 (owner configurable 1–16; lowering drains). Local `local-inference pause` persists before contacting server; resume stays pending until ack.
- **Physical slots & poll tokens:** bound slot never expires; poll token (`claim`) written pre-dispatch, unique on attempt. 4xx releases at once; timeout/lost reply keeps for replay; unbound sibling token reclaimed after 5 min (server settles never-accepted lease ≤1 min).
- Uncertain slot→`termination_uncertain` (blocks new work until `local-inference confirm-stopped --confirm-ollama-stopped` + acked proof). Owner-private FIFO of waiting intents (no reservation; 5 s / process-death expiry). Completed receipts replay before new polls.
- **Availability:** server-derived `online | offline | unknown` lease (busy remains `online`; no cross-org contention leak; stale/unverifiable = `unknown`).
- **Surfaces:** Agent Settings → Model and limits; Your settings → Connected accounts → AI inference provider (`/settings/accounts?tab=ai`, alerts `#local-inference-host-<id>`); shared status + Pause/Resume/Revoke component (owner-only Repair).

## Verification

See [local-ollama-agents tests](../testing/local-ollama-agents.md) (never pull/delete/update/stop a person's Ollama).

## Usage recovery after a worker restart

- Local-weights requests reserve technical usage in the attempt-publish txn (recording original root + deterministic reservation). Takeover settles completed encrypted receipts against original reservations (never re-generates active attempts). Missing/abandoned receipts (`local_weights` and `local_cli`) close `closed_unknown`/`execution_abandoned` with full liability and resume from checkpoint (answered-but-unadopted turn re-asks). ChatGPT keeps its own custody path.
- Legacy random reservation IDs reconcile only when all attempts completed under 1 executor fence, counts match, and accounted totals agree with ledger (remaining = `max(captured liability, max observed usage)` over full execution duration; evidence hash + closure reason preserved). Unknown tool effects/mixed lanes/incomplete evidence stay unreconciled.
- Progress sweep requeues failed runs only for typed `root_usage_unknown` with complete proof (rechecks admission; Stop/Pause/newer work wins). Transport retirement locks accounting + run before purging attempts (settled work kept 1 h post-close; active/pending/unknown retained indefinitely).
- Gate: `pnpm exec turbo run test:local-usage-recovery --filter=@nessie/worker --concurrency=1` (exclusive migrated `DATABASE_URL` + hosted test encryption ring).
