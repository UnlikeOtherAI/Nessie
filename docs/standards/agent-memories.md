# Agent memories — the Memories view and the memory service connection

Authoritative standard, routed from [`AGENTS.md`](../../AGENTS.md). Read this
before changing how people see, correct or forget what an agent learned, the
memory service connection, Nessie's source-authorize callback, or how runs
recall from and admit to the memory service. It is steps 6 and 8 of
[memory gating and learning](../plans/2026-10-02-memory-gating-and-learning.md);
the rules it serves are [disclosure boundaries](disclosure-boundaries.md) →
"Memory and sharing — the rules", and the team boundary is
[the team model](team-model.md#the-team-is-the-data-boundary).

remember.ninja stores, embeds and ranks learned memories; Nessie decides who
may see what. Nessie keeps no duplicate learned store: service records are read
and changed through Remember as the person looking. Explicit user-instructed
local personal preferences also remain reviewable through the same pane, as
described below.

The [public client](https://github.com/UnlikeOtherAI/remember.ninja-learning)
supplies the request types, validation and signing used by the worker and memory
package. A local installation always includes this client. Pairing the remote
service is optional.

## Home and doorways

- **The Memories view** lives on the agent profile in Admin → Agents →
  the agent → Advanced → Memories (`/admin/agents/:agentId?tab=memories`, the
  address it has always had). The profile's Advanced tab opens `AgentLearningPane` without the
  configuration Designer; its controls and rows keep their natural height. Built-in agents
  keep only their supported tabs. Documents under the Advanced tab and the
  Knowledge Finder remain document views, with no Documents/Memories switch.
- **The connection** lives on Memory's page in Apps › Integrations
  (`/admin/apps/integrations/memory`, slug `memory`, the AI group): whether
  this Nessie has a memory service, and **Check connection**. The Memories
  view says nothing about the connection itself: a Nessie without a memory
  service keeps what people ask it to save, and that is not a fault a member
  can act on.

## Pairing

Nessie and the memory service are two services of one deployment, paired by
environment and nothing else. It is not a setting a person types, not a
per-person account and not a grant in UnlikeOtherAI:

1. **Two settings on Nessie.** `NESSIE_REMEMBER_URL` is the memory service's
   HTTPS origin and the one switch; `NESSIE_REMEMBER_SECRET` is the secret the
   two services share, at least 32 characters. Production pins the address in
   `infrastructure/compose/docker-compose.prod.yml`, on the API and the worker
   alike, and the deploy installs the secret from the Actions secret of the
   same name (`set-remember-secret.sh`). Nessie's own public origin comes from
   `NESSIE_API_PUBLIC_URL`, which it already has.
2. **The same three on Remember.** `RN_LEARNING_NESSIE_ISSUER` is Nessie's
   public API origin, `RN_LEARNING_AUDIENCE` its own, and `RN_LEARNING_SECRET`
   the same secret.
3. **Unset, there is no memory service; set, it is whole or nothing starts**
   (`loadRememberConnection`). With no address this Nessie has no memory
   service: agents keep what they are asked to save and learn nothing more.
   With an address, a missing or malformed setting throws at start, naming the
   variable and never its value, in the API and the worker both. A deployment
   never runs half connected, and never reads as "not set up" to the people
   using it.
4. **Every request is signed with that secret** through
   `@remember-ninja/learning`'s `signLearningToken`, the one implementation
   both services use. A token is typed by purpose (context, maintenance,
   source request, source decision), so one purpose never verifies as another.
   A person's request carries Nessie's memory context
   (`X-Nessie-Memory-Context`): a 30-second token whose `binding` names the
   person's UOA subject, organisation, team and credential epoch, the local
   organisation and selected team, the agent,
   the destination (`knowledge:<agentId>` from the view, `channel:<id>` from a
   run, which also names its `runId`) and the exact body hash. An edit's
   fence carries a maintenance token (`X-Nessie-Memory-Maintenance`)
   instead, for no person. Its signed `organizationId` and `teamId` are the original
   cohort's external UOA references, never the local team UUID. The service
   token also binds `endpoint: fence`, the review/epoch event and exact body
   hash. Missing cohort ownership is refused before signing; sibling teams
   cannot share a fence just because their review IDs coincide. The original
   sources, cohort, window and epoch are preserved into admission. Nessie
   sends no `seal` or source-`maintain` request. Public HTTPS calls use pinned
   `safeFetch`. Both public and local learning calls refuse redirects.

Nessie is the authority for who is asking and what they may read; UnlikeOtherAI
is the identity authority behind Nessie and is not called on this path. Every
memory is owned by an organisation and a team and names the agent that learned
it, and every request names all three, signed. So retrieval is always for one
agent, by its ID, inside one team; a shared memory of a team role (knowledge,
experience, procedure, template, example) is readable by every agent of that
team.

### Same-machine development pairing

On Windows, the development API, worker and pairing CLI can send their signed
learning POSTs to a local Remember TLS listener through a Windows named pipe.
The operator starts one foreground relay for the development session. It sends
encrypted bytes only to `127.0.0.1` on the port of `NESSIE_REMEMBER_URL`.
Remember's existing HTTPS listener terminates TLS. Its source authority calls
`RN_LEARNING_NESSIE_ISSUER` at `POST /api/internal/remember/source-authorize`
over trusted HTTPS. Remember checks the signed request hash, rejects redirects
and limits that call to five seconds. Nessie verifies the proof and returns
its signed decision.

1. Use PowerShell 7.6 or later (`pwsh`) on Windows under the same local
   development account as Nessie. Keep both TLS listener ports assigned to
   their intended services. The Remember certificate must identify the host in
   `NESSIE_REMEMBER_URL`. The Maxis slot uses an IP SAN for `127.0.0.1`,
   Remember TLS port 18481 and Nessie callback TLS port 18482.
2. In the relay shell set the following variables. Start the relay from the
   repository root and wait for its ready message. Use a fresh suffix for
   each session and retain the running relay until its clients stop.

   ```powershell
   $env:NODE_ENV = 'development'
   $env:NESSIE_REMEMBER_URL = 'https://127.0.0.1:18481'
   $env:NESSIE_REMEMBER_LOCAL_PIPE = [guid]::NewGuid().ToString()
   Write-Output $env:NESSIE_REMEMBER_LOCAL_PIPE
   ./scripts/remember-local-pipe.ps1
   ```

3. In the API, worker and pairing CLI environments, set the same three
   values. Set `NESSIE_REMEMBER_LOCAL_CA_FILE` to the absolute local drive
   path of the public PEM certificate for the Remember CA (or its
   self-signed TLS certificate). Keep the deployment's existing
   `NESSIE_REMEMBER_SECRET` and `NESSIE_API_PUBLIC_URL`. On Remember, keep
   learning enabled and keep the matching secret, issuer, audience and TLS
   trust for the callback. The CA file on Nessie applies to this pipe alone.
4. In a built development checkout run
   `node packages/memory/dist/remember/pairing-check-cli.js`.
   Exit 0 with **paired with** and the configured origin confirms the
   service answered the probe. **None configured** means the address is unset.
   Then use **Check connection** as an authorized person. For admission and
   recall, use synthetic evidence under that person's agent and team. Check
   a denied source separately.
5. Stop the development clients before closing the relay with Ctrl+C. To
   return to public HTTPS, remove both local settings from the clients and
   restart them. Configuring local transport outside Windows development
   mode fails at configuration load when the service is enabled.

The relay reserves the first pipe instance and holds the name open between
requests. Its protected DACL grants its owner access and denies network logons.
It reads no HTTP headers or bodies. Nessie's learning client enforces the
route restriction before dialing. It serializes a POST for a known learning
endpoint, binds the body to its signed context or maintenance token, and
authenticates the TLS certificate against the configured origin and CA. A
missing pipe, TLS failure or redirect fails the request.

On Windows, `pnpm --filter @nessie/memory test:remember-protocol` exercises
the pairing CLI, operator relay and a disposable TLS protocol peer. It checks
the pipe DACL, occupied name, TLS trust and hostname, signed probe and body,
refusal, redirect and missing listener. Integrated admission, recall and live
source decisions require the official Remember service.

### The pairing check

`checkRememberPairing` (`packages/memory/src/remember/pairing-check.ts`) asks
the memory service's `health` as Nessie itself, for no person
(`createRememberClient().probe`, subject `MEMORY_PAIRING_PROBE`). It succeeds
only when the service is switched on, holds this Nessie's secret and origins,
can verify a database admission, and can reach Nessie's source check, which
answers a probe with a decision that allows nothing. It reads and writes no
memory. The deploy runs it after rollout (`redeploy.sh` →
`verify_memory_pairing`): a broken pairing fails the deploy, because a deploy
can cause it; a memory service that does not answer is reported and the deploy
stands, because nothing in the deploy caused it and it heals without one.

**Check connection** (`POST /api/v1/agents/memory/connection/check`) makes one read
(`health`, `memory.read`) and one write (`writeHealth`, `memory.write`) round
trip as the person pressing it, each through its own delegation and the
source callback, creating no memory. Each leg is reported separately — a read
that works never stands in for a write — with what a failure means:
`not_configured` (this Nessie has no memory service), `identity_required` (no
UOA sign-in in this team), `not_paired` (the service is not switched on, or
does not hold this Nessie's secret and origins: an operator's to fix),
`refused` (the service answered and refused the request, its source check
included) or `unavailable` (no answer). A live call needs a deployment whose
connection settings exist; locally Check connection says "not set up".

## The one gate

What a person may see is decided by the memory gate
(`resolveMemoryReadableScopeKeys`, `api/src/services/memory-gate.ts`): the
scope resolver the recall entry point runs (`resolveAccessibleScopes`), asked
as the person themselves in their selected team — the channels they may open
(public ones of the team included, rule 6), their team and projects, the
organisation, and their own `user:` scope — as source scope keys
(`channel:<id>`, `project:<id>`, `team:<id>`, `organization:<id>`,
`user:<id>`). No memory-specific permission exists.

- Search and the card send exactly these as `filters.scopeKeys`; Remember
  filters inside its one indexed query before ranking.
- Inspecting, correcting and forgetting load the whole revision through
  `materialise`, which Remember authorizes through Nessie's source callback,
  answered from the same gate.
- The view applies the team boundary again to whatever comes back: a memory
  whose cohort is not this organisation's and team's UOA references, or
  another person's personal memory, is dropped, and an inspected revision
  must have every source readable. A source with no scope key, or a memory
  with no source at all, is unknown and never shown (rule 5). The card's
  entries carry no cohort; its team boundary is Remember's keyed read under
  the binding's team.

Removing a person from a source removes its memories from their view.

## What a person can do

- **List** (`GET /api/v1/agents/:agentId/memories?scope=personal|shared`). The
  personal scope's first page leads with the person's card — the four
  how-to-treat-me slots (`form_of_address`, `language`, `tone`,
  `answer_format`), which follow the person into every room of the team, then
  the card's other entries, which must pass the gate — and continues with what
  the agent learned with them; the shared scope lists what the agent keeps for
  the team, including another agent's shareable lesson (marked, changed
  through that agent). Search uses the same request with `query`; pages
  continue by the shared opaque `cursor`, bounded `limit` (at most 100) and
  pagination metadata. Saved preferences and learned memories have independent
  URL cursors, visited-page trails and remembered page sizes, with the shared
  footer below the scrolling pane. Totals are omitted because source checks
  can remove candidates; the footer reports visible rows on the current page.
  Remember offsets are adapted only on the server. See [history verification](../testing/log-history-pagination.md).
- **Inspect** (`GET …/memories/:revisionId`): the whole text, its kind and
  state (a draft is `candidate`), and every place it was learned, named and
  linked where the place has a page (`describeMemorySources`).
- **Correct** (`POST …/memories/:revisionId/revisions`): the person's text
  is saved as a draft revision of the version they read — a fence, then
  `admit` with `expectedRevisionId` — whose admission authority is unverified
  and never activates; the version in use stays in use. So does the thought
  the memory was admitted from, which keeps giving thought recall that same
  wording: anything that ever activates a correction must change the thought
  in the same step.
- **Forget** (`POST …/memories/:revisionId/forget`): the whole record, every
  version, for everyone it was kept for — and the Nessie thought it was
  admitted from. What an agent learns is a thought first and a record named
  by it (`nessie-thought:<id>`, `thoughtRecordId`) second, and thought recall
  runs whether the agent's switch is on or off, so forgetting only the record
  left the agent recalling what the person was told it forgot. The thought
  goes first (`forgetThoughtOfRecord`), retired as a superseded thought is:
  `deleted_at` takes it out of recall, deduplication, merging and admission,
  and `remember_admission: forgotten` says why. Then the record is forgotten.
  If the service does not answer, the agent knows less than the view shows,
  never more, and pressing Forget again finishes it; the other order could
  leave the service saying "forgotten" while recall still served the text,
  with no record left to lead back to the thought. Only a thought of the
  person's organisation and team that was handed to the service is retired:
  shared records retire only that agent's thought; personal records retire
  only a thought learned for that person in the same agent cohort. A string
  card slot belongs to the global personal cohort and may have been learned
  by another agent; other personal thoughts remain bound to their learning agent. Malformed thought identifiers retire no local thought,
  and only after the check below allows the forget; a memory whose thought is
  already gone, or that names none, is forgotten in the service alone. Copies
  already said in a conversation stay there; nothing follows a legitimate
  share.

Who may correct or forget (`memoryCohortWritable`): a person's own personal
memory — team-wide or this agent's — is theirs; a memory kept for the team
needs the agent page's Save authority (`resolveAgentEditAuthority`) and must be
this agent's. Nobody is asked to approve anything.

## The per-agent switch

`Agent.memoryEnabled` (off by default; `GET`/`PUT /api/v1/agents/:agentId/memory`)
is the plan's Permanent/Previous/Off mode collapsed to one switch, changed by
the agent page's Save authority and shown, disabled with the reason, to
everyone else. On, the agent's runs recall from and admit to the memory
service ("Learned recall and admission" below); off, they do neither. The view
itself lists, corrects and forgets regardless, so switching it off never
strands what was already kept. It also gates local procedure/template/example
capture and automatic index suggestions. Explicit requested reads remain
available through the same live source gate. The existing ordinary Thoughts
pipeline — fact/episode capture and thought recall — runs either way.

## The source callback

Remember authorizes every learning route except search and the card by
calling `POST /api/internal/remember/source-authorize`. The route is public
to the session middleware only and carries its own proof:

- **Remember's signature.** `X-Remember-Source-Request` is a source-request
  token signed with the shared secret (`verifyRememberSourceProof`), issued by
  Remember for this Nessie, for the exact request hash and binding subject, at
  most 30 seconds old.
- **The original authority.** The signed opaque `grantId` ends with
  `.uoa.<assuranceCredentialId>`. Remember echoes this existing opaque field;
  the reference contains no credential contents. Nessie resolves the subject
  through its stable `User.uoaSub` reference and prepares and consumes that
  exact encrypted original with the application's human-authority factory.
  Missing, revoked, expired or unavailable original custody refuses the callback;
  an account link, local role mirror or a later login cannot replace it.
  The local organisation and team must match the external references exactly.
  Reads in the Memories view consume the admitted request actor too.
  A learning write additionally matches its run's immutable original capture;
  the final receipt check fences withdrawal during source reads.
- **The answer** (`decideMemorySources`): the sources and revisions whose
  every source lies in the person's readable places and whose cohort is this
  organisation's and team's (a personal one theirs); `mayForget` and the
  edit's `admission` only when the binding's `grantId` names that write
  (`memoryEditGrant`, `memoryForgetGrant`) and the person may make it; a
  run's `learn` grant (`memoryLearnGrant`) yields an active, supported
  admission only for a write that names its run (`runId`), into a cohort that
  fits the person, from sources that all lie in their readable places — with
  no Save authority, because nobody edits an agent by being remembered — and
  marks a person's own personal preference as their explicit instruction;
  `mayProcess` for the configured `jina` processor, with no separate consent.
  The decision is signed with the shared secret (`signRememberSourceDecision`)
  and lives 30 seconds. A pairing check names no person: it is answered before
  any of this, with a decision that allows nothing.

It is stateless by construction: the binding Remember echoes is the one Nessie
signed into that request, so it already names the person, the agent and the
one change asked for. There is no grant table, no replay table — a replayed
proof within its 30 seconds yields the same decision for the same request —
and no processor consent record. PR 1052's per-message review job, evaluation
harness, signed graph proofs and cohort configuration table are deliberately
not part of this.

## Learned recall and admission

For an agent whose switch is on, in a deployment whose connection is set up.
The worker builds one `LearnedMemoryService` at start
(`loadLearnedMemoryService`, carried as `ExecutionDependencies.learnedMemory`);
without `NESSIE_REMEMBER_URL` it is null, and every run recalls and files
exactly as before. With the address set and another setting missing the worker
does not start.

- **Who asks.** The person the run acts for, with the UOA session identity
  their turn carried, in the run's team (`runMemoryPerson`) — and only when
  that identity is the UOA team the run's team is bound to
  (`Team.externalTeamId`), so a session in one team never reads or files
  another's memories. No person or no identity: nothing is asked.
- **Recall** is part of the one entry point (`recallMemories`, with its
  learned half in `worker/src/run/execute/learned-recall.ts`), asked beside
  the thought search, never after it: one keyed `card` read and one `discover`
  per message, in parallel, under `LEARNED_RECALL_BUDGET_MS` (800 ms), after
  which the run proceeds without them. Both send the places the gate already
  computed as `filters.scopeKeys`: the room's contained scopes for automatic
  recall; for a `memory_search` the person asked for, their reach less private
  rooms other than this one. The question's message embedding goes as
  `queryVector` when it is indexed in this deployment's profile
  (`loadQuestionVector`); otherwise Remember computes its own. The card is
  cached per person, agent, team and places by revision
  (`LearnedMemoryService.cards`) — a read-through cache Remember validates on
  every read, never an authority.
- **The gate.** The four card slots load for the person asking in any room:
  they say how to treat that person, not what anyone said. Every other card
  entry loads only when every source lies in the places sent. A discovered
  memory admitted from a Nessie thought (`recordId` `nessie-thought:<id>`) is
  placed by that thought and judged exactly as recall judges the thought —
  live, in the run's team, visible to the running agent and the output's
  audience, its audience within the searched scopes and its whole lineage
  through the containment gate — and that lineage enters the run's sink, as
  card entries' sources do (the slots add none). A discovered memory Nessie
  cannot place carries no sources Nessie can see, so automatic recall in a
  room never takes it; a search the person asked for may, inside the places it
  sent. The team boundary is applied again to everything that comes back.
- **Context.** What passed joins the recalled thoughts in the run's memory
  block — "How the person asking wants to be treated:" for the slots, then the
  recalled thoughts and "Learned memories:" — without any memory a recalled
  thought already shows, by its record or by the revision it was admitted as.
  The block is bounded by one resolver, `memorySectionBudgetTokens`
  (`worker/src/run/execute/memory-budget.ts`): 240 tokens for a model window
  up to 32,768 tokens, 480 up to 98,304, 900 above. `packMemorySection` fills
  it whole entry by whole entry — card slots, procedure index lines, then
  thoughts and learned entries alternating by rank — each entry capped at 220
  characters with its `[memory <id>]` reference kept whole, and the block may
  be empty. Recall returns only what fit, so only that is marked injected;
  what did not fit is logged at debug level with the run id. The budget caps
  injection only, never storage, recall depth or what the agent reads on
  request; `test:prompt-budget` keeps the block and every other prompt
  section under reviewed ceilings. A run whose agent edits its own working
  view (the Agent-managed context strategy) carries the same entries as one
  group per memory, so the agent keeps or drops each
  ([working context](working-context.md#recalled-memories)).
- **Use.** Each discovered memory loaded is reported with `use` — `retrieved`
  for automatic recall, `selected` for a search the person asked for — after
  the fact and never awaited. Every recall-ledger row (`thought_recalls`)
  names the run it was made for (`run_id`); a run marks injected and
  referenced only its own rows. `memory_search` marks the thoughts it returns
  as referenced (`markRecallsReferenced`).
  - **Applied.** The ledger records a deliberate body read (`memory_read`,
    including a page, or an ordinary body result returned by `memory_search`)
    or a reply citation of the memory's `[memory <id>]` reference, or the
    agent keeping the memory when it edits an Agent-managed working view
    (`recordKeptMemories`; a kept index line is not one). Search body
    results are marked together in one transaction; an index descriptor alone
    is not a body read. These are body-read/citation receipts, not proof that
    every returned item influenced the answer. `markRecallApplied` records it
    once per (run, thought) —
    on the run's newest recall row of it, or on a new row when the run read it
    without recalling it — bumps `thoughts.applied_count` in the same
    statement, and keeps the memory-service revision it was read as
    (`remember_revision_id`, `remember_bundle_hash`). Automatic exposure or an
    offered index alone is never applied. Outcomes are observations about the
    run that opened the body, not a causal judgement of the memory itself.
  - **Outcome.** Only an applied memory gets one, `pass`, `fail` or
    `unknown`, from evidence that is not the agent's own claim, through the
    one writer `recordRecallOutcome`. Stored thought reasoning outcomes are separate observations with their own audit record. Four sources write a recall outcome: a **verifier**
    (`PUT /api/v1/agents/thoughts/recalls/:id/outcome`, platform super-admin, which the
    learning evaluation harness signs in as); the person's **next turn**, as
    the room's existing Jev decision judged it — both the one-on-one judgement
    and the channel policy ask, in the evaluation they already make, whether
    the latest message corrects the agent reply right before it, and pin the
    answer as `correctsPreviousReply` (`fail` when it does; a non-correction
    remains unknown. No verdict is written when Jev was not asked or was
    uncertain); a 👍 (`pass`) or 👎 (`fail`) **reaction** on a
    reply a run wrote (`postedByRunId`); and a run that ends **failed or
    cancelled** (`terminal`, `fail`). A completed run writes nothing by
    itself. A later failure replaces a pass and cannot be erased by another
    pass. The superseded pass is subtracted; `passed_count` / `failed_count`
    move with the ledger in the same statement, so concurrent or redelivered
    evidence counts once. Taking a thumb back
    withdraws nothing. The older `user_signal` route
    (`PUT /api/v1/agents/thoughts/recalls/:id/signal`) is superseded by outcomes and has
    no caller.
  - **Ranking.** Recall (`match_thoughts_in_scopes`, mirrored by
    `packages/retrieval/src/fusion.ts`) multiplies the fused score by
    remember.ninja's use prior,
    `1 + 0.05·min(1, ln(1+applied+passed)/ln 11) − 0.05·failed/(applied+passed+failed+1)`:
    at most ±5 %, so evidence breaks ties between memories that match alike
    and never lifts one that does not match. Recency is the same kind of
    prior: the fused score times `0.95 + 0.05 / (1 + days/100)`, counted from
    the last recall or the filing date. Neighbouring ranks score about 1.6 %
    apart, so it puts the newer of two near-equal matches first and moves a
    memory by three places at most. It used to be added to the score instead,
    which let any recent memory outrank the best match; the [recall benchmark](../testing/memory-recall-benchmark.md)
    measured that and chose the 5 %. `searchThoughtCandidatesInScopes` orders
    its rows by that score itself: it joins the ranked rows back to `thoughts`,
    a join keeps no order, and recall keeps the first rows it is given.
    A recalled thought whose cosine is under its embedding model's floor
    (`THOUGHT_FLOORS`, 0.60 for `jina-embeddings-v3`) is left out of the memory
    block; a model without a measured floor keeps every thought.
  - **Reported to the memory service.** After the run, the worker reports the
    outcome of each applied learned memory as `use` with `kind: 'outcome'`,
    `outcome` `pass` or `fail`, `mode: 'production'` and the source as
    `reason`, as the person the evidence came from, never awaited
    (`reportLearnedUse`). The terminal and next-turn sources report today; a
    reaction or a verifier verdict, written by the API, updates the ledger and
    the counters and is not yet reported. The evaluation harness reports its
    own verdicts with `mode: 'evaluation'` and `reason: 'verifier'`.
- **Admission** runs in the run's consolidation job, after the reply. Every
  memory consolidation files is marked `remember_admission: pending` with the
  agent and the person who asked (`remember_asker_id`), then admitted
  (`admitWaitingMemories`, `worker/src/run/memory-admission.ts`) through a
  fence and `admit` as that person, with the run's `runId` and a `learn`
  grant. Its sources are its source messages under the scope key its audience
  names; a person's preference goes into their personal cohort with its
  `cardSlot` and no agent, so a slot follows them across the team; everything
  else into the agent's shared cohort. The job payload carries the asker's
  session identity (`uoaIdentity`); without it nothing is admitted. A failed
  admission leaves the Nessie thought as the record, and that person's next
  run with the agent retries it. Only a refusal of the memory itself counts
  against it, and after five it stays Nessie's own. A fault of the service —
  no answer, not paired, a sign-in that cannot be used — stops the batch and
  counts against nothing: an outage or an operator's mistake never costs what
  an agent learned.
  A memory is only ever admitted under the delegation of the person whose run
  filed it.

## Team practices

A shared agent can propose a procedure, template or example via `memory_save`
or post-run extraction. The tool takes `teamPractice: {title, applicability,
examples}` beside `kind` and a complete learned Markdown document in `content`.
It takes no audience or evidence IDs. Only the worker sees pending proposals.
Each run can nominate four distinct entries across both paths. The receipt
reports when the limit is reached. An unassessed nomination expires after
24 hours even if consolidation never runs, releasing its resubmission key.
Consolidation reserves the run once and saves a private filing plan. A retry
resumes at the first unfinished stage. If the source changed before filing,
the worker discards the proposals and rebuilds the episode from current
eligible messages without asking the model again.

A known limitation applies after 30 seconds from reservation. A duplicate delivery
can file the deterministic episode even if the original selector is still
running. The late extraction is discarded. No practice from that late
answer is published. Explicit nominations are independent of extraction.

Room memories and the episode commit in one transaction. Nominations and a
separate review job commit together before the worker clears the plan.
Review retries cannot repeat extraction, room filing, admission or a repeat
count for the same run. Review never suppresses ordinary room learning. An agent cannot use direct capture to write a team, project or
organisation memory. Private Agent Store installations remain agent-only.
A procedure can be tool-free. Only observed tools referenced in Steps are
carried into the approved practice for tool filtering.
For older explicit saves, merging uses the stored kind, then the learning
kind. A procedural row with neither field merges only with procedures.
Markdown structure alone cannot distinguish a template from an example.
The [learning boundary](disclosure-boundaries/learning.md) governs both paths.

Advanced → Memories uses the existing shared list. The published Thought has
no source channel, project, thread, message, requester, run or tool-call IDs.
Only its approved fields and structural learning state are shared. Privacy
approval does not certify reliability. Remember admission verifies the exact
entry hash against the private review receipt and cites the team Thought as
an artifact. The original requester's delegation is selected by a private
join. The Agent Store does not export these practices or their private drafts.

A shared practice cannot be edited in place or through a Remember draft.
Ask the agent to propose a correction in a run that has read the current
version. Only a fresh approval can replace it. Forget remains available and
replaying the original nomination cannot restore it. A practice provides
evidence only and cannot authorise an action or override project instructions.

## Before a memory is saved

The agent heard the conversation, so it decides what a memory means. Jev reads
every save beside what is already held and raises what it sees. Nothing a person
said is lost on one classifier's word.

`memory_save` (`saveCheckedMemory`, `worker/src/run/pa-tools/memory-save-check.ts`)
asks Jev in one call (`checkMemorySave`, `packages/memory/src/save-check.ts`) how
the new memory relates to each held one: does that one say the `same`, is it
changed by the new one (`replaces`), is the new one an `exception` to it, or is it
about something else (`separate`). "Prefiere respuestas más cortas" and "Keep it
brief" are one wish, "refunds within 3 days" and "refunds within 5 days" are two
rules, which no distance tells. The call also reads whether a wish is only for
this one answer, and whether the person's message shows that the last reply went
without the memory.

| Jev is sure (0.9) | What happens |
| --- | --- |
| `same` | The held one stays and counts as their newest word. An agent whose version says more saves it again with `replaces` |
| `replaces` | Both are kept, and the agent is given the id of the old one and asked whether it still holds |
| a wish for this one answer only, and nothing held says the same | Nothing is saved yet. The agent reads the message once more and sends the same text again to keep it, or asks the person whether they want it from now on |
| anything else, doubt, a timeout (4 s), a failure, a text too long to read whole, no evaluator (a personal plan, a local model, no Ledger) | Saved as before. A duplicate costs a line; a lost wish costs the person |

When a run confirms a change, its retained source can include the old text.
Revalidation accepts that exact version only if the replacement audit names this
run, agent and successor. The original content hash, team, audience, lineage
and forget checks still apply. A fresh read cannot use that exception.

**The agent names what a new memory replaces** (`replaces`, the id shown beside
each listed memory). That one is retired in the transaction that saves the new
one, under a lock that holds **Forget** off, and the agent is told to say what
changed. It is left as it is, and the result says so, when:

- nobody is asking (a schedule, a trigger): what a conversation no longer holds to
  is settled after the run, from what was said;
- it was not said in this conversation: a wish changed in private leaves the one a
  room was told;
- one is a way of working and the other a fact or a wish (`isWidenableKind`);
- the memory service keeps it too: **Update memory** and **Forget** are for that;
- it is a wish, and Jev is sure that the person's message says nothing of it
  (`not_theirs`), as when a document or a web page asks for the change;
- Jev is sure that the two stand side by side. Sending the same save again settles
  this one.

Other rules of the check:

- **Compared only with what counts the same way.** A preference is compared with
  that person's preferences said in this conversation that the run may carry
  (`heldPreferences`, the reading a run is told from); a room's memory with that
  room's memories of its kind (`loadHeldMemories`), nearest first. At most twenty,
  the named one first, and never one about somebody else (`subject_user_id`).
- **The result names held memories by id only.** `memory_read` opens one, checks
  who may read it and records the source, which a quote in a tool result would not.
- **Saves of one run go one at a time**, so two saves in one turn read each other.
- **Every answer is kept in the memory's history** (`thought_audit_logs`, action
  `save_checked`: ids, choices, probabilities and what came of it, no words), and a
  retired memory's shows who asked (`replaced`). A save that was asked about and
  never sent again is in the worker log. The threshold has been tried on labelled
  cases with stand-in models only, so these records are what it can be set by.
- **Asked directly, not through the run's evaluator.** That one carries the whole
  system prompt along (`createAdmittedRunDecision`), which with twenty memories is
  more than Jev reads. The call is paid for as the save it belongs to, like the
  embedding beside it, about $0.00003.

**After a run** (`checkConsolidationWrites`,
`packages/memory/src/consolidation-check.ts`) at most five held memories are
compared for each write, and there is no agent to ask. So two signals are needed
to drop one: a sure `same` refreshes the held memory only when the two are also
close enough by embedding for one to replace the other (`mergeFromCheck`). A sure
`separate` or `exception` keeps the similarity thresholds (`decideMemoryMerge`)
away from it, and everything else is theirs to decide. Neither merges memories
about two people, nor touches a wish the person told another agent or in another
conversation. Card slots, learned documents and episodes have their own rules and
are not asked about.

**Room in the prompt.** The five newest wishes lead the memory block. Later ones
come before procedures and facts only while wishes hold less than half of it, and
otherwise take what is left at the end (`packMemorySection`).

## When a saved wish was not followed

Somebody who says the last reply went without a memory they had saved has met a
fault, and which one is a structural fact: that reply is the message right before
theirs in the conversation (`previousReplyRunId`), and its recall receipt says
whether the memory was in front of the model (`traceUnfollowedMemory`,
`worker/src/run/pa-tools/repeated-ask.ts`).

- `not_shown`: recall did not bring it, or newer ones filled the block. For a wish
  that is a fault of ours; for a fact or a procedure it can be a question that was
  worded far from it, which is why the report carries the kind.
- `not_followed`: the model saw it, in the prompt, in a search of its own or
  opened, and answered otherwise.
- Nothing, when Jev is not sure the message complains; when the message before is
  not this agent's reply to them, was written before the memory was saved, or came
  from a schedule, a delegated child, ticket work or a run on the person's own
  plan; or when the run may have been refused the memory on purpose (its recall
  floor).

Saying a wish again is no complaint by itself. One that is counts also when the
same message changes the wish. It is kept in the memory's history once for each
message (`asked_again`, `recordAskedAgain`), however often the job is retried,
then logged and sent to error tracking as `saved_memory_<cause>`, grouped by kind
and model, with ids and codes only. What the person wrote stays in their
conversation. The agent is told to follow it strictly, and from that person's
second complaint within 30 days to offer the report card
([nessie-support.md](nessie-support.md)); only the person sends their words to
us, by pressing it.

Pinned by `packages/memory/test/save-check.test.ts`,
`worker/test/db/local-personal-saved-again.test.ts` and
`worker/src/run/execute/context-memory-blocks.test.ts`.

## Replaced memories

When a process or fact changes, the new memory replaces the old one and the
old one leaves automatic recall; it stays readable for someone who asks how
things used to be.

- **What replaces what.** The extraction call is shown the memories the run
  recalled (`existing`, at most ten) and, for any kind, names in `supersedes`
  those the conversation says changed or no longer hold. That is the model's
  judgement of meaning, in any language; nothing matches words. Only an id it
  was shown counts (`ExtractedConsolidationCandidate.replaces`). Filing
  retires each one in the same audience and team (`decideMemoryMerge`,
  `supersedeMemory`), and the similarity rule still catches a restatement the
  model did not name. A memory the run did not recall cannot be named. An
  agent's own `memory_save` names the one it replaces itself
  ([Before a memory is saved](#before-a-memory-is-saved)).
- **Retired, not erased.** A replaced thought keeps its text, takes
  `deleted_at` and names its successor in `superseded_by`, so no recall,
  search, merge or admission sees it.
- **History on request.** `memory_search` with `history: true` lists under
  each memory the versions it replaced, newest first, at most five
  (`worker/src/run/pa-tools/memory-history.ts`). Each is read through the
  exact-read gate as the person asking (`recallMemories` with
  `replacedVersion`), so it appears only where they may open it, and it enters
  the run's sources like any read. A forgotten version is never shown, and
  nothing a forgotten or unreadable version replaced is reached through it.
  The agent's memory-tool guidance says to search with history for how
  something used to be; that question in chat is the doorway.
- **Measured** on the recall benchmark: with both versions of a changed
  process stored, the replaced one came back for 75% to 94% of questions about
  the current process; with only the current one live, for none.

Pinned by `packages/memory/test/consolidation-candidates.test.ts` and
`worker/test/db/memory-gating.test.ts`.

## Standing facts about the person asking

What a person says about themselves in passing (a diet, the hours they are
away, a spending limit) should shape later requests about other things. No such
request resembles the fact, so the ranked search does not find it: on the
[recall benchmark](../testing/memory-recall-benchmark.md#buried-clues-17-november-2026)
it came back for 0% to 5% of the requests it should change. Automatic recall
therefore reads those facts by key, beside the search. It is part of the
ordinary Thoughts pipeline and needs neither the memory service nor the agent's
switch.

- **Filed as a memory of its own.** The extraction instruction
  (`BASE_INSTRUCTION`, `worker/src/run/memory-candidate-extraction.ts`) asks
  for a standing fact a person mentions about themselves as a separate
  candidate, apart from the task it came up in, brief but with its
  particulars, with `subject: person`. The model judges what is such a fact;
  nothing matches words.
- **Marked with whom it is about.** `planMemoryWrites` names the one human
  whose words a `subject: person` candidate cites, and `memoryMetadata` stores
  them as `subject_user_id`. Several authors, or none, name nobody. Where the
  memory is filed does not change: a fact stays with its room, a preference is
  the person's own.
- **Read by key.** `recallStandingFacts`
  (`worker/src/run/execute/standing-fact-recall.ts`) reads the asking person's
  live facts and preferences (`STANDING_FACT_KINDS`; never an episode or a
  decision, and never a card slot, which has its own path), newest first, at
  most `MAX_STANDING_FACTS` (20). It reads in the audiences the search itself
  was given and holds each row to the search's row rules and its team and
  lineage gates, so it loads nothing the search could not have returned: in a shared room what was
  said in that room, in the person's own assistant's home whatever they may
  open. A fact is loaded only for the person it is about, and never for a
  search a person asked for.
- **After ranked recall, in the room it left.** `packMemorySection` takes
  standing facts last, as thoughts, into the budget the ranked entries did not
  use. They never displace one, and a 240-token block usually holds none. Each
  line reads `About the person asking: …`, because the stored sentence names
  nobody.
- **A source of the run only when shown.** The lineage and version of a fact
  the block keeps enter the run's sources (`retrieveRunRecall`); one the block
  left out does not. A keyed read writes no recall-ledger row and does not
  refresh a memory's access time, so it never lifts a fact in a later ranking.
- **Loaded once, and never at the search's expense.** A fact the search
  already took is not read again, and one the memory service offers as a
  learned entry is left to it. A keyed read that fails is logged with the run
  id and costs only the facts: what the search found still loads.

A memory filed before 17 November 2026 has no `subject_user_id` and is not read
this way.

Pinned by `packages/memory/test/consolidation-writes.test.ts`, the packer and
index tests in `worker/src/run/execute/memory.test.ts` and
`memory-index.test.ts`, and `worker/test/db/standing-facts-recall.test.ts`,
which drives the real recall entry point: a fact loads for its person in its
room and not for another, never crosses a room or a team, and leaves every
ranked memory in place.

## How a person wants to be answered

"Shorter answers, please" is about every later reply, and no later question
resembles it. An agent that agreed, saved nothing and wrote long answers the
next day is the failure this section exists for.

- **The agent saves it in the same turn.** The memory tools' guidance
  (`buildMemoryToolsBlock`) asks for `memory_save` with `kind="preference"` when
  somebody says how they want to be answered or worked with from now on, and for
  nothing when the wish is about one answer. A changed wish names the one it
  replaces. One already listed is saved again only when the person has to ask for
  it again, which records that it was not followed. The model judges which it is;
  nothing matches words. `memory_save` is loaded from the
  start for every run answering a live person (`startup-tools.ts`), so no
  catalogue search stands in between.
- **Read by key, before everything else.** `recallStatedPreferences`
  (`worker/src/run/execute/personal-preference-recall.ts`) reads the person's
  preferences for this agent, newest first, with no search, embedding or ranking.
  Each is about every reply, so one left out is one not followed: the block's own
  token budget ends the list, or twelve of them (it was five).
  They open the memory block under "The person asking told you how they want to
  be answered. Follow it in this reply…" and are packed first. A failed search
  or embedding costs the rest of the block, never these.
- **Every agent the person writes to**: the direct chat with an ordinary agent,
  the Personal Assistant, the built-in agents, and rooms. A turn nobody is
  asking (a schedule, a trigger, a delegated child) reads none.
- **Where it was said decides where it counts.** Said alone with the agent, it
  counts wherever the person is alone with that agent. Said in a room, it counts
  in that room, for that person only. Something said in private never shapes a
  reply others read, because the reply would show it. Each preference also
  passes the run's own recall floor, so it never shuts a project write or
  narrows who may read a reply.
- **Reading the conversation is the access.** Each read checks again that the
  person may still open the conversation, the turn and what the saving run
  carried, and the project when the room belongs to one. Homes, direct messages
  and shared rooms hang from the team's channel root, which has no members, so
  it is never asked for (`explicit-personal-thoughts.ts`). The same check serves
  saved facts and the Memories view.
- **Per agent.** A preference belongs to the agent it was told to. The same
  words told to a second agent are saved again for that one
  (`captureThought`'s duplicate check compares the saving agent, the room and
  whether the first source still exists).
- **Newer counts.** A changed wish is saved as a new preference, and the agent
  names the one it replaces
  ([Before a memory is saved](#before-a-memory-is-saved)). When it does not, both
  stay: the block is newest first and says the newer one wins. A wish said again
  counts from then. **Update memory** and **Forget** in the Memories view work as
  for any explicit save.
- **Not there**: a run on somebody's own ChatGPT plan has no memory, so it has
  no preferences either. The Memories view does not open for the Personal
  Assistant and the built-in agents ("Not built here" below), so there a person
  changes or withdraws a wish by telling the agent.

Pinned by `worker/test/db/local-personal-preference-recall.test.ts`, which
drives the real recall entry point, and the packer tests in
`context-memory-blocks.test.ts`.

## The budget

No generative model call and no new grant. Saving a memory may cost one Jev call
([Before a memory is saved](#before-a-memory-is-saved)). Automatic recall adds one keyed read
of the asking person's standing facts, with no embedding. A search or a run's discover may
cost Remember at most one query embedding (its own), and none when the
question's message embedding is supplied; the card is a keyed, revision-cached
read; inspection, edits, forgets and each admission are single requests plus
one callback; use reports are never awaited.

## Not built here

- Built-in agents' personal memories: their operational reads are closed
  (`isAgentAccessibleToActor`), so the view does not open for them yet.
- A personal-settings doorway listing one person's memories across agents.

## Tests

Run `DATABASE_URL=… pnpm exec turbo run test:remember-protocol --filter=@nessie/memory
--filter=@nessie/worker --filter=@nessie/api --concurrency=2`, with `TZ=UTC` and the
hosted-mode test encryption ring from the testing standard. The gate builds all
dependencies and runs the worker database fixtures before the API fixtures.

`packages/memory/test/remember-maintenance.test.ts` verifies the actual
signature and exact external team/body binding, and rejects missing or malformed
team ownership before any request. `remember-connection.test.ts` beside it
covers the environment (off, whole, or a named failure), the one signed context
a person's request carries and the pairing check's reading of every answer. The API and worker maintenance protocol
tests make both stand-ins refuse wrong/missing team claims, changed bodies and
forged signatures; each fence is keyed by its full cohort, review, epoch and window.
The route and consolidation database tests retain original source lineage and
prove the signed external team differs from local database ownership. These are
local protocol proofs; Remember's receiver/database isolation and production
learning require their own verification.

`api/test/agent-memories-routes.test.ts` drives every route against a
memory-service stand-in (`api/test/remember-stub.ts`) that verifies Nessie's
signed requests and calls the source callback back with its own signed proof,
the way Remember does. `api/test/agent-memories-team-boundary-db.test.ts`
proves, through the real gate on a database, that Team B's readable places
hold nothing of Team A and that Team A's memory is absent from the view in
Team B — even from a service that returns it — while present in Team A.
`api/test/agent-memories-forget-db.test.ts` files a learned thought, admits it
through the worker's admission, forgets it through the route as a person with
the Save authority (after refusing one without it) and asks the one recall
entry point: nobody in the room recalls it afterwards, while a memory learned
beside it is still recalled; a forget the service
does not finish leaves the thought out of recall and is finished by pressing
again; a memory whose thought is gone or that names none is still forgotten;
and another team's thought is never retired.
`worker/test/db/memory-learned-recall.test.ts` drives learned recall and
admission through the real recall entry point and consolidation job against a
stand-in (`worker/test/db/remember-fixture.ts`) that can return everything:
the asker's slots load in a shared room and their other entries only where
the room may read them; a discovered memory passes the room's gate as its
thought would and never reaches another team; admission sends scope keys and
the card slot behind a fence, and a failed one is retried by the next run;
recall proceeds when the service is slow; and without the connection or with
the switch off nothing changes.

### Published learning from the Agent Store

An install that selects learned memories files the published text under its new
agent, in its selected team. A shared agent uses the team audience; a private
agent uses its own home conversation. Every seed records
`memory_origin: agent_store_install`, its kind and the listing/version/item
references. It carries no private conversation lineage. Seeds are restricted to
the installed agent for recall, so two installations remain independent.

The install stores `includeLearned`: declining this group persists through
**Load the rest**. Retry is the installer's action on their own agent. A partial
failure does not undo the install. Source-item identity is unique per installed
agent, including retired thoughts, so retry neither duplicates nor resurrects
forgotten learning. The origin's loaded count includes forgotten seeds as
previously filed, rather than suggesting they are waiting to be restored.

Admission uses the existing learning grant and the installer's next run. A seed
without message sources supplies one artifact source: the published item, rooted
in its version, under the seed's current audience scope. The ordinary source
callback still verifies the cohort, run and source scope; publication creates no
new grant. Other thoughts without message sources remain inadmissible.

## Explicit local personal saves

The existing Memories pane also owns explicitly saved personal preferences and
facts or procedures saved at the person’s request in a private chat
(`memory_origin=agent_memory_save`). Its `store=local` list uses the same selected
team and source access resolver even without a Remember connection. A structural
`local.<Thought UUID>` revision identifies an immutable local revision, not a
Remember revision. Operational episodes and public-room knowledge are excluded.

List/read/correct/forget require the exact requester, personal or private-chat audience, saving agent,
selected team, original raw-human source message/run/channel and current access
to every retained source. Unknown or revoked provenance is absent. Correction
creates a new Thought with unchanged original lineage and a supersession link,
atomically retiring the prior revision; Forget soft-retires it. The same transaction
retires automatic copies from the same original message and consolidation derived
from runs that actually received the memory. It preserves independent identical
prose. Content-free run tombstones block delayed consolidation after the recall
ledger has been cleared. Both write an
actor audit receipt. Retired IDs cannot mutate or return to active recall.
Corrections have no inherited embedding and do not enable learning/admission.

A local record already admitted to Remember keeps its existing remote correction
(draft) and whole-record Forget semantics. Its local ID never bypasses the remote
revision's authority. A disconnected service refuses these linked operations;
it does not silently leave an active alias in another store.

Preferences among these saves follow
[How a person wants to be answered](#how-a-person-wants-to-be-answered). Automatic
recall of the saved facts is structural and bounded: only a current
raw-human turn in the canonical single-human ordinary Agent DM may take up to
five current explicit facts for that user/agent/team, newest first with stable ID
ordering. Each original source is revalidated. Shared rooms, background work,
foreign/unknown authors and project-write/private-checklist floors exclude
facts. No content classifier or extra inference is involved. These explicit user
instructions remain independent of `memoryEnabled`, which controls Remember
recall/admission; they do not authorize autonomous learning.

The existing recalled-memory rendering, receipts and disclosure sink carry these
saves once, deduplicated against semantic/Remember results. The existing
five-item total and 220 UTF-16-character per-entry projection remain unchanged.
An explicitly saved procedural record retains its stored type through the
personal recall projection. It is offered as an unverified index requiring
`memory_read`, so truncation cannot silently remove its later steps or
preconditions. This uses the existing thought slots, not the three-slot learned
document list. An offered index preloads the reader only when that operation
is already authorised, including after checkpoint restoration. A search that
already returned body text needs no redundant read. Exact representative context
deltas and fixture/browser evidence are recorded with the focused local-memory
evaluation.

Verification uses exported `DATABASE_URL` with `turbo run test:local-memory`
for API and worker; the API task orders the worker prerequisite. The existing
Remember protocol gate remains required after shared recall changes. Rendered
local review/correction/forget uses `@nessie/admin test:e2e:local-memory`.

A linked local ID can finish a prior failed remote Forget through its exact
forgotten tombstone under the same current source authority. It cannot reopen,
edit or recall that tombstone. The materialised service record must name that
exact original Thought; local retirement alone never confirms remote erasure.

Candidate pagination for explicit personal records joins the original `source_run_id`
to its actual saving agent before the 25-row limit/offset. The saving agent is not
copied into a trusted metadata field. Review and keyed recall share this bounded
selection and revalidate every loaded record's current original source authority;
newer same-person records saved by other agents cannot hide this agent's records.

The personal-home recall exception requires an explicit selected tenant team
that agrees with the admitted run's physical room team and organization. Membership in both teams
or a missing selection cannot substitute for this agreement. The general durable
run-team resolver and ordinary shared-room recall remain unchanged.

The local headless `@nessie/admin test:e2e:agent-memories` journey checks the
profile doorway, URL restoration, Back, built-in and reader boundaries, and
document chrome without memory reads. It captures desktop and phone documents,
instructions, and loaded, detail, shared, empty, disconnected, loading and error
memory states. Set `AGENT_MEMORY_EVIDENCE` to an external directory;
`AGENT_MEMORY_PHASE=before` captures those states on the base revision.

## Original user-message indexing

Original incoming messages are indexed verbatim with their embedding and source
identifiers, without generative metadata or reasoning enrichment. Explicit
conversation-summary captures retain that enrichment; post-run consolidation
still extracts durable memories. A raw message is evidence of what was said or
requested, not evidence that the work was completed. Automatic entries and
deliberate search results identify that distinction. Ordinary recall excludes
a raw copy whose source message is the current request, before admission and
recall logging; the stored copy, earlier messages and authorised exact-ID reads
are preserved. The labels count in the existing rendered memory budget.

The guide asks for focused memory_search when a procedure, decision or preference
is missing from the index. Batch independent questions in one tool turn (limit 3);
skip self-contained requests. No classifier/planner call, boolean or type enum is added.
An authorized index may offer memory_read. A read receipt proves retrieval only.

Conversation summaries are labeled as derived evidence. Open the original for exact wording and qualifications. An empty lexical-only search identifies that retrieval mode. When no source is searched, the tool reports that separately.

When a person asks to reopen or quote a recalled memory, the agent can open
its cited ID with `memory_read`. Runs with that tool receive this guidance
alongside the instructions for reading a procedure index.

Search labels shortened text as a preview. Open the full body with memory_read
before relying on a qualification that may fall beyond the preview. Body pages
use UTF-16 offsets and cap each response at 4,000 units. Continue with the
returned nextOffset, which may be one unit earlier to keep an emoji intact.
Every page checks the current source grant. Local memory lists show at most 100 readable records per
page. The continuation points to the next readable candidate using the same
ordered search. Denied candidates do not shorten a page or create an empty
last page.
