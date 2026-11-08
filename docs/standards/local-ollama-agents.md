# Local Ollama agents

An existing person-owned agent — or a person's own copy of a built-in — may pin
its generative lane to an Ollama model running on that same person's computer.
A team agent pinned that way answers its owner's teammates too while the owner
shares that computer with everyone in the team ([shared computers](#shared-computers)). The host connects through a paired
executor or the signed Nessie Desktop application. The worker remains the
agent runtime: it assembles context, enforces disclosure, authorizes tools,
records usage and writes conversation state. A local host is only an inference
processor.

The complete design and decision inventory live in
[`docs/plans/2026-09-20-local-ollama-agents/`](../plans/2026-09-20-local-ollama-agents/overview.md).
The rules below are the standing implementation contract.

## Authority and scope

- Choosing and saving is owner-host-only. The agent owner (on a built-in, the person whose
  private choice it is), host custodian and UOA subject are the same person. A team policy lets each enabled member bind their own host;
  it never offers one member's computer to another. Only the computer owner's
  own share does that, and only for running a team agent they already pinned
  there ([shared computers](#shared-computers)).
- Local inference uses the ordinary typed setting cascade. Organisation
  owners/admins may enable an organisation, team or person. Enabling only
  permits setup: it does not discover a machine, select a model, grant host
  access or activate an agent.
- UOA remains the authority for identity, organisation and team membership.
  Allowed, denied and unavailable are distinct live decisions. Unavailable
  fails closed for new disclosure without fabricating a revocation.
- A local binding runs a person-owned agent for its owner, or a person's own
  copy of a built-in for that person. A built-in (the Personal Assistant and
  the other global agents) is one shared row, so its binding records whose
  private choice it is (`scope_user_id`); that person must be the host's
  custodian, one binding per (agent, person) may be active, and the person's
  private model choice (`model_subscription_agent_grants.local_inference_binding_id`)
  points at it. It is prepared and saved by that person alone — a
  built-in has no editor — and runs only in a conversation they are the sole
  reader of; anywhere else the built-in runs on its shared model. Choosing any
  other model for it, or the shared one, revokes the binding. Ownership and
  key changes fence the binding and every older host epoch; the live
  local-model setting is enforced at every use.

The executor serves whatever model server answers at the address its owner
gives it: Ollama, or an OpenAI-compatible server that describes its own models,
as specified in [Executor OpenAI endpoints](../plans/2026-10-09-executor-openai-endpoints.md).
An OpenAI-compatible model's identity pins what its server reported, not an
observed Ollama weight manifest. The local/ollama provider ID remains the existing signed
local-device lane identifier; it does not select the executor transport.

OpenAI-compatible servers and Ollama both report vision per model. Either way the binding mirrors the reported
capability and only admitted inline image bytes reach the model. Endpoint
configuration and verification are in [Images](../plans/2026-10-09-executor-openai-endpoints.md#images).

## Shared computers

A person who pins a **team-visible** agent they own to a model on their own
computer may let everyone in that team talk to it there by sharing the
computer with the team: **Everyone in {team}** in the Computers list's Access
menu or the computer's People tab ([executor sharing](executor-sharing.md)).
That share is the machine owner's authorization. Nothing else changes who
binds: the computer's owner still picks the model and presses Save, nobody
else can prepare or activate a binding on it, and a teammate's run never
re-pins anything.

- **What qualifies.** A person-owned, team-visible agent in the selected team
  whose owner is the host's custodian; a physical local-weights host (a
  personal ChatGPT host is never shared); an executor that is not removed or
  revoked, paired by that same person, with `ExecutorTeamAccess` for that team
  and `everyone` on. `localInferenceTeamShareAllows` (`@nessie/team-admin`) is
  the one predicate; the worker and the availability read both call it.
  A private agent, a built-in's private choice and a project-only share never
  qualify.
- **Every run re-checks it.** When the person whose live turn the run answers
  is not the agent's owner, run admission reads the share before preparing any
  authority and refuses with *not shared with this team* when it is off. The
  run proof is then the asking teammate's own (`preparePersonalInferenceRunAuthority`
  for them, so UOA decides their live membership of the selected team), the
  editor proof is one of the owner's open sign-ins in that team
  ([standing grant](#execution-and-storage)), and the share is read
  again inside the dispatch transaction (`sourceStillAuthorized`). Turning the
  share off, the owner leaving the team, the teammate leaving it, or the binding
  being fenced stops the next generation. There is no cloud fallback: a refused
  run ends with the notice that names who can fix it.
- **The asking teammate is the prompt's sender.** The computer remains a
  prompt recipient ([execution](#execution-and-storage)), but on a shared
  computer the disclosure subject is the teammate asking, not the owner: the
  prompt may carry only what that teammate may read, and from private
  conversations only what the teammate or the computer's owner wrote. A
  teammate's own direct conversation with the agent therefore runs; a third
  person's private message in the same room still refuses delivery. Runs with
  no live person (triggers, schedules) keep the owner as subject, as before.
- **Disclosure of where it runs.** A teammate's availability for the agent
  carries the computer's label with `sharedWithTeam`, so the conversation
  header and agent pages say *Runs on {computer}, shared with your team*; the
  owner's name is not disclosed by it. While the share is off a teammate sees
  *Local model not shared with your team* (`not_shared`). The owner's model
  picker says whether the selected computer is shared and links to its People
  tab when it is not.
- **Funding and attribution.** Local inference stays free (`local_device`, no
  Ledger credits, no organisation budget gate). The run is the teammate's: its
  authority origin, usage rows and the conversation name the teammate who
  asked, never the computer's owner.
- **One slot.** The computer's coordinator capacity (1 by default) is shared by
  everyone using it. A teammate's request queues in the same FIFO as the
  owner's own; nobody gets priority. While every slot is held the availability
  reads online with reason `busy` (*Local model busy — new messages wait their
  turn*). A request still not picked up after the five-minute pickup deadline
  ends with the existing *the computer never picked the request up* notice.

## Claude Code and Codex on a computer

A paired computer offers Claude Code and Codex, already installed and signed in
there, with one **Make available** switch per team connection (on by default;
only the owner's explicit Off stops them). Each engine and account is a host of
role `local_cli` (`cli_engine`, `cli_profile_id`), one per executor, engine and
account; after registration it speaks the unchanged host protocol above. The
wire contract is the computer's
[`docs/local-cli-engines.md`](../../executor/docs/local-cli-engines.md); this
section is Nessie's side of it.

- **Registration.** `POST /api/local-inference/daemon/executor-cli-host` is
  signed by the machine key in `nessie.executor.daemon.local_inference.cli_host.v1`
  and authorized like `executor-host` (live connection epoch, signature,
  freshness). `available: true` finds or creates the host with the executor's
  pairing owner as custodian and clears a withdrawal; a host revoked in Nessie
  answers `409 LOCAL_HOST_REVOKED` and stays revoked. `available: false`
  carries its `reason` — `switched_off` (the owner's Off for this team),
  `signed_out` or `not_installed` — and stamps `withdrawn_at` and
  `withdrawn_reason` (the latest wins), advances the host's connection epoch
  and answers `{ withdrawn: true }`, for an unknown host too. The computer
  offers an installed, signed-in engine by default and withdraws it within a
  minute of a sign-out. A withdrawn host takes no challenge, claim or socket;
  receipts for finished work are still accepted. Older computers never
  register these hosts.
- **Models.** The host reports one model (`cli:<engine>` or
  `cli:<engine>:<profileId>`). The picker names it "Claude Code on {computer}"
  (`localCliEngine`, `localComputerLabel`) and says its prompts go to
  Anthropic or OpenAI under that sign-in: it is never presented as staying on
  the computer. A signed-out engine is listed greyed with the sentence that
  fixes it; a withdrawn engine or a computer paused there is not offered.
  Save plans with the agent's ordinary budget (`LOCAL_CLI_CONTEXT_TOKENS`, the
  worker's default context window): the CLI reports no window and manages its
  own, so the owner is never asked for one. `followRunningLocalModels` mirrors
  the digest, which changes with the CLI's version or account.
- **Binding, sharing and funding** are exactly the local-weights rules:
  owner-host-only prepare and Save, the same team share
  (`localInferenceTeamShareAllows` accepts `local_cli`), `local_device` usage
  with no Ledger credits or organisation budget gate, no cloud fallback. The
  ChatGPT-plan terminal restriction never applies. Usage rows name the engine
  (`executor/claude-code`, `executor/codex`) and stay unpriced.
- **Pause.** A CLI host's `paused` is the computer's own Pause, read from
  `Executor.ownerPausedAt` and cleared when the computer resumes; the heartbeat
  never stores it on the host. Nessie's own Pause/Resume and capacity (2 for a
  new CLI host's resource) work as for any host.
- **Attempts.** A CLI attempt carries no `maxOutputTokens` (the CLIs have no
  per-call cap) and no `inferenceSource`; the agent's effort travels as
  `reasoningEffort`. `sessionId` is not sent yet — the attempt counts under its
  run on the computer — until Nessie opens §11 sessions for runs.
- **Plain words.** Run admission refuses with what stops it, in this order:
  the withdrawal's reason (turned off on the computer, signed out — "Claude
  Code on {computer} is signed out. Run `claude` on that computer to sign
  in." — or no longer installed), paused on the computer, offline, then what
  the last report shows, with the `on-computer` remedy that sends nobody to
  Settings. Availability answers `turned_off` and `signed_out` (Nessie's
  `AgentAvailabilityViewSchema` over the computer protocol's reasons),
  `model_missing` for not installed, and `paused`.
- **Time.** A CLI turn can take minutes (a real Codex turn took about 136 s);
  attempts keep the day-long backstop and the idle limit, never a short total. The host's refusal codes become notices:
  `cli_signed_out`, `cli_not_installed`, `cli_unsupported` and
  `session_stopped`/`cancelled` are `local_cli_signed_out`, `local_cli_missing`,
  `local_cli_outdated` and `local_cli_stopped`; none is retried.
- **Surfaces.** Home: the agent's Settings → Model picker. Doorways: the
  agent's availability badge and the computer page's "AI that runs on this
  computer", which lists each engine its owner made available with Pause,
  capacity and Disconnect (a Nessie revoke the computer cannot undo).

## Selection and Save

- Discovery is read-only, user-initiated and limited to canonical literal
  loopback Ollama endpoints. It may observe version, tags and model metadata;
  it never starts Ollama, scans a LAN, downloads or alters a model, changes
  firewall/proxy settings, or follows a server-supplied URL.
- A selectable model has a non-empty observed manifest digest, local model
  metadata and empty official Ollama `remote_host` and `remote_model` markers.
  The same locality and digest checks run again immediately before and after
  generation. Unknown locality is ineligible; a tag name is never proof.
- **A saved choice uses whatever its computer runs.** Every inventory
  heartbeat (`followRunningLocalModels`) mirrors the running model onto each
  active local binding on that host: its digest, its full context, every
  capability it reports and its output ceiling. Pulling newer Ollama weights,
  editing a Strata endpoint or changing a limit never leaves an agent red as
  `model_changed`. The model is matched by the saved name; when that name is
  gone and the computer runs exactly one local model, the choice moves to it
  and the agent's (or a built-in's private) model name follows. A model
  without tool calling is still used and is offered no tools. Any change
  advances the binding's revision, so a run pinned to the previous model is
  fenced rather than sent to a different one. A model served remotely is never
  chosen, because local inference keeps prompts on the computer.
- **Context is what the provider reports for that model, or what its owner
  enters.** Ollama's report is the model's own `context_length`, or a lower
  `num_ctx` its owner set for the model in Ollama; an OpenAI-compatible
  server reports its served window, bounded by the model's training context; a personal plan reports its plan's. Never a
  provider- or protocol-wide maximum. When the provider reports nothing, the
  computer's owner enters the context once for that model on that computer
  (`PUT /api/local-inference/hosts/:hostId/model-context`,
  `local_inference_model_contexts`), from the field under the model in the
  agent's Settings → Model; until then Save refuses with `CONTEXT_REQUIRED`
  rather than guessing. A reported context always wins over an entered one.
  Save and the heartbeat both apply this rule.
- **Images reach any local model that reports vision.** Worker image
  preparation follows the binding's mirrored capabilities; the Ollama and
  OpenAI-compatible transports both deliver admitted inline image bytes.
- **There is no machine-side approval.** Picking a model on one's own paired
  computer and pressing **Save** pins it. Owner-host-only is enforced on the
  server, twice: `POST /api/agents/:agentId/local-inference/prepare` creates
  an inactive `pending` binding only when the authenticated caller is the
  host's custodian *and* the agent's owner (on a built-in, the person whose
  private choice it is), the host is not revoked or paused, the setting allows
  it, the owner's live entitlement allows, and the exact model name and
  manifest digest are in the host's inventory observed within the last minute.
  Anyone else — an organisation admin who may edit the agent included — gets
  `OWNER_CUSTODIAN_MISMATCH`; a model the computer does not report gets
  `MODEL_NOT_LOCAL`.
- The agent page's **Save** is the only activation action. It prepares the
  binding for a newly chosen local model and then activates it in the agent
  writer's transaction (`activateLocalInferenceBinding`, `@nessie/team-admin`),
  which re-proves the tuple: the saver is the person who prepared it and the
  host's custodian, the agent's edit revision, host authorization revision and
  connection epoch, policy version, setting, entitlement and the model's
  presence in the host inventory are unchanged.
- The executor's `local-inference-confirm` command, Desktop's consent dialog,
  the signed confirmation routes and `consent-display` were removed: the
  product owner accepted losing the machine-side guard against a hijacked web
  session routing an agent to the owner's computer. The retired
  `consented_pending_activation` status and consent columns stay in the schema
  only because dropping them would break the previous release mid-swap.
- A browser can manage an already paired executor and show setup doorways, but
  it never scans the browser host.

## Execution and storage

- A local binding is a fail-closed third inference lane. Main generations and
  generative utility calls stay on the exact run pin. Offline, revoked,
  overloaded or failed local inference never falls back to a cloud model.
- Local inference is free: its ledger rows are `billingSource = local_device`
  with no cost, and the organisation's credit budget neither admits nor pauses
  the run — `admitRunFunding` decides `organizationPays` once and both the
  admission gate and the mid-run probe read it. Work the platform does around
  such a conversation stays off the cloud model too: its title keeps the
  interim first line ([reply threads](reply-threads.md)).
- Every provider-input component carries closed provenance. An unclassified
  component prevents attempt persistence and delivery. Recipient entitlement
  is re-read at dispatch; an empty disclosure basis is not sufficient proof.
- Attempts and receipts are bounded, encrypted at rest, deadline- and
  epoch-fenced, idempotent across retries and deleted after the documented
  retention window. Frames are never stored.
  A request has a five-minute **pickup** deadline the worker keeps: a computer
  that has not taken it up by then is nobody being there, and the attempt ends
  (`local_pickup_deadline`). Once a host has taken it, there is no generation
  limit: it lives while the host shows signs of life — its acceptance, then
  every frame, the first token's included, which a large model may need minutes
  for — and the worker withdraws it only after `WORK_IDLE_LIMIT_MS` with none
  (`work_idle`, [tech-and-run-budgets.md](tech-and-run-budgets.md) → "Idle,
  never total"). The deadline signed into the request, at which the host aborts
  its model call and the API refuses its frames and results, is a day-long
  backstop (`LOCAL_ATTEMPT_BACKSTOP_MS`): the protocol has no way to extend it,
  so anything shorter would cut a working model off. A person's Stop or Pause
  withdraws the attempt at once (`cancelled`), so the host stops generating;
  nothing waits for it to confirm. A claim, its exact replay, acceptance and new
  results lock the owning run before the attempt and require a running, uncancelled run
  plus a live deadline and delivery lease. Terminal or parked runs cannot disclose
  new work or accept late generations. A completed exact receipt remains replayable
  after its deadline or run completion. Server timeout/cancellation fences delivery
  and leaves physical admissions occupied until a native terminal proof. An actual
  worker drain preserves the durable invocation; an ordinary transport abort does
  not become a drain or extend the generation's allowance.
- **One socket, nothing polled.** A host holds one outbound WebSocket to the
  API (`GET /api/local-inference/daemon/socket`). Its first message is a
  one-use challenge signed for the host's current connection epoch; the
  server answers `connected` with a connection id, and every later message is
  signed over `{ connectionId, body }` with its purpose and a monotonic
  sequence. The signature is verified in process and each purpose's sequence
  is held in memory for the connection, so a message cannot be replayed on its
  own connection, and the connection id stops it on any other. Only the
  handshake (the challenge row) and the 20-second inventory heartbeat (its
  durable sequence and the host's availability lease) touch the database; a
  frame or any other message writes no sequence and takes no advisory lock.
  A dropped socket reconnects with backoff (1 s doubling to 30 s, jittered)
  and the same handshake under the same epoch: only a new process claims a new
  epoch, so a reconnect never fences the run that pinned the host. A generation
  in flight continues across the drop.
  The server pushes `attempt_available` when an attempt is queued for the host
  or for a sibling host on the same physical resource (only the addressed host
  claims; the sibling holds no slot), and `control` when an attempt is
  cancelled or fenced. The host claims under its coordinator's poll token when
  told, after a drop, or when one of its own generations ends; while another
  process on the machine holds the slot it waits on the coordinator file, not
  on the server. It sends one acceptance per generation, beside the model
  request, and never asks for control again; the socket's ping keeps the
  delivery lease of the attempts it holds. Every API replica listens on
  `nessie_local_inference` (`queued`, `leased`, `result`, `cancelled`), the
  replica holding a host's socket pushes to it, and a per-replica
  reconciliation read once a minute (and on listener reconnect) catches a
  notification lost while its listener was down.
- Local text uses the same disclosure gate, secret redaction and durable final
  message path as hosted inference. Frames pass through and are never stored:
  the replica holding the host's socket hands each frame, exactly as the host
  sent it, to the worker watching that attempt over the internal channel
  (`/api/internal/local-inference/channel`, bearer
  `NESSIE_INTERNAL_SERVICE_SECRET`; the embedded local-mode worker watches in
  process), and a frame nobody watches is dropped. The only database write a
  stream makes is one `firstFrameAt` stamp per attempt. The sealed receipt is
  the only capture: where frames were lost, the worker publishes the rest of
  the receipt's text, never a duplicate. A frame for an attempt the connection
  does not hold, or that was stopped, is dropped and the host told to stop.
  The host coalesces a stream's deltas into frames (a 150 ms window or 4 KiB
  of text, whichever first, and a new frame at every reasoning/text switch;
  `@nessie/local-inference-host`) and sends them beside the model stream,
  unacknowledged; the stream's last frame is marked `final`. A frame per token
  had made the relay, not the model, the pace of every answer, and a thinking
  turn ran out its five minutes. A frame that cannot be sent (a dropped
  socket) is lost, never retried, and never fails the generation.
  Only a validated natural terminal and end of stream prove generation
  stopped; abort or incomplete drain does not. A recovered terminal proof
  releases physical capacity but the receipt remains an error. No relay failure
  starts another model call or becomes `ollama_unreachable`.
  A successful result already recorded in the encrypted journal retains that
  exact receipt after a lost result ACK; recovery adds no contradictory error frame.
  The receipt carries the host's own `generationMs` (request sent to end of
  stream) so transport time and model time are told apart.
  Host failure diagnostics contain only the attempt id, termination-proof flag,
  closed failure codes and HTTP status, never prompts, keys or raw exceptions.
- A model's separate thinking is asked for on a live, shown turn whose agent
  effort is not `none`, and only from a model that advertises Ollama's
  `thinking` capability; it streams as `reasoning_text.delta` frames into the
  run's thought log and rides the receipt as `reasoning`. Silent utility calls
  never ask, so a bounded `num_predict` is never spent on hidden thinking.
  Ollama's per-model thinking levels are not used: nothing discovers which
  models accept them ([inference-reasoning.md](inference-reasoning.md)). An
  OpenAI-compatible model whose chat template takes `enable_thinking` is different:
  a shown turn carries the agent's effort as `reasoning_effort` and a silent
  one switches thinking off through `chat_template_kwargs`, because such a
  server thinks at its own default (Strata's is `xhigh`) unless told.
- The completion review continues the main call instead of starting a new
  prompt: the exact message list that call sent, unfiltered and in order (its
  tool pictures through the same image step), then the proposed answer as an
  assistant turn and one user turn carrying the review task and the delivery
  facts (`completion_review` provenance), on the same tool descriptors. A host
  that keeps its conversation cache reuses the whole prefix, so the review
  costs a short prefill and a hundred-odd decoded tokens, where a separate
  reviewer prompt re-read ~12,500 tokens from scratch (5.2 s on Strata). It is
  a silent call: no thinking, `follow_up_review` usage, the same strict
  decision schema and one corrective request on malformed output. The local
  request carries no response-format field, so JSON mode is the instruction's
  alone here. Jev is never asked: the transcript stays in this lane. The other
  lanes keep the digest reviewer, with Jev first on the Ledger route
  ([tech-and-run-budgets.md](tech-and-run-budgets.md) → "Jev gates").
- Model-returned tool calls are hostile input. They use invocation-scoped IDs
  and enter the ordinary schema, authorization, approval and effect-ledger
  path. The host never receives a tool credential or executes a Nessie tool.
  The host is a relay, not a judge: a call naming a tool the catalog does not
  hold, or whose arguments are not a JSON object (relayed under
  `_malformedArguments`), reaches the worker's catalog gate, which answers it
  with a correctable result the model reads on its next turn. Only a nameless
  call, or a `tool_calls` finish with no call, is the server's protocol error.
- A local failure is surfaced with the sentence that names what to check on
  that computer, never as "an unexpected error": the computer never picked the
  request up before its deadline, it took it and did not finish, its server
  answered in a form Nessie could not read, or its configuration changed. Only
  a server that may have been restarting is retried as transient.
  Delivery-lease expiry is recorded as `lease_expired`, separately from
  `deadline_exceeded`. `acceptedAt` proves receipt; reserving physical capacity
  does not. A lease that expires before acceptance says the computer did not
  confirm receipt; after acceptance it says the computer stopped confirming the
  request. Neither claims the model ran for five minutes. Deadline messages name
  the request's deadline without claiming any maximum was available.
  Historical expiry rows are distinguished by their terminal, lease and deadline
  timestamps. Delivery fencing and physical-capacity settlement remain unchanged.
- Usage is recorded as `local_device` with stable invocation identity and no
  currency cost. Token, tool, time and paid-tool gates still apply.

Before each local request, independent live binding and prompt-recipient checks
run together. Their UOA reads can share the existing in-flight request, but
both must allow before dispatch and no entitlement result is cached afterward.

Settings edits that retain the selected local binding (for example, changing
effort) omit the activation field. Only a newly chosen local model submits a
binding for activation; an active binding is never prepared again.

**A saved choice is a standing grant: it lasts until its owner changes or
removes it.** Save proves the exact sign-in that pressed it. After that, every
run and availability read admits the owner with one of their own *open*
sign-ins in the agent's team (`listOpenUoaSignIns`, `@nessie/runtime`): a proof
whose refresh family still holds a live UOA session whose current local token is
unrevoked and unexpired and whose `AuthSession` was not revoked, the session's
current proof first, then newest, at most three. UOA still decides each proof through
the ordinary human admission, and the chosen proof's custody row is locked and
rechecked when the run consumes it. Signing out on the device that saved it,
that session expiring, switching devices or a sign-out everywhere therefore
never undoes the choice. Another person's proof, another team's, a failed
login's unlinked reference or a signed-out session's proof is never used. A
legacy binding saved before proofs were captured is admitted the same way.

The live local-model setting is read at every use, so disabling it stops runs
and re-enabling it resumes them. The organisation's policy version is only
Save's compare-and-swap token: every write of that setting advances it, at any
level and even unchanged, so it no longer fences active bindings.

When none of the owner's open sign-ins in that team is accepted — they are
signed out everywhere, or UOA refuses each one — the code is
`LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED`. Availability is `unknown` with
`entitlement_unavailable`, and a run refuses with a notice telling the owner to
sign in to Nessie in that team, or a teammate that it works again once the
owner signs in. It is never "choose again": the choice is intact and heals as
soon as the owner signs in. A UOA outage is also `unknown`. The requesting
run's own proof is checked first: when UOA refuses the requester's current
session (`PERSONAL_RUN_PROOF_REQUIRED`) the notice says to sign out and sign in
again rather than to repair the model.

**Choose again** in the agent's Settings → Model remains only for a binding a
real change fenced: an ownership change (`needs_rebinding`), a missing or
mismatched source, or a ChatGPT host whose account changed. Choosing the stored
local model again prepares and saves a new binding under the current session.
A built-in's private choice is repaired the same way, by its own person, and is
never moved to a cloud model in the meantime. The model read behind that field
treats its UOA display names as optional, so a refused name lookup never blanks
the stored choice and hides the control.

## Presence and surfaces

- Desktop and paired executors under the same OS account use one owner-private
  coordinator at `~/.nessie/local-inference`. Its Ed25519 resource key is signed
  into each authenticated host enrollment. The shared physical resource is
  scoped to one Nessie organisation and custodian in v1; a second organisation
  cannot enroll the same key as another pool.
- Server admissions lock the shared resource row. Ordinary generations, utility
  calls and task-set item reservations all count against capacity, initially
  one. Owner controls may set 1–16 slots; lowering the limit drains existing
  reservations. Host Pause/Resume applies to the whole resource. Local
  `local-inference pause` persists before contacting the server, and resume
  remains pending until an authenticated acknowledgement arrives.
- A bound physical slot never expires. A process exit or an aborted HTTP
  request does not prove Ollama stopped generating. A reservation is a poll
  token, not a generation — nothing is invoked before `bind` — so it is held
  only as long as its owner may still reconcile it: a poll the server refused
  outright (a 4xx) admitted nothing and releases its token at once, while a
  lost or timed-out answer keeps the token for exact replay. A token another
  host left unbound for five minutes is reclaimed by the host that is polling;
  the server settles a never-accepted lease within a minute, and an answer
  that still arrives for a reclaimed token is terminated as never invoked, so
  the admission the server committed for it is released. Two paired
  executors on one machine once left the configured model's host waiting a
  day behind a token the other executor, with no model behind it, never
  settled. Such bound slots report `termination_uncertain`
  and admit nothing further. After independently confirming that generation
  stopped, the owner can run `local-inference confirm-stopped
  --confirm-ollama-stopped`; persisted terminal proofs must still be acknowledged
  before a slot is reused. Resume alone cannot discard an uncertain call.
- Poll tokens (sent as the socket's `claim`) are written before dispatch and stored uniquely on the attempt.
  A transport recovering a never-started poll asks for that same attempt and
  admission; it cannot choose the next row because a response was interrupted.
  An idle response releases its local slot before the host forgets the poll
  token. If shared coordinator contention prevents that release, the next poll
  retries the same token; a live process never strands its own reservation.
  New polls share an owner-private FIFO of waiting host intents, so an idle
  host cannot repeatedly take the slot ahead of another team waiting to poll.
  An intent reserves no physical slot or server admission. It expires after
  five seconds without a fresh request, or when its process dies; a stopped or
  hung pump therefore cannot monopolize future polling. Existing never-started
  poll tokens are reconciled before new turns, using the same request ID.
  Reserved, running and uncertain physical slots never expire through this
  scheduling queue, and all intent metadata uses the native privacy checks.
  A mutation lock released between filesystem shape and Windows DACL checks is
  typed path absence, so recovery retries without reconnecting its host. Native
  I/O errors and unsafe access remain failures; live owners and replacement
  inodes are never reclaimed from a stale observation.
  A paused replay returns its fence only for settlement, never for invocation.
  Completed encrypted receipts replay independently before new work is polled.
- A completed pinned result may be recovered after its generation deadline or
  host reconnect. Receipt recovery rechecks the current binding, policy,
  custodian and source disclosure, but need not contact an online host. It may
  never create a generation under an old host epoch or recover an unfinished
  call as a successful final answer.
- Both updated server and native runtime are required. A host without its shared
  resource enrollment cannot claim inference work.

- Availability is a separate server-derived `online | offline | unknown`
  lease. It never reuses human presence or the agent activity state. A busy
  reachable model remains online; stale or unverifiable authority is unknown.
- The owning surfaces are the agent page's Settings → Model and limits and Your settings → Connected
  accounts → AI plans (`/settings/accounts?tab=ai`, whether or not a computer
  is paired; a host-health alert opens it at `#local-inference-host-<id>`).
  Contextual doorways are agent list/detail availability, scoped
  AI models, team and People pages and the paired computer's detail.
- Host status and Pause/Resume/Revoke are one shared component parameterized by
  host scope. Only the owner gets a Repair doorway for an owner-host binding.
- Every visible or executor-facing element must map to a row in
  [`experience.md`](../plans/2026-09-20-local-ollama-agents/experience.md),
  naming its audience, decision, truth source and omission cost. An element
  without such a decision is removed; a required decision without a doorway is
  unfinished.

## Verification

Run the focused commands and inspect the screenshots recorded in
[`docs/testing/local-ollama-agents.md`](../testing/local-ollama-agents.md).
The release gate includes browser states, exact prepare/Save behavior, policy
precedence, local/cloud discrimination, cancellation during a blocked stream,
receipt replay/expiry, malicious tool output, no cloud provider lookup and a
real bounded product-path prompt against an already installed model. Never
pull, delete, update or stop a person's Ollama installation for verification.
