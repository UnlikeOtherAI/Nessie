# Executor OpenAI-compatible inference endpoints

## Outcome and owning surfaces

An owner can select a model from an installed Ollama, Strata, llama.cpp, LM
Studio, vLLM or other OpenAI Chat Completions server on the paired executor
computer as an agent's main inference model. The executor detects which kind
of server answers at the address it is given. The hosted worker retains context
construction, tool authorization, disclosure, consent, cancellation, shared
physical admissions and receipt replay. It never opens a TCP connection to the computer, receives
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

The owner gives the executor an address, never a model list. The executor asks
whatever answers there what it is. Ollama answers its version endpoint over
plain HTTP and is served through its own transport at that port. Any other
server is read as an OpenAI-compatible server that describes its own models.
With no address saved, the executor uses Ollama on `127.0.0.1:11434`. Swapping
one server for another on the same port needs no reconfiguration.

An OpenAI-compatible server reports model IDs, not weight hashes or trustworthy
cloud/local routing evidence. The address therefore still requires the
owner's explicit local-service confirmation. The owner is responsible for
using an actual local inference server, not a loopback cloud relay.

The published identitySource is owner_configuration: the identity comes from
the server's report, not an Ollama weights manifest. Its manifestDigest is
SHA256 of the canonical protocol, API base, model ID, reported context and
output limits, reported capabilities and the loaded weights path from `/props`.
It is a consent pin over what the server reported, not a weight hash or
cryptographic proof of locality. Credentials are excluded. A changed address,
limit, capability or weights file is a new digest. A saved choice follows it
at the next heartbeat (`followRunningLocalModels`). Invocation reads the server
again and refuses with `endpoint_model_changed` when the consented model is gone.

> **Superseded in part.** This plan describes the first, loopback-only
> endpoint. Named model servers, including servers on the local network (private
> IPv4 and IPv6 unique-local addresses only), the AI tab and the current CLI are
> specified in [local AI connections](../../executor/docs/local-ai-connections.md).
> Where the two disagree, that contract applies.

Endpoint configuration is owner-only, atomic and outside repositories. Requests
accept literal IPv4/IPv6 loopback, with localhost canonicalized without DNS.
They refuse userinfo, query/fragment URLs, unsafe path segments and redirects.
No arbitrary request path, URL, header or credential is accepted from an agent
or the Nessie server. No failed generation falls back to another provider.

## Local setup

On the executor computer, feed this JSON on stdin to the installed CLI:

```json
{ "baseUrl": "http://localhost:8080", "localServiceConfirmed": true }
```

```text
nessie-executor local-inference endpoint configure --state-dir <paired-executor-directory> --config-stdin
nessie-executor local-inference endpoint status --state-dir <paired-executor-directory>
nessie-executor local-inference endpoint remove --state-dir <paired-executor-directory>
```

A port-only address is asked under `/v1`; an address with a path is used as
the API root. An optional apiKey is accepted only inside that private stdin
document; never put credentials on a command line. `status` prints the
detected backend, the address and the models it published. A `models` list
saved by an earlier release is ignored rather than refused, so an update does
not take a working endpoint offline. Restart the selected executor connection
after changing the address. Pointing it elsewhere does not stop or alter
Ollama or the inference server.

After its fresh heartbeat, select the local model in the existing agent picker,
then Save; there is no machine-side approval. The inference.localAgents.enabled
setting and owner-host restriction still apply. An online executor with an
offline model API cannot authorize a generation.

### What the server reports

Every value is the server's own report; the executor never reads a model name
for meaning. A value no source reports stays unknown.

- **Context.** The served context from the listing: `meta.n_ctx` (llama.cpp,
  Strata), `max_model_len` (vLLM) or `context_length`. When the listing has
  none, `/props` gives `default_generation_settings.n_ctx` for the loaded
  model. It is bounded by the model's own `meta.n_ctx_train` and the
  protocol's 1,000,000. A training context alone is not what the server
  allocated, so it never stands in for the served one. With no served context
  reported, the picker asks the owner to enter it.
- **Tools.** `supported_parameters` containing `tools`, or `/props`
  `chat_template_caps.supports_tools`.
- **Images.** `architecture.input_modalities` containing `image`, or `/props`
  `modalities.vision`.
- **Thinking.** The `/props` chat template takes `enable_thinking`, the switch
  the transport sends to turn thinking off on a silent turn.
- **Output limit.** A positive `/props` `n_predict` below the context. Unknown
  leaves the server's own default.

`/props` describes the one loaded model, so it applies to the model it names
(`model_alias`) or to the only listed model. A model whose listing reports
non-text output (an embedding model) is not published. Servers whose listing
reports none of these (for example LM Studio's OpenAI listing) publish their
models with an unknown context and without tools, images or thinking.

### Images

A model whose server reports vision is published with `vision`, and a saved
choice follows it at the next heartbeat (`followRunningLocalModels`). The
selected binding retains it, and the worker prepares images only for a
selected model that reports vision.

Admitted runtime image bytes become typed image parts before request hashing,
schema parsing and encrypted storage. The executor sends these as OpenAI
`image_url` data URIs, preserving order beside text. It refuses remote URLs,
local file URLs and images for a model without vision before any model POST.
Existing request size bounds and source/recipient permission checks still
apply. An Ollama model that reports vision receives the same images through
Ollama's `images` field.

A message attachment retains the same original human author and inherited
private sources as its carrying message. A photo reaches the selected computer
when the person the prompt is sent as can read the conversation it was posted
in, whoever posted it
([what a computer may be sent](../standards/local-ollama-agents.md#execution-and-storage)).
Reading the fixed server `local_source_permission` notice
does not carry the failed run's sources into a fresh retry: the exact notice
key contains no prompt material. Ordinary agent replies retain their lineage.

Strata reports vision only when it is started with its image encoder and
projection weights; a text-only process reports none and is published without it.

### Context and output limits

The reported served context and output limit are pinned at run admission and
mirrored onto the saved choice at every heartbeat. A saved choice uses the
context its provider reports for that model (for Ollama, the model's own limit
or a lower owner-set `num_ctx`), or the one its owner entered when the provider
reports none. The worker's compaction plan uses the pinned window, subtracts
output reserve and tool schemas, and retains its existing 85% estimator safety
factor. Context estimates remain approximate, not the model's exact tokenizer.
No new binding is activated merely by configuration.

The host and server must both be updated before long-context attempts are
used, and the server first: an older server refuses an owner_configuration
model without a revision, context and output limit, which a server-reported
model may now leave unknown.
Actual 256K-token agent runs remain unverified.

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
