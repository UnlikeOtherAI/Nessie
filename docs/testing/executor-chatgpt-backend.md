# Executor ChatGPT wire verification

The executor's `createChatgptBackend` consumes an exact paired-owner
`ChatgptAuthProvider`. It accepts no server credential or
model-supplied endpoint. New sign-ins use the code-owned public personal-agent
client also used by Codex and OpenClaw; the complete grant stays on the computer. Inference credential acquisition requires the signed
attempt; discovery acquisition is owner-local metadata only. Runtime composition retains the existing source-aware resource admission and
verified authentication consumer. The existing Desktop Ollama runtime is unchanged.

## Provider contract

The 10 November personal-agent path uses local PKCE OAuth at
`https://auth.openai.com/oauth/authorize` and `/oauth/token`, with the exact
loopback callback `http://localhost:1455/auth/callback`. It pins the selected
ChatGPT account from the verified ID token and sends that account header on
local requests to `https://chatgpt.com/backend-api/codex/models` and
`/responses`. Hosted Nessie only schedules work and receives signed inference;
it neither registers an OAuth client nor receives credentials.

Its authenticated catalogue supplies context sizes and flat function tools
retain their original identity through continuation and tool-result replay.
When a catalogue omits a separate output bound, the whole context window is
a conservative ceiling, not a promise of a smaller enforced output cap.
Existing SIWC profiles retain the following separate exact wire contract.

The implementation follows the official [SIWC models and inference contract](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
and [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations),
checked on 2026-10-13. Discovery reads `models[]`, keeps `visibility: list` in
provider order, publishes `display_name`, and sends the exact `slug` to
`https://api.openai.com/v1/responses`. Stable published names include the opaque
profile id; generation and consent participate in the model digest. Names are
never truncated. Unknown-capacity slugs remain unavailable.

Only exact `gpt-6.1-sol` has verified capacity metadata here: the official
[model page](https://developers.openai.com/api/docs/models/gpt-6.1-sol) states
1,050,000 context and 128,000 output tokens. These are provider facts, separate
from application input budgets and hard output caps. A required cap below the
natural maximum fails before inference credential resolution. The wire never
sends `max_output_tokens`, temperature, top-p or previous-response ids.

Responses uses array input, `store: false`, `stream: true`, instructions and
developer items, and the documented namespace function-tool shape. Full SHA-256
function identities fit the 64-character wire bound and map back to the original
Nessie tool names. The shared exported Responses history mapper retains Grok's
flat-tool wire behavior and supports the existing text/image schema.

Stateless reasoning requests include `reasoning.encrypted_content`. A bounded
`responsesContinuation` envelope retains the exact ordered provider output items,
including encrypted reasoning, function calls and assistant messages, through
result serialization and the protected worker transcript/checkpoint. Its root
comes from signed private authority; source tuple and exact model are bound to it.
The next request validates scope, assistant text/tool-call identity and complete
tool-output continuity, then replays those items as provider input, never as a
visible summary or `previous_response_id`. Cross-profile/generation/consent/model/
root replay refuses before credential resolution. A redaction conflict refuses
before transcript persistence; encrypted state is never rewritten or rendered.
Other Responses consumers explicitly refuse this source-owned state.
This follows the official [function-calling reasoning requirement](https://developers.openai.com/api/docs/guides/function-calling)
and [encrypted reasoning item guidance](https://developers.openai.com/cookbook/examples/responses_api/reasoning_items).
Assistant `phase` (`commentary` / `final_answer`, including null) is retained.
One object-only argument decoder supplies the same correctable sentinel for
malformed JSON and valid non-object JSON. Opaque replay preserves the original
raw provider arguments, never that sentinel. Fixtures cover both successive
requests and the worker's existing corrective tool gate.

Explicit supported reasoning effort is retained even when visible thinking is
disabled. Ambiguous HTTP 5xx/timeouts or invalid error envelopes retain unknown
usage; only structured documented 400/401/403/429 rejections prove rejection.

SSE decoding bounds each event, the whole stream, accumulated output/reasoning and
tool arguments. Chunk boundaries, Unicode and CRLF are independent of JSON
frames. Only `response.completed` with matching model/response/tool identities
and valid token usage yields a terminal receipt. Refusals can complete with actual
usage. EOF, cancellation, malformed frames and post-admission errors remain
unknown outcomes. The backend issues one request and never replays, changes
account/model or falls back to Ledger. Durable attempt no-replay and unknown
liability still require their server/transport consumers before activation.

## Focused invocation

The standalone public source gate is `pnpm exec turbo run
test:chatgpt-connection --root-turbo-json=scripts/turbo.public.json
--concurrency=1`. It covers personal OAuth, loopback rejection/cancellation,
refresh, account-pinned discovery, text and tool replay, and public errors.
Native browser URL admission and Mac process inventory run through
`cargo test --locked --manifest-path native/Cargo.toml --jobs 2` on macOS.


Export the dedicated migrated `DATABASE_URL` as required by the testing standard,
then run:

```sh
pnpm exec turbo run test:chatgpt-backend --filter=@nessie/executor --filter=@nessie/runtime --filter=@nessie/local-inference-host --concurrency=2
```

This fixture gate covers model visibility/capacity/source, uncapped requests,
hard-cap refusal, tool replay and fragmented arguments, byte-split Unicode,
multiline SSE, bounded decoding, cancellation, refusals, invalid usage, missing
terminal events, changed identities, revocation and independent discovery failure.
It also runs an actual two-request tool fixture through serialized result/message
schemas and rejects opaque continuation scope changes.
It makes no live OpenAI call and does not prove OAuth activation, account
eligibility, live Responses compatibility or server private admission. Those
remain prerequisites for an authenticated private-run smoke before product
activation. Portable compilation and tests run on Maxis under the repository
resource policy.

## Source-aware resource consumer contract

Claim polls, resource attachment/control/admission and termination carry optional
`inferenceSource`. Absence or explicit `local_weights` belongs only to the default
physical pool. The cloud resource signature uses a separate domain and binds
profile, generation and consent, so a physical proof cannot authorize a cloud
resource or be downgraded after signing.

`LocalInferenceCoordinator.openChatgpt` uses the canonical protected
`personal-inference/cloud-capacity/<profile>/<generation>/<consent>` directory.
It shares the same slot/control mechanism without sharing physical Ollama slots
or keys. Cloud completion or interruption durably queues its confirmed/unknown
termination before releasing local transport capacity. A transport crash produces
an unknown receipt, never a provider-stop claim. Failed submission preserves the
receipt; interrupted local cleanup preserves the already-recorded outcome.
`confirmStopped` is unavailable for a cloud pool. Existing physical uncertain
slots retain their nonexpiring confirmation behavior.

Coordinator mutation now reuses the owner-state hardlink lock publication and
kernel process-generation recovery boundary used by personal admission. A crash
before publication leaves only an unreferenced draft; crashed recovery owners are
recoverable by exact generation. Cloud slot ownership also records kernel birth
identity: PID reuse releases only abandoned local transport, while unreadable
live identity remains occupied. Legacy PID-only mutation-lock metadata fails
closed; it is never stolen by wall-clock age or a guessed birth identity.

The cloud receipt journal versions each immutable identity/outcome. An actual
terminal proof can upgrade unknown to confirmed; confirmed never downgrades.
Receipt publication is a durable cleanup intent even while its process lives.
Matching slot removal completes before receipt submission, and ACK deletion
compares the exact receipt digest/revision. A stale unknown ACK cannot delete a
new confirmed receipt. POSIX publication/deletion sync both file and directory;
interrupted publication durability is retried before releasing ownership.
Windows cloud pools require the verified native personal-state mutation consumer
and its committed-namespace barrier, and remain unavailable without them.
The barrier runs before every receipt submission, including when a prior slot
unlink succeeded but directory sync/acknowledgement failed. Windows promises
process-crash consistency through its native locked namespace; it does not claim
POSIX directory fsync or power-loss persistence. Portable Windows fixtures emulate file/CAS
semantics and prove no native ACL or durability claim.

Server consumers must keep `LocalInferenceHost.resourceId` as the default
physical pointer and register cloud resources separately by delegated host and
exact profile/generation/consent under the selected owner/team. They must validate
host role and source before attachment or claim, return matching source in control
and admission, and never choose another pool on a miss. An unknown cloud
termination releases server concurrency only; durable accepted-attempt no-replay
and root unknown liability remain. Production discovery and claims retain the integrated resource projection and
verified authentication consumer.


Historical raw positive PID `mutation.lock` claims are recoverable only for the
physical coordinator, after positive kernel absence and unchanged device,
inode and exact bytes under a generation-published recovery lock. PID reuse,
live or unreadable processes remain blocked. Personal/cloud admission and
recovery claims still require published process-generation JSON; caller-supplied
legacy-shaped JSON is refused. Empty legacy mutation claims and ownerless old
recovery locks remain unavailable until a real independent runtime inventory
and managed launch barrier can prove quiescence; age is not evidence.

Host acceptance fixtures use an explicitly injected cloud backend and an exact
matching cloud coordinator source. The direct Ollama matcher remains physical.
An accept-entry wait races actual host completion so a fenced/missing model
fails with its outcome instead of waiting indefinitely. Production activation
remains gated by independent runtime custody and full source admission proof.
Cloud host result capabilities identify `executor/chatgpt`; they never claim
`local_device` processing merely because the signed host transport is local.

## 10 November local verification

The personal OAuth/backend/error gate passed 43 tests and 14 public Turbo tasks
on Windows Minis and Mac dictator at `1d0ec1e`. The Mac native helper passed
62 tests. Its app passed strict SwiftLint and 170 tests. The startup-read
correction at `b42b895` passed SwiftLint, the same 170 app tests and a release
build. Version 1.0.36 passed Developer ID signing, strict verification, app/DMG
notarization, stapling and Gatekeeper and its signed app payload is installed.
Previous apps and the exact disk images are retained outside the worktree.

Live menu and process inspection confirmed the startup hold pauses pairing
and name reads and retains saved teams. The shared-console startup views use
deterministic host projections. The signed 1.0.37 app and protected runtime were subsequently installed on the
same OS boot, with pairings preserved and no Mac restart. The ended-controller
recovery retains original history. Real sign-in is still blocked by currently
live Nessie-managed host sessions; OAuth and live inference remain unverified. Public discovery metadata matched the
pinned issuer, endpoints and JWKS. Console recovery journeys use deterministic
host fixtures, with all seven locales and both native window sizes.

## Connection model choice

Nessie's shared ChatGPT connection control owns the model choice. The API stores
only a product setting, at user scope under
`localInference.chatgptModel.<host UUID>`, with its revision and the exact
profile/generation/consent, model name, manifest digest and provider model id.
It is not a credential or identity store and has no cascading override.
The owner must be live in the selected team; the computer must report a fresh,
currently published account source and model. The local-inference setting must
permit setup. Personal models remain outside the organisation's model catalogue.

A save locks the affected agents before the local policy lock, revalidates
original editor and host authority, and updates only matching private bindings
and the owner's built-in overlays. Each binding revision advances. Active
pinned tasks refuse the switch; existing run snapshots remain unchanged.
Prepared selections and activation reject an older connection choice. The agent
catalogue offers only the chosen model after selection; a connection with no
choice retains its previous per-agent selection. No native preferred-model list
or server-side OpenAI client is introduced.

The signed heartbeat's optional `displayLabel` is display metadata for a
ChatGPT profile. It refreshes the host name without changing account authority.
Other host roles cannot use it to rename their connection.
