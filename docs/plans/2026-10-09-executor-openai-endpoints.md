# Executor OpenAI-compatible inference endpoints

## Outcome and owning surfaces

An owner can select an installed Strata, llama.cpp, LM Studio, vLLM or other
OpenAI Chat Completions server on the paired executor computer as an agent's
main inference model. The hosted worker retains context construction, tool
authorization, disclosure, consent, cancellation, shared physical admissions
and receipt replay. It never opens a TCP connection to the computer, receives
the endpoint URL or obtains the model API credential.

The existing signed executor host polls Nessie's authenticated daemon API and
returns its signed response frames. This is an application inference proxy,
with one fixed model-list and chat-completions transport, not a general HTTP
or SSH proxy. No inbound internet listener is required.

The existing agent Settings → Model and limits picker owns model selection.
The executor's computer detail and the shared local host status show availability
and repair. The local CLI owns endpoint configuration because only the computer
owner may choose a URL or credential. The hosted browser cannot configure it.

## Identity and trust

An OpenAI-compatible model list generally reports model IDs, not weight hashes
or trustworthy cloud/local routing evidence. Its endpoint therefore requires
the owner's explicit local-service confirmation, immutable model revision and
declared context/tools/thinking capabilities. The owner is responsible for
using an actual local inference server, not a loopback cloud relay.

The published identitySource is owner_configuration. Its manifestDigest is
SHA256 of the canonical protocol/base URL/model revision/capabilities/context
configuration. It is a consent pin over the owner's manifest, not a weight
hash or cryptographic proof of locality. Credentials are excluded. Changes
to endpoint, revision, model or capabilities require new model consent.
Changing weights behind an unchanged model ID requires the owner to update
revision. It cannot be detected generically through the OpenAI API.

Endpoint configuration is owner-only, atomic and outside repositories. Requests
accept literal IPv4/IPv6 loopback, with localhost canonicalized without DNS.
They refuse userinfo, query/fragment URLs, unsafe path segments and redirects.
No arbitrary request path, URL, header or credential is accepted from an agent
or the Nessie server. No failed generation falls back to another provider.

## Local setup

On the executor computer, feed this JSON on stdin to the installed CLI:

```json
{
  "baseUrl": "http://localhost:8080/v1",
  "localServiceConfirmed": true,
  "models": [{
    "id": "qwen3.8-flash-next-gsq-rco-iq3_s",
    "revision": "ed59f92082b1e93c0e96d60a8b11aab089b52f09-IQ3_S",
    "contextLength": 262144,
    "maxOutputTokens": 8192,
    "tools": true,
    "thinking": true,
    "vision": true
  }]
}
```

```text
nessie-executor local-inference endpoint configure --state-dir <paired-executor-directory> --config-stdin
nessie-executor local-inference endpoint status --state-dir <paired-executor-directory>
nessie-executor local-inference endpoint remove --state-dir <paired-executor-directory>
```

An optional apiKey is accepted only inside that private stdin document; never
put credentials on a command line. Restart the selected executor connection
after changing backend configuration. This replaces Ollama for that paired
host; it does not stop or alter Ollama or the inference server.

After its fresh heartbeat, select the local model in the existing agent picker,
then Save; there is no machine-side approval. The inference.localAgents.enabled
setting and owner-host restriction still apply. An online executor with an
offline model API cannot authorize a generation.

When a server reports Strata's meta.n_ctx, discovery refuses an owner window
larger than that served limit. Servers without this extension still depend on
the owner's declared effective window. Changing the server configuration
requires updating the private manifest.

### Images

`vision: true` declares that the configured server has its image encoder loaded.
It is optional and off when absent. Its value participates in the model manifest
digest, but adding it never expands an existing binding silently: a saved choice
of the same model keeps working for text and follows the new digest at the next
heartbeat (`followOwnerReconfiguredBindings`), with its saved capability snapshot
unchanged, so images reach the model only after the owner chooses it again. An
unchanged older text-only manifest keeps its digest. The heartbeat advertises
`vision`, the selected binding retains it, and the worker prepares images only
for that exact owner-configured selection.

Admitted runtime image bytes become typed image parts before request hashing,
schema parsing and encrypted storage. The executor sends these as OpenAI
`image_url` data URIs, preserving order beside text. It refuses remote URLs,
local file URLs and undeclared vision before any model POST. Existing request
size bounds and source/recipient permission checks still apply. Ollama's
separate transport remains text-only.

A message attachment retains the same original human author and inherited
private sources as its carrying message. An owner's own photo is eligible for
their selected computer; a third person's or untraceable private source still
refuses delivery. Reading the fixed server `local_source_permission` notice
does not carry the failed run's sources into a fresh retry: the exact notice
key contains no prompt material. Ordinary agent replies retain their lineage.

A multimodal model name is insufficient: Strata must actually be started with
its compatible image encoder and projection weights. A text-only Strata process
returns a named HTTP 400 refusal for image input. Verify the live server with
an actual photograph; do not infer support from `/v1/models` alone.

### Context and output limits

The owner-declared served context and output ceiling are pinned at model
consent and run admission. OpenAI hosts use that effective served window,
bounded by the protocol's one-million-token maximum; Ollama retains its
existing 8192-context policy. The worker's compaction plan uses the pinned
window, subtracts output reserve and tool schemas, and retains its existing
85% estimator safety factor. Context estimates remain approximate, not the
model's exact tokenizer. No new binding is activated merely by configuration.

The host and server must both be updated before long-context attempts are
used. Actual 256K Nessie agent runs remain unverified until a product-path
test succeeds; the standalone Strata retrieval test is separate evidence.

## Consultation through existing agent tools

A permitted agent can consult the local model by addressing an agent configured
on this lane with agent_conversation_start, then reading its conversation with
the existing conversation tools. Project agents may use agent_peer_delegate
when both agents are bound to the project channel. These calls retain the
target's consent, shared physical admission, disclosure and receipt controls.
There is no raw model-URL tool or tool that can bypass those controls.
Production consultation remains unverified until the target local agent is
activated and tested.

## As built: reliability pass (2026-10-11)

The first production use on Maxis (Strata 0.1.40.3, Qwen3.8 Flash Next IQ3_S,
one slot, 262144 context) showed four failures that were Nessie's, not the
model's — the model tool-called cleanly in two seconds when asked directly:

- **Every delta was a signed round trip.** The host awaited one frame POST per
  token, and a thinking turn at Strata's default `xhigh` effort produced
  thousands; the relay, not the model, paced every answer, and tool-using turns
  ran out the five-minute attempt and surfaced as "an unexpected error". Frames
  are now coalesced (150 ms or 8 KiB) and delivered beside the stream
  ([local-ollama-agents.md](../standards/local-ollama-agents.md)).
- **Nothing told the server how hard to think.** The attempt carries
  `reasoningEffort`; the transport sends `reasoning_effort` on a shown turn and
  `chat_template_kwargs.enable_thinking: false` on a silent one, for a model
  the owner declared `thinking: true`
  ([inference-reasoning.md](../standards/inference-reasoning.md)).
- **A model's slip killed the attempt.** A tool name outside the allowlist or
  arguments that were not a JSON object were `endpoint_protocol_error`. They
  are now relayed as tool calls; the worker's catalog gate answers them with a
  correctable result (`_malformedArguments`), and a `stop` finish beside
  complete tool calls counts as a tool-call turn.
- **Two executors on one machine starved the one with the model.** Both the
  tray-session and the service-session executor are local-inference hosts on
  the shared coordinator; the one without a model held the single reservation
  for a day. A poll the server refuses outright now releases its token, a
  token left unbound five minutes is reclaimed, and an answer for a reclaimed
  token is terminated as never invoked.

Failures on this lane now surface with the sentence naming what to check on
that computer (`LocalInferenceDispatchError.notice`).

## As built: socket transport (2026-10-11)

The host no longer polls. It holds one signed WebSocket to the API, claims
when Nessie pushes `attempt_available` (or after a reconnect, or when its own
generation ends), and learns of cancel and fence from a pushed `control`
instead of a 250 ms control request. Frames are relayed to the waiting worker
without a database row or notification; the sealed receipt, which now carries
the host's `generationMs`, is the only capture. A dropped socket reconnects
under the same connection epoch, so an API deploy no longer fences a running
local agent. The contract is in
[local-ollama-agents.md](../standards/local-ollama-agents.md) under "Execution
and storage"; the measured effect belongs to the stage timing in
[the overhead plan](2026-10-11-local-inference-overhead-and-capability-workers.md).
Installed executors and Desktop must be updated with the API: the HTTP poll,
control, frame and result routes are gone.

## Verification

Product path on 2026-10-11, on a local stack on Minis (fresh database, this
worktree's API, admin and worker, the worktree's own executor packaged with
the native helper and paired by code through the admin, the Strata endpoint
reached through an SSH forward to Maxis on a loopback port): a private agent
on `effort: low` answered a plain question in about five seconds end to end;
a tool-catalogue question took two tool rounds and an answer in under thirty
seconds; a computer run reading a workspace file through `executor_file_read`
took eleven model turns before the catalog fixes and one after. Per model
call, Strata's monitor showed 2.4 to 7.6 seconds (prefill at about 2,000
tokens/s over 5,000 to 9,400 prompt tokens, decode at 80 to 102 tokens/s) and
Nessie's attempt rows 3.2 to 8.0 seconds from pickup to receipt, plus about
one second of pickup from the executor's poll tick. The relay is no longer the
pace; prompt size and the follow-up review's uncached prefix are. Frames per
attempt fell to between one and seventeen.

On Minis, 27 focused executor tests and 46 focused worker tests passed. All
38 build tasks and the API, worker and executor typechecks passed. The worker
checks cover compaction, main and inline inference, delegation, local dispatch
and recovery. Release checks and product-path activation are still pending.

The adapter also reached the real Maxis Strata server through a temporary SSH
forward used only for this test. The test translated its Host header to
127.0.0.1:8080; the production executor will connect directly on that port.
A useful two-sentence answer completed with 82 input and 176 output tokens
in 3.29 seconds. A real lookup tool call and follow-up answer using the returned
Cambridge value completed in 2.95 seconds total (70 plus 34 output tokens).
These were small prompts with a 262144 configured window, not long-context
retrieval tests or evidence of successful production Nessie inference.

Before completion, update the installed executors on Maxis, Minis, dictator
and umac, preserving pairings and grants, and verify each reconnects. Linux
requires an administrator-owned package under /usr/lib; do not substitute a
user-writable runtime to avoid administrator access.
