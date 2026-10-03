# Agent memories — the Memories view and the memory service connection

Authoritative standard, routed from [`AGENTS.md`](../../AGENTS.md). Read this
before changing how people see, correct or forget what an agent learned, the
memory service connection, or Nessie's source-authorize callback. It is step 6
of [memory gating and learning](../plans/2026-10-02-memory-gating-and-learning.md);
the rules it serves are [disclosure boundaries](disclosure-boundaries.md) →
"Memory and sharing — the rules", and the team boundary is
[the team model](team-model.md#the-team-is-the-data-boundary).

remember.ninja stores, embeds and ranks learned memories; Nessie decides who
may see what. Nessie keeps no copy: every list, inspection, correction and
forget below is a request to the memory service made as the person looking.

## Home and doorways

- **The Memories view** lives beside an agent's documents: Documents |
  Memories (`AgentKnowledgeTabs`, `?agentView=memories`) in the Documents
  section of the agent page's Instructions tab, and the same view at the
  agent's Knowledge doorway (`/knowledge-base/agents/:agentId`). One component
  (`AgentLearningPane`) serves both.
- **The connection** lives on Memory's page in Apps › Integrations
  (`/admin/apps/integrations/memory`, slug `memory`, the AI group): whether
  this Nessie is connected, and **Check connection**. The Memories view links
  to it ("Open Memory settings") when the service is not set up.

## Pairing

Pairing is not a setting a person types and not a per-person account:

1. The operator sets `NESSIE_REMEMBER_URL` (the memory service's HTTPS
   origin) beside `NESSIE_API_PUBLIC_URL` and Nessie's UOA signer settings
   (`loadRememberConnection`; any part missing reads as "not set up"). On
   Remember's side `RN_LEARNING_NESSIE_ISSUER` names Nessie's public API
   origin, whose `/.well-known/jwks.json` already publishes the UOA config key
   Nessie signs with, and `RN_LEARNING_MAINTENANCE_SUBJECT` matches
   `NESSIE_REMEMBER_MAINTENANCE_SUBJECT` (default `nessie-memory-maintenance`).
2. An operator grants Remember `memory.read` and `memory.write` among UOA's
   confidential delegations for this Nessie's domain and product `nessie`.
3. Every request then carries the person's own UOA delegation for the one
   operation (`X-UOA-Delegation`, exchanged per request through
   `createUoaDelegatedIdentityService` with their linked `nessie` account) and
   Nessie's signed memory context (`X-Nessie-Memory-Context`): a 30-second
   RS256 JWT whose `binding` names the person's UOA subject, organisation, team
   and credential epoch, the local organisation and selected team, the agent,
   the destination (`knowledge:<agentId>`) and the exact body hash. An edit's
   fence carries Nessie's service token (`X-Nessie-Memory-Maintenance`)
   instead. Outbound calls go through the pinned `safeFetch` transport and
   never follow a redirect.

**Check connection** (`POST /api/memory/connection/check`) makes one read
(`health`, `memory.read`) and one write (`writeHealth`, `memory.write`) round
trip as the person pressing it, each through its own delegation and the
source callback, creating no memory. Each leg is reported separately — a read
that works never stands in for a write — with what a failure means:
`not_configured`, `identity_required` (no UOA sign-in in this team),
`delegation_missing` (UOA refused the exchange as a deployment fault: no
mapping for that operation), `refused` (Remember refused, its own learning
setup included) or `unavailable` (no answer). A live call needs a deployment
whose connection settings exist; locally Check connection says "not set up".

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

- **List** (`GET /api/agents/:agentId/memories?scope=personal|shared`). The
  personal scope's first page leads with the person's card — the four
  how-to-treat-me slots (`form_of_address`, `language`, `tone`,
  `answer_format`), which follow the person into every room of the team, then
  the card's other entries, which must pass the gate — and continues with what
  the agent learned with them; the shared scope lists what the agent keeps for
  the team, including another agent's shareable lesson (marked, changed
  through that agent). Search uses the same request with `query`; pages
  continue by `offset`.
- **Inspect** (`GET …/memories/:revisionId`): the whole text, its kind and
  state (a draft is `candidate`), and every place it was learned, named and
  linked where the place has a page (`describeMemorySources`).
- **Correct** (`POST …/memories/:revisionId/revisions`): the person's text
  is saved as a draft revision of the version they read — a fence, then
  `admit` with `expectedRevisionId` — whose admission authority is unverified
  and never activates; the version in use stays in use.
- **Forget** (`POST …/memories/:revisionId/forget`): the whole record, every
  version, for everyone it was kept for. Copies already said in a
  conversation stay there; nothing follows a legitimate share.

Who may correct or forget (`memoryCohortWritable`): a person's own personal
memory — team-wide or this agent's — is theirs; a memory kept for the team
needs the agent page's Save authority (`resolveAgentEditAuthority`) and must be
this agent's. Nobody is asked to approve anything.

## The per-agent switch

`Agent.memoryEnabled` (off by default; `GET`/`PUT /api/agents/:agentId/memory`)
is the plan's Permanent/Previous/Off mode collapsed to one switch, changed by
the agent page's Save authority and shown, disabled with the reason, to
everyone else. It is read by capture and learned recall (steps 7 and 8 of the
plan), which are not built yet, so today it changes nothing at run time; the
view itself lists, corrects and forgets regardless, so switching it off never
strands what was already kept. The existing Thoughts pipeline is untouched by
it.

## The source callback

Remember authorizes every learning route except search and the card by
calling `POST /api/internal/remember/source-authorize`. The route is public
to the session middleware only and carries its own proof:

- **Remember's signature.** `X-Remember-Source-Request` is an RS256 JWT by a
  key Remember publishes at `<NESSIE_REMEMBER_URL>/.well-known/jwks.json`
  (fetched from the configured origin only, cached five minutes), issued by
  Remember for this Nessie, for the exact request hash and binding subject, at
  most 30 seconds old.
- **The person** is the Nessie account whose linked `nessie` UOA sign-in is
  the binding's subject at its credential epoch; **their team** is the local
  team that is exactly the binding's UOA organisation and team; their live
  entitlements must still hold it.
- **The answer** (`decideMemorySources`): the sources and revisions whose
  every source lies in the person's readable places and whose cohort is this
  organisation's and team's (a personal one theirs); `mayForget` and the
  edit's `admission` only when the binding's `grantId` names that write
  (`memoryEditGrant`, `memoryForgetGrant`) and the person may make it;
  `mayProcess` for the configured `jina` processor, with no separate consent.
  The decision is signed with Nessie's UOA config key and lives 30 seconds.

It is stateless by construction: the binding Remember echoes is the one Nessie
signed into that request, so it already names the person, the agent and the
one change asked for. There is no grant table, no replay table — a replayed
proof within its 30 seconds yields the same decision for the same request —
and no processor consent record. PR 1052's per-message review job, evaluation
harness, signed graph proofs and cohort configuration table are deliberately
not part of this.

## The budget

No generative model call and no new grant. A search may cost Remember at most
one query embedding (its own); the card is a keyed read; inspection, edits and
forgets are single requests plus one callback.

## Not built here

- Capture and learned recall (plan steps 7–8): nothing writes memories to
  Remember yet apart from a person's corrections, and no run reads them.
- Built-in agents' personal memories: their operational reads are closed
  (`isAgentAccessibleToActor`), so the view does not open for them yet.
- A personal-settings doorway listing one person's memories across agents.

## Tests

`api/test/agent-memories-routes.test.ts` drives every route against a
memory-service stand-in (`api/test/remember-stub.ts`) that verifies Nessie's
signed requests and calls the source callback back with its own signed proof,
the way Remember does. `api/test/agent-memories-team-boundary-db.test.ts`
proves, through the real gate on a database, that Team B's readable places
hold nothing of Team A and that Team A's memory is absent from the view in
Team B — even from a service that returns it — while present in Team A.
