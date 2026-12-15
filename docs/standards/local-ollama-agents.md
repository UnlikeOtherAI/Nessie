# Local Ollama agents

An existing person-owned agent — or a person's own copy of a built-in — may pin
its generative lane to an Ollama model running on that same person's computer.
A team agent pinned that way answers its owner's teammates too while the owner
shares that computer with everyone in the team ([shared computers](#shared-computers)). The host connects through a paired
executor or the signed Nessie Desktop application. The worker remains the
agent runtime: it assembles context, enforces disclosure, authorizes tools,
records usage and writes conversation state. A local host is only an inference
processor.

Claude Code and Codex signed in on the computer are hosts of role `local_cli`
under the same rules; what differs for them is in
[Claude Code and Codex as engines](local-cli-engines.md).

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

These rules cover local weights. [Team Codex](local-cli-engines.md#funding-and-sharing)
has independent team and profile grants and requires no computer share.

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
- **The asking teammate is the prompt's sender.** On a shared computer the
  prompt is sent as the teammate asking, not the owner, and carries only what
  that teammate may read ([what a computer may be sent](#execution-and-storage)).
  The computer runs the model for them; its owner is shown nothing of it.
  Unattended team-wide triggers carry their creator's captured `authorizerOrigin`:
  a trigger armed by the computer's owner runs without a team share, while one
  armed by a teammate requires the team share and sends only what that teammate
  may read.
- **Disclosure of where it runs.** A teammate's availability for the agent
  carries the computer's label with `sharedWithTeam`, so the conversation
  header and agent pages say *Runs on {computer}, shared with your team*; the
  owner's name is not disclosed by it. While the share is off a teammate sees
  *Local model not shared with your team* (`not_shared`). The owner's model
  picker says whether the selected computer is shared and links to its People
  tab when it is not.
- **Funding and attribution.** Local inference stays free (`local_device`, no
  Ledger credits, no organisation budget alert). The run is the teammate's: its
  authority origin, usage rows and the conversation name the teammate who
  asked, never the computer's owner.
- **One slot.** The computer's coordinator capacity (1 by default) is shared by
  everyone using it. A teammate's request queues in the same FIFO as the
  owner's own; nobody gets priority. While every slot is held the availability
  reads online with reason `busy` (*Local model busy — new messages wait their
  turn*). A request still not picked up after the five-minute pickup deadline
  ends with the existing *the computer never picked the request up* notice.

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
  (`PUT /api/v1/inference/local/hosts/:hostId/model-context`,
  `local_inference_model_contexts`), from the field under the model in the
  agent's Settings → Model; until then Save refuses with `CONTEXT_REQUIRED`
  rather than guessing. A reported context always wins over an entered one.
  Save and the heartbeat both apply this rule.
- **Images reach any local model that reports vision.** Worker image
  preparation follows the binding's mirrored capabilities; the Ollama and
  OpenAI-compatible transports both deliver admitted inline image bytes.
- **There is no machine-side approval.** Picking a model on one's own paired
  computer and pressing **Save** pins it. Owner-host-only is enforced on the
  server, twice: `POST /api/v1/inference/agents/:agentId/local-inference/prepare` creates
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
- Attempts and receipts are encrypted at rest, deadline- and epoch-fenced,
  idempotent across retries and retained while the original work or usage can
  recover. The one-hour transport purge starts only after the physical run and
  its accounting root have closed, with no queued execution or unresolved
  reservation. Frames are never stored.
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

**What a computer may be sent** (`localInferenceRecipientRefusal`,
`worker/src/run/execute/local-inference-recipient.ts`). One rule: the person
the prompt is sent as can read every source the run holds. That person is the
computer's owner, or the asking teammate on a shared computer. The whole
consumed basis is checked, with nothing subtracted for the destination, and a
private conversation counts as its channel, so every word of it is covered by
that person being in the room.

A computer runs the model and shows the prompt to nobody, so it is not an
audience. Whose computer it is and who may use it are separate decisions: the
binding and the team share. Who wrote a private message is not asked here.
Authors decide sharing, export and external writes
([private lineage](disclosure-boundaries/private-conversation-lineage.md)),
and those gates are unchanged.

Until 2026-11-16 the computer was treated as a recipient: a prompt carried,
from private conversations, only what its sender or the computer's owner
wrote, and an unrecorded author refused the request. An agent post that
recorded no author is read back as unrecorded (anything older than source
lineage, a watch's or a schedule's post), and every later reply inherits and
stores that marker, so it never leaves the conversation. A Personal Assistant
on its person's own computer therefore answered "hey" with the
source-permission notice, for good. All five refusals production had recorded
were this case, in one-person homes; none involved another person's words.

**A refusal is told as its cause.** Only a source the sender cannot read shows
the source-permission notice. A sign-in UOA refused says to sign in again
(`requester_identity`), UOA being unreachable says access could not be
confirmed (`identity_authority_unavailable`), and a run with no person whose
computer it is says the model's configuration changed (`local_configuration`).
These used to share the source-permission sentence, which sent a person with
an expired sign-in looking for a source setting that does not exist. The
worker logs `local_inference.recipient_refused` with the exact reason and the
run id, and nothing that names a source or a person.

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

### Reclaim after a lost connection answer

An executor host reclaims automatically with a new, one-use daemon challenge,
including when a lost claim answer leaves its saved host epoch behind the
server. The challenge must belong to that same host, organisation and current
server epoch, remain unused and unexpired, and be signed with the paired
machine key under the current parent Computer connection. The transaction
consumes that exact challenge and advances the epoch once. A future host
epoch, an old parent, a removed or revoked Computer, a withdrawn CLI engine
and an invalid signature still refuse the claim.

This recovery applies only to executor local-weights and local-CLI hosts.
Desktop and personal ChatGPT claims retain exact host-epoch admission. All
sockets, frames, heartbeats and attempts retain their exact current fences;
a successful reclaim restores no presence until the new authenticated
inventory heartbeat arrives. Resource enrolment and every run retain their
independent live UOA and selected-team authority checks. No local state,
binding, grant, model or failed request is edited to recover a connection.

The render-free HTTP regression is `test:local-inference-reconnect` through
Turbo; its invocation and limits are in [focused gates](../testing/focused-gates.md).

## Presence and surfaces

- Desktop and paired executors under the same OS account use one owner-private
  coordinator at `~/.nessie/local-inference`. Its Ed25519 resource key is signed
  into each authenticated host enrollment. The shared physical resource is
  scoped to its custodian. Each organisation enrols its own host under independently
  proven live Computer authority; the shared key alone grants no enrolment. All
  enrolments use one physical capacity pool and retain separate inventory, team
  access and agent grants. See [organisation enrolments](../plans/2026-11-10-local-inference-organisation-enrollments.md).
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
  reachable model remains online; physical contention is not disclosed across organisations; stale or unverifiable authority is unknown.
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

## Usage recovery after a worker restart

A local-weights request reserves technical usage in the same transaction that
publishes its durable attempt. The attempt records the original root and
deterministic inference reservation. Before takeover admission, the worker
settles completed encrypted receipts against those original reservations. An
active attempt remains a queue wait; it is never generated again to obtain
usage. Missing or incomplete usage stays unknown. An attempt that ended with no
receipt (for example, the computer lost its connection during a deploy) leaves its
reservation unknown with its full liability; the takeover writes it
`closed_unknown`/`execution_abandoned` and the run resumes from its checkpoint
instead of failing ([run budgets](tech-and-run-budgets.md)). The same holds for
Claude Code and Codex (`local_cli`) hosts. A finished answer is settled but not
yet adopted as the answer, so that turn is asked again. Personal ChatGPT custody
and its authenticated receipt settlement retain their separate existing path.

Older local-weights executions have random worker-promise reservation IDs.
Recovery cannot pair them with nearby responses. A closed execution is
recoverable only when all its model attempts completed under one original
executor fence, their count covers every inference reservation, and every
previously accounted response and token total agrees with the canonical
ledger. Each remaining reservation keeps the greater of its captured liability
and the maximum observed usage among the unaccounted responses, with the
whole execution duration as a conservative time bound. The reconciliation task
event preserves the receipt-set evidence hash, original closure reason and
invocation identities without extending the deployed receipt vocabulary.
Unknown external tool effects, mixed lanes, incomplete evidence and bounded
legacy reservations stay unreconciled, keeping their unknown liability; that never
stops a run. Pure inline orchestration records can
close at their known one call and zero nested usage.

The existing worker progress sweep requeues the same failed physical run only
for its typed usage notice (`root_usage_unknown`, which only runs that failed
before unknown usage became advisory carry) and complete proof. The original job, notice,
authority, model/root pins and durable working views remain. Thread admission,
Stop/Pause and newer work take precedence. Normal run admission rechecks all
current human, team, source and local binding permissions before it resumes.
This is machine-only recovery for the existing conversation capability; it
adds no page, button, trigger or cloud fallback.

Export an exclusive migrated DATABASE_URL and the hosted test encryption ring,
then run `pnpm exec turbo run test:local-usage-recovery --filter=@nessie/worker
--concurrency=1`. The gate checks atomic publication, completed-response replay,
receipt-only takeover, concurrent progress sweeps and refusals for missing,
foreign, inconsistent or superseded work.

Transport retirement checks the original run and root under the accounting and
run locks, then rechecks eligibility before deleting an attempt. Active work,
pending delivery and unknown legacy or invocation usage preserve all receipts
needed for replay and reconciliation, even after an individual attempt is an
hour old. Closed, settled work retains its receipts for one further hour. A
purged historical receipt cannot be reconstructed from a released capacity slot;
missing usage evidence stays unknown.
