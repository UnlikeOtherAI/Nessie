# Verification and adversarial review: what changed

Part of [the ontology proposal](overview.md). On 2026-12-10 the proposal went
through two checks. This file records what they found and what was changed.

## Claim verification

Nine independent verifiers re-read every document against the code, the
standards and the cited sources. Corrections to the research reports are
listed in a Verification section at the end of each report.

| Document | Claims checked | Wrong | Imprecise | Notes |
| --- | --- | --- | --- | --- |
| [A domain model](research/a-domain-model.md) | about 135 | 0 | 2 | All 1,042 cited line ranges resolve; every count recounted |
| [B retrieval and context](research/b-retrieval-and-context.md) | about 95 | 0 | 3 | All 454 ranges resolve; benchmark figures quoted correctly |
| [C retrieval and memory literature](research/c-literature-graph-retrieval-memory.md) | 40 works, about 150 numbers | 4 numbers | 1 not found | Every work exists as cited |
| [D operational ontology literature](research/d-literature-operational-ontologies.md) | 27 entries, about 95 claims | 4 | about 11 not established | Mostly pages that refuse automated fetching |
| [E actions, tools, events](research/e-actions-tools-events.md) | about 85 | 8 | 17 | Static tool counts are estimates; structure confirmed |
| [F extensibility, links, search, UI](research/f-extensibility-links-search-ui.md) | about 165 | 2 | 14 | Nearly every count reproduced exactly |
| `overview.md`, `kernel.md` | about 115 | 3 | 14 | Plus 3 citations pointing at the wrong report |
| `retrieval.md`, `actions-and-events.md` | about 90 | 0 | 17 | Plus 2 unsupported citations |
| `surfaces.md`, `phases.md` | about 123 | 3 | 15 | One conflict with a standard |

Corrections that changed the proposal's content:

- **"What changed around a document" is partly answerable today**, in 3 calls
  and 3 requests; what is missing is a version list from a page id and the
  audience.
- **Memories already carry a free-text `about` and a coarse `subject`.** The
  proposal adds typed references beside them, not a new field of that name.
- **Realtime must stay content-free.** The first draft let events carry
  changed card fields; [ticket activity](../../standards/ticket-activity.md#realtime-is-content-free)
  forbids it and makes the client's refetch the entitlement check.
- **Refetch against patch is 852 to 169**, not 561 to 69.
- **Clients is not MCP-only**; CRM, outreach and templates have builtins.
- **Ticket work, Sentry triage and package authoring also skip recall today.**
- **A calendar event already has a hover card**, so "no preview exists for any
  kind" was wrong.
- Several counts are estimates or lower bounds and now say so: about 430
  builtin tools, over 500 MCP tools, roughly 85,000 tokens of tool text, at
  least 47 files for Tables, at least 12 reads for a ticket dialog.

## Adversarial review

[Codex Astra's review](reviews/astra-adversarial-review.md) was written
against the first draft and its verdict was **rework**: five blocking and nine
serious findings in the shared contracts, with a recommendation to cut the
plan to one doorway. Every blocking and serious finding was accepted. The
recommendation to cut everything else was not accepted at the time; the
second round changed that ([below](#second-round-what-stays-broken)).

| Finding | In short | Disposition | Where it is fixed |
| --- | --- | --- | --- |
| B1 | A readable id does not say which fields, version or destination the viewer may receive | Accepted. The owner returns the admitted projection in one call; no viewer-independent card; exceptional entry points stay isolated | [kernel](kernel.md#object-type), [retrieval](retrieval.md#resolve) |
| B2 | Limiting before admitting lets hidden rows change counts, order and paging | Accepted. Admission inside every candidate query; no exact counts; "more" only from an admitted row | [retrieval](retrieval.md#related) |
| B3 | Room access is not enough for a wake or an outside send; three of four reads had no sink | Accepted. No automatic pack by default; every run-facing read takes the sink; packs added per wake family through its own read | [retrieval](retrieval.md#where-a-pack-enters-a-run) |
| B4 | An event's occurrence, timing or payload can disclose a private relationship | Accepted. Owner journals first; a shared log only per family with an occurrence policy; realtime stays subject-id only | [events](actions-and-events.md#events-not-in-this-plan) |
| B5 | The action wrapper looked things up before checking the caller, and could not express input-dependent scopes | Accepted. Gate first; scopes are a function of input; the example used a section name as a scope | [actions and events](actions-and-events.md#what-the-wrapper-enforces-every-time) |
| S1 | Identity links already have an owner; asserted links have none | Accepted. Identity is read live from the assignment tables; asserted links deferred | [kernel](kernel.md#entity_links-the-one-new-table) |
| S2 | A cache keyed by reference conflates versions and purposes | Accepted. Keys include version and operation, inside the existing scoped client | The cache itself is cut in the second round ([phases](phases.md#what-is-cut-and-what-would-bring-it-back)) |
| S3 | Schema and picker discovery leak private fields and overstate eligibility | Accepted. `describe` is scoped to one admitted thing; eligibility comes from the real operation | `describe` is cut in the second round ([phases](phases.md#what-is-cut-and-what-would-bring-it-back)) |
| S4 | A name alias does not preserve a tool's wire contract | Accepted. Share the command and parser first; generate only where semantics match; public contracts stay per surface | [verbs](actions-and-events.md#one-input-schema-per-verb) |
| S5 | The Tables outbox and the history stores had no ordering, restore or erasure contract | Accepted. Cross-database edges deferred; stored edges are deleted with their source | [kernel](kernel.md#entity_links-the-one-new-table); reference fields are cut |
| S6 | One Related request could fan out into ten reads before admission | Accepted. One admitted query per requested group; callers ask for what they show; one slice first | [retrieval](retrieval.md#related), [phases](phases.md#1--linked-tickets-on-a-document-s-a-doorway) |
| S7 | The ship gate gave graph arms a better corpus | Accepted. Two comparisons, identical corpus across arms, per-capability gates, baseline first | [overview](overview.md#how-each-step-is-checked) |
| S8 | An alert often opens an action, not a thing | Accepted. `getAlertLink` stays; references are additive | Open-by-reference is cut in the second round ([phases](phases.md#what-is-cut-and-what-would-bring-it-back)) |
| S9 | Three tools, a map and a pack are about 18% of an 8,192-token window | Accepted. Nothing always loaded or automatic on that lane until measured there | [retrieval](retrieval.md#budgets) |

Stale claims the review listed are corrected in place: 319 audit action names
with the imported six; `task.assigned` is a new audit action; the `table_*`
tools share a command but not their declarations; the ticket-create example's
scope and handler; "nine requests" is up to nine result families; a pack makes
no generative call but may embed a query; some domains already answer their
own history; `agent.iteration` needs a subscriber audit before removal; the
`customer` and `deal` kinds in an example contradicted the kernel; the event
reference index lacked the columns it ordered by.

Things the review said were forgotten are now acceptance conditions in the
phases: native route composition and Back; website chat, the Site agent and
family teams; WebMCP page tools, workflows and folder sync as event producers;
readers-first for every consumer; localized errors and empty states, public
docs in all website languages and a release note per PR; retention, erasure
and access loss as three separate things.

## Second round: what stays broken

Three more reviewers — [Codex Astra](reviews/astra-what-stays-broken.md),
[Grok](reviews/grok-what-stays-broken.md) and
[Gemini Carbon](reviews/carbon-what-stays-broken.md) — were given one question
and the same brief: if the reworked plan is implemented faithfully and every
gate passes, what is still broken in a different form? They worked separately
and agree on nearly all of it. A finding two or more reached independently is
taken as standing.

| Converged finding | Who | What changed |
| --- | --- | --- |
| The scoreboard overclaimed: one reference scheme, one declaration per verb, ten files per kind | all three | Replaced by an end-state table that says reduced, unchanged or not addressed, and a list of promises the plan does not keep ([overview](overview.md#what-each-problem-looks-like-afterwards)) |
| `EntityRef` would be a fourteenth scheme beside thirteen that stay | all three | Scoped to interchange between search hits, presentations, the link formatter, pills and migrated tool arguments; receipts, scopes, owner arms and alert destinations stay, and the plan says so |
| An opt-in registry is skipped by not registering; its rules test only sees its own entries | Astra, Grok | No registry package. A closed union and an exhaustive record in `packages/schemas`, where the compiler is the totality check |
| Three ticket-centred, local slices cannot shape a contract for mail, CRM, tables or files | all three | The card contract is extracted in the search sweep, across local, remote and person-attributed kinds; a fourth, non-ticket caller gates any growth of the Related function |
| Generic reads beside per-kind reads will drift, as the two searches did | all three | A generic read ships only in the change that deletes the named reads it replaces |
| `defineEvent` is a fourth event vocabulary; a shared log has no contract | all three | Cut. One mismatch fixed; history read from owner journals |
| A property-type adapter is a seventh field vocabulary and loses distinctions | all three | Cut. Ticket field values join ticket search directly |
| Content-free realtime turns "patch" into re-resolving every held card, and cannot say which lists change | all three | The subscriber and card cache are cut; two targeted, measured fixes instead |
| Side-by-side migrations do not finish here; single sweeps do | all three, from the repository's history | Every step is a doorway or a sweep with the old path deleted and a failing check |
| "Each kind's owner decides" has no owner behind it | Grok, Carbon | Stated plainly: one principal author, no `CODEOWNERS`; a decision with no default is a cut |
| Headline promises lost their mechanism in the first round's cuts | all three | Listed as not kept: everything about a customer, who needed to know, a person's open work, where a file is used, agent work as a view |
| Phase 3 scored "what changed" before Phase 5 supplied the version list | Astra | The version list is in the agent-reads step |
| "47 files to ten" compares a feature with a registration | Astra, Carbon | No file-count target |
| Evaluation gates that CI does not run are paragraphs | Grok | Checks are a failing test or type, a hidden-row fixture, or a recorded run on request, and each step says which |
| `EntityPill` fetching its own card breaks the admin layer rule | Grok, Carbon | The pill takes a card; data comes from a facade hook in a shared component |
| Memory anchors have nowhere to live and no coverage on prose | all three | Cut until the memory service returns them |
| The Related panel still showed counts the read path had dropped | Carbon | No counts anywhere |
| `assignable` has two local kinds, not three | Carbon, Astra | Interfaces cut; no person page |

Not adopted as written: Carbon's and Grok's advice to share commands without
generating anything. The verb sweep keeps one generated artefact — a surface's
argument schema, from the shared input plus a tested alias table — because a
parity fixture needs something to compare, and that is what stops the
adapters drifting again.

## The disagreement, resolved

After the first round the plan kept the layered programme and only reordered
it. After the second, it does not: three independent reviews and this
repository's own history say a layer built beside what it replaces does not
finish. The plan is now seven steps, two of them large replacements, and a
cut list that names the evidence that would reopen each item.

## Not resolved

- Timing equivalence for missing, sibling-team and revoked ids is unproven
  until measured.
- Whether DeepCRM can admit inside its own queries is unknown; if not, its
  results are partial by contract.
- Whether any generic agent read beats the named ones on a small model is the
  measurement in step 4, not a known result.
- The verifiers did not re-read every sentence of every report; each report's
  Verification section says what was not covered.
