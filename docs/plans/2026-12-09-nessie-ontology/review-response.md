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
plan to one doorway. Every blocking and serious finding is accepted. The
recommendation to cut everything else is not; see [the one
disagreement](#the-one-disagreement).

| Finding | In short | Disposition | Where it is fixed |
| --- | --- | --- | --- |
| B1 | A readable id does not say which fields, version or destination the viewer may receive | Accepted. The owner returns the admitted projection in one call; no viewer-independent card; exceptional entry points stay isolated | [kernel](kernel.md#object-type), [retrieval](retrieval.md#resolve) |
| B2 | Limiting before admitting lets hidden rows change counts, order and paging | Accepted. Admission inside every candidate query; no exact counts; "more" only from an admitted row | [retrieval](retrieval.md#related) |
| B3 | Room access is not enough for a wake or an outside send; three of four reads had no sink | Accepted. No automatic pack by default; every run-facing read takes the sink; packs added per wake family through its own read | [retrieval](retrieval.md#where-a-pack-enters-a-run) |
| B4 | An event's occurrence, timing or payload can disclose a private relationship | Accepted. Owner journals first; a shared log only per family with an occurrence policy; realtime stays subject-id only | [actions and events](actions-and-events.md#activity) |
| B5 | The action wrapper looked things up before checking the caller, and could not express input-dependent scopes | Accepted. Gate first; scopes are a function of input; the example used a section name as a scope | [actions and events](actions-and-events.md#what-the-wrapper-enforces-every-time) |
| S1 | Identity links already have an owner; asserted links have none | Accepted. Identity is read live from the assignment tables; asserted links deferred | [kernel](kernel.md#entity_links-the-one-new-table) |
| S2 | A cache keyed by reference conflates versions and purposes | Accepted. Keys include version and operation, inside the existing scoped client | [surfaces](surfaces.md#proposed) |
| S3 | Schema and picker discovery leak private fields and overstate eligibility | Accepted. `describe` is scoped to one admitted thing; eligibility comes from the real operation | [kernel](kernel.md#what-describekind-returns) |
| S4 | A name alias does not preserve a tool's wire contract | Accepted. Share the command and parser first; generate only where semantics match; public contracts stay per surface | [actions and events](actions-and-events.md#what-stays-per-surface) |
| S5 | The Tables outbox and the history stores had no ordering, restore or erasure contract | Accepted. Cross-database edges deferred; stored edges are deleted with their source | [surfaces](surfaces.md#references-in-fields), [kernel](kernel.md#entity_links-the-one-new-table) |
| S6 | One Related request could fan out into ten reads before admission | Accepted. One admitted query per requested group; callers ask for what they show; one slice first | [retrieval](retrieval.md#related), [phases](phases.md#phase-0--baseline-and-the-first-slice-m) |
| S7 | The ship gate gave graph arms a better corpus | Accepted. Two comparisons, identical corpus across arms, per-capability gates, baseline first | [phases](phases.md#measurements) |
| S8 | An alert often opens an action, not a thing | Accepted. `getAlertLink` stays; references are additive | [surfaces](surfaces.md#open-by-reference) |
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

## The one disagreement

The review recommends cutting the registry, the reference, the read path, the
action and event declarations and the shared surfaces, and shipping only
"Linked tickets" on the document page.

The first step is right and is now Phase 0. The rest is not cut, for two
reasons:

1. **The evidence for the larger problem was verified, not refuted.** At
   least 13 unrelated reference schemes, one verb declared four ways, agents
   searching worse than people, and a new kind missing from search, links and
   alerts all held up under independent recount.
2. **The review's objections are to the contracts and the order, and both
   changed.** The kernel is no longer declared for twelve kinds up front. It
   is extracted from three shipped slices, under the repository's own rule to
   refactor before the first reuse, and a primitive with fewer than three
   users is removed.

This is the owner's call. The default in the plan is: Phase 0 as the review
asks, then continue slice by slice with a gate each, stopping wherever the
measurements stop supporting it.

## Not resolved

- Timing equivalence for missing, sibling-team and revoked ids is unproven
  until measured.
- Whether DeepCRM can admit inside its own queries is unknown; if not, its
  groups are partial by contract.
- Retention and erasure rules for any shared history are the data owners'
  decisions.
- The verifiers did not re-read every sentence of every report; each report's
  Verification section says what was not covered.
