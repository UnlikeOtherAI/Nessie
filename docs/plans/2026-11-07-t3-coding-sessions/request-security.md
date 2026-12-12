# Question and secret acceptance refinements

Status: required work, 7 November 2026. G01–G03's independent whole-flow audits
and G19's acceptance audit refine P15–P17/P36/P37; they do not establish delivery.
Original T3 source is `25bf84ab07f53f141c20239c63e383823a9d5ea0`.
The [T13 source checkpoint](session-answers.md) implements original-helper fixes
and internal canonical save/reconciliation/use stages. Schema, admitted broker,
one-use delivery, routes and qualification remain open; no ingress is enabled.
Existing Nessie/executor observations were inspected at private `f1f98f2`
and public `04c853a`. The later `aa778cee` HTTP/auth proof does not cover
successful session synchronization.

C04's `1d8bc75539` stable-subject migration and `021c3d903d` + `a18fcd1e11`
authority source are integrated at `ddb0cd1f38`; V02's authority-source checks
remain pending. C05 public `db4bd5972777bcfae2df4f00f0292581bc17fb97` is
rejected historical source: its 18 checks missed a Codex outer-request-ID
response leak, malformed MCP metadata leak and unbounded primitive traversal.
P02 public `fdfdfed264be073a085a893ff3916fdd11c65f72` binds outer IDs and native
`callId`, validates metadata types and bounds
traversal and correlation bytes/count. Its 27 actual-source checks reproduce the
old logger leaks and verify their removal, exact supplied strings and unchanged
native callbacks. The 26-operation/five-file corrected manifest is
`85f076324103220a4dce9358684899de8f6cfa3eb4121fcf88a6dd8bfdf13a04`;
current state/T19/124-operation T02 extraction/privacy composition is 177
operations, freshly computed SHA-256
`39ce53a11d6b526e1b154fa54fd2e0e50777c3c916b996bb178a26b15ba69a7a`.
Old-boundary application and replay fail closed; extraction overlaps none of the
five privacy paths. Native masked questions remain refused pending T13's real
canonical field/ordinal port. Final co-build qualification awaits F02's corrected
committed contract tuple and the allocated resource lane. This source checkpoint
supplies no save/use broker. SDK/native/prior-paste retention remains unverified.
T13's actual authorized idempotent save/use/delivery broker is still missing.

## Required boundaries

| Current source or fixture | Required outcome and owner |
| --- | --- |
| Original dedicated helper/schema trims values, unlike pasted input; C05 corrects these source seams. | Integrate/co-build the hash-bound patch; T13 verifies identical supplied string/UTF-8 semantics through canonical save/use, including whitespace and line endings. Do not claim an arbitrary binary wire format. |
| Claude dynamic tool events can contain original `request_secret` input before storage (`ClaudeAdapterV2.ts:6175`, `:10305`). | P17/T11/T13 redact registered sensitive fields before tool events/output persist, while retaining ephemeral input for the authorized operation. Use explicit tool/schema identity, never prose heuristics. Audit both adapters and public/error projections. |
| Original `SecretResolver` retains plaintext in a lifetime Map after consumption. | P17/T13's required use port must not introduce that cache. Original local-vault implementation stays excluded. Bind use to current owner/team/computer/request/provider session. |
| Original reference consumption checks project binding; cleanup removes stored delivery values. | P17/P36/T13 rechecks exact target and fresh vault-use authority. Possession alone grants nothing. Cleanup erases transport material, never the saved vault record. |
| Existing host-file answer fixtures accept `secret_saved` without a canonical vault save. | P17/T13/T18/T20 retain these as transport tests only. A saved result requires canonical persistence, including masked question fields and cardless/pasted requests. |
| Existing unknown-outcome/expiry fixtures allow a replacement; the legacy action fingerprint omits `answer.secret`. | P15–P17/P37/T07/T13 reconcile the original operation. Same actor/ID/value replays; different value conflicts through a scoped canonical reference or confidential keyed fingerprint. Transport expiry cannot erase saved state or prove non-consumption. |
| Vault writes precede metadata, mint random references and can encounter failed compensation. | P17/P37/T13 adds durable save claims/reconciliation over canonical storage. Lost external-write response, committed metadata with lost acknowledgement, failed audit/compensation and competing devices converge on one result. Never blindly delete a possibly committed value. |

Canonical storage and authority dependencies are in
[the protocol](protocol.md#requests-files-workspace-and-terminal-boundaries).
`Secret`/`SecretGrant` remain metadata-only. C04's authority source and additive
subject migration are integrated, with authority-source verification pending. Existing UUID scope/principal
IDs and vault namespace paths stay unchanged. Bound authorization requires both
the UUID and pinned subject plus fresh UOA admission; unresolved/padded historical
subjects deny rather than normalize or merge. Non-NULL blank organisation
bindings fail closed. Product project access cannot replace UOA team admission.

## Ingress and provider matrix

All source paths here refer to original T3 `25bf84ab…`, except explicit Nessie
or executor paths. Classification follows registered tools/schema/field metadata
or model judgment; never credential-looking prose, filenames or keyword intent.

| Existing ingress / trigger | Required narrow adaptation and fixture |
| --- | --- |
| Mobile/web `SecretRequestCard` → `secrets.answerRequest`; legacy Nessie dedicated/masked cards | Both old and new entry points save canonically before any delivery. Exercise vault outage, competing devices and loss after save. Host-file `secret_saved` proves transport only; update presentation and oracles accordingly. |
| Configured provider reference → `SecretRequests.answer` / `SecretResolver.read` | Resolve/use in a request-bounded authority port, save or reuse an authorized canonical record, and erase transport values on every exit. Rotation/revocation must not reuse lifetime-cached bytes. |
| Cardless `request_secret(value)` → `OrchestratorMcpService.savePasted` | C05 preserves ephemeral original input and redacts registered tool projections before publication. Prior chat/model/SDK retention is not erased. Admit only after provider-native retention/error boundaries and real canonical save/use are proved; categorical errors never echo values. T04 handles structurally identified imported records without claiming arbitrary retrospective removal. |
| Native `isSecret`, supported ACP sensitivity metadata or mixed question forms | Preserve explicit sensitivity before any question/draft/event/outbox state. C05 currently refuses native masked forms; T13 replaces that refusal only with real canonical reference/callback delivery. Direct-wire and `t3_pending_request` responses cannot bypass it. No plaintext message-mode recovery. |
| MCP app tool forms / `updateModelContext` / queued `sendMessage` | Secure capture/reference or explicit unsupported result for sensitive fields. Test confirmation JSON, model context, queued messages, app snapshots and caches. Authorize producing thread/item/provider session and destination conversation independently. Nonsensitive nested app forms remain supported. |
| Session `LinkRequestCard` manual/minted code and peer credential exchange | T08/T12 first prefer canonical UOA computer-directory references; coordinator decides any retained code path. Accepted supplied credentials require canonical storage before exchange, with exact target/access authority. No T3 `ServerSecretStore` peer vault. |
| `scheduledTasks.upsert` webhook `signature.secret` / `secretRef` | T12/T13 persist only canonical reference metadata, perform scoped HMAC use and honor rotation/revocation. Never copy consumed bytes into `scheduled_tasks.webhook_secret`; classify bearer hook tokens and pending/replay journals too. Imported schedules stay quarantined. |
| Add Project Git URL / source-control sign-in / provider secret-backed environment | T15/T11/T13 prevent route-state, argv/log/error, Git config or T3 settings credential storage. Use canonical saved references and admitted credential delivery; usernames alone are not secret intent. Provider-account custody remains separate from UOA human identity. |
| Request files, document sidecars and snapshot accessibility values | T14/T13 define secure admission or rejection before ordinary attachment publication/extraction/provider access. Test synthetic credential material in file bytes, Office text and source metadata; FileService alone does not supply the existing upload-route admission. No new ordinary plaintext store. |

Every admitted ingress needs its own positive, refusal, same-ID replay and unknown
outcome test. An unsupported path remains an open authorized criterion, not a
reason to report full P17 parity.

| Provider/request class | Fidelity and negative/recovery obligations |
| --- | --- |
| Codex modern/legacy command/file and widened filesystem/network permissions | Preserve native envelope/decision choices and show actual command/permission payload, not only reason. Same reason with different roots must be distinguishable. Reject unoffered scope and stale native session. |
| Claude `canUseTool`, `AskUserQuestion`, supported `resume_return` dialog | Preserve original tool input only for the authorized callback; redact public sensitive input. Retain question-key/array conversion and provider cancellation. Other dialogs remain unsupported. `ExitPlanMode` is a plan artifact, not a generic approval. |
| Codex/Claude MCP elicitation | Existing consent-only handling is not arbitrary form or URL-auth support. Replace prose-derived consent/default grants with documented structural choices; translated/misleading descriptions cannot widen scope. Unsupported required fields refuse explicitly. |
| ACP/Registry, Grok, Antigravity, OpenCode v1/v2, Pi, Muse | Retain native option IDs, typed numeric/boolean/count constraints, generation/ack, custom-answer/preview behavior and expiry. Validate before resolution. Optional omission, empty Pi value, cancellation and initial answer cleared are distinct. Unsupported nested/dependent/hidden/external forms stay explicit. Registry URL/OAuth setup is web-only, not proof of OAuth completion. |
| Cursor | SDK exposes no interactive approval/question callback in this source; do not invent a mobile card or claim such provider acceptance. |
| Child requests | Inline mobile parent cards cover child approvals, not every child question/secret. Exact child target and authority survive parent notification/agent-tool response. Parent sharing grants no child control. |

T13/T18/T19 may narrowly correct the shared answer helper/cards where pinned
requiredness or privacy defects prevent this contract. Preserve source reducers
and original semantics elsewhere; a zero-card-edit promise would be false.

## Durable acceptance

T13 claims the admitted operation identity before any external write, using
T01/T07's canonical metadata/receipt primitives. Bind actor UUID and stable subject,
selected organisation/team, computer/environment/thread, request/item and original
field/answer ordinals, provider session, destination and generation. An untrusted
request label never selects vault ownership, scope, name collision, reuse or rotation
policy. The API keeps Infisical credentials; the executor receives only scoped
sealed use/delivery. Canonical `sec_` records and expiring delivery references have
different authority and lifetimes. A reference's existence/visibility or project
binding alone grants no right to use it.

Persist metadata-only save claims and reconciliation evidence around the existing
vault/metadata/audit boundary. Same actor/operation/value replays one saved record;
changed value conflicts using a permitted reference or keyed confidential fingerprint.
No plaintext fingerprint, second T3 vault, lifetime resolver Map or global read
fallback is allowed. Saved state cannot be rewritten after delivery fails; request
resolution, transport offer, provider write/consumption and completion remain
independent immutable evidence. Save/decline/timeout races reconcile the original
claim. Expiry cannot authorize replacement of a possibly consumed answer.

T13 covers vault unavailable; external write committed but response lost;
metadata committed but acknowledgement lost; failed compensation; saved with
provider delivery failed/unknown; competing save/decline and same-name conflicts;
timeout, cancellation and revocation; exact bytes; and persistence through
transport cleanup. Synthetic canaries stay absent from ordinary question history,
tool events, drafts/outbox, caches, logs, receipts and notifications. Save identity
and original field/answer ordinals survive retries.

Include short PINs below the legacy six-character redaction threshold, Unicode,
multiline values, output split across chunks and post-restart echo. Inspect source
events and persisted native/SDK/error boundaries separately; an in-memory output
redactor does not establish durable privacy. C05 cannot erase a prior user paste.

P16/T13/T18 preserve option values separately from translated/duplicate labels,
initial/cleared/optional/multiple answers, attachment-only answers and stale-draft
pruning. Include English, Czech, slang and misspelled inputs, whitespace-sensitive
answers and unusual structured IDs such as `__proto__`. Assert IDs, bytes and
outcomes; semantic intent remains model-judged.

T09/T19/T20 must run a successful original-client readiness/snapshot/history/
stream recovery journey with real engine-produced codec-valid responses and
shared client stores. URL construction and synthetic 401 fixtures do not prove
it. Cross-boundary loss tests retain the same command/message/request IDs through
client, broker, engine, provider and both viewers. Acceptance, delivery and
consumption remain distinct outcomes.

Windows delivery requires real owner-only DACL inspection before synthetic bytes
are written, refused non-owner access and cleanup on the final admitted artifact.
A mocked security helper is not installed ACL evidence. Browser/device/provider
journeys remain separately labelled and within changed scope; no unrelated
native build or CI browser suite follows from this matrix.
