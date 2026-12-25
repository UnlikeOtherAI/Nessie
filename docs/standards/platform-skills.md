# Platform skills

The platform library holds reusable product instructions. Its human home is
**Admin → Advanced → Skills**, using the shared Documents folder browser,
Markdown editor, reader and version history at `/admin/advanced/skills`.
The [completed plan](../done/2026-10-12-platform-skills.md) records implementation
and verification. The [browser guide](../testing/platform-skills-ui.md)
describes the production-route journeys and their controlled HTTP fixtures.

## Authority and storage

Only platform superusers may manage or browse drafts and history. Organisation
owner/admin status grants no access. Every `/api/v1/agents/platform-skills` management
route checks the live platform entitlement, and mutations check it again in
their transaction. Mutations write an audit record with the existing actor
reference; this library stores no duplicate identity or profile.

PlatformSkill and its document, version, release and audit records are an
explicit platform scope. Tenant KnowledgeSpace still requires its real
organisation/project boundaries. Platform guides do not enter tenant document
search or acquire a fake tenant. Shared document primitives and UI components
serve both surfaces without sharing their access rules.

A category groups skill bundles. Each bundle has a root `SKILL.md`, ordinary
folders and Markdown references. Metadata describes when to use the skill.
Categories have stable IDs and slugs, editable names, ordering and optimistic
revisions. Existing category-name links still resolve by their exact label;
new links use IDs. Rename changes current navigation and leaves release names
unchanged. Archive requires an empty category or an explicit destination for
every skill. The library composes search, category and publication filters,
with URL cursors and a bounded shared catalogue table.
Folders contain no document body. Optimistic revision checks reject stale
edits, and a bundle lock prevents publication from interleaving with changes.
Paths contain at most eight segments, including a document's filename.
Archiving a folder withdraws all descendants, including when the same save
moves or renames that folder.

## Publication and reads

Saving creates a draft revision. **Check content** queues an attributed durable
review of every raw document and all discovery/source metadata. Publication
requires the completed successful check for that exact digest in the same
locked transaction, or a superuser's approval of it (below). Metadata, path, reference and restored-version edits need
another check. A pending or failed check never replaces published content.
Existing legacy releases remain explicitly unchecked pending migration audit;
their old IDs are not stamped clean. New seeds and imports create unpublished
bundles. A checked release revalidates matching evidence on every read and at
provider-call/resume boundaries. Human provenance is a separate source/license
footer and never enters loaded Markdown or the worker's discovery receipts.
Publishing snapshots the bundle's metadata
and exact document versions. A running agent can continue reading that release
after a newer one is published. Unpublishing revokes earlier releases too;
republishing does not revive their IDs. Archived documents cannot be read from
an old release. History restores create a new version rather than changing one.

### Publishing on a superuser's approval

The check can end **uncertain** or **unavailable** without finding anything
wrong. A superuser who has read the text can then turn on **Approve this
version for Nessie** in Skill details and publish.

- Approval is stored as the exact digest, so any edit removes it.
- A finished check of that digest must exist first. Approval settles its
  doubt or an outage; it does not replace trying.
- Approval never overrides a hazard. `requireApprovedCatalogContentReview`
  refuses a digest that any check found `blocked` or `oversized`, and runs the
  structural detectors again itself.
- The release keeps the review it was published on and shows as approved for
  Nessie, not as checked. Reads recheck the same rule. The skill's audit log
  records `skill.published_on_approval`.
- When a check cannot finish, the worker logs the cause under
  `[catalog-content-review]`. A failing Ledger model route looks the same to a
  person as a bad skill, so read that line before editing the text.

### A skill fits one content check

The check judges the whole bundle in one request, together with its question,
and that request may be at most 24,000 bytes (`DECISION_QUESTION_MAX_BYTES`).
A larger bundle comes back **oversized**. That result is final: the skill
cannot be published, and an agent that depends on it cannot be hired. The
editor accepts far more (200 documents of 200,000 characters each), so it
does not warn you.

- Keep a skill to about 20,000 bytes of Markdown across all its documents.
  The request also carries the question and the skill's name, description and
  category, about 2,500 bytes, and JSON escaping adds to every line break and
  quotation mark.
- Guidance that needs more is several skills: one short index that an agent
  reads first, and skills that hold its pages. The index names each page by
  its path and the skill that holds it, because a link cannot leave its
  bundle. The Sales Director is built this way: `sales-director` is the index
  and ten `sales-director-…` skills hold its 38 pages.
- Archived pages are left out of the check and of a release.
- Run **Check content** on a new or enlarged skill before its source ships.
  `api/test/platform-skill-seed-content-check.test.ts` runs the size and
  structural parts of the check on every seeded skill.

The safe built-ins `skills_list` and `skill_read` expose only published content.
They remain subject to the run's tool policy. The catalogue returns bounded
metadata, never document bodies. The model decides relevance from descriptions;
there is no natural-language keyword classifier.

`skill_read` defaults to `SKILL.md`. Continue a long document with its returned
release ID, document version ID and next offset. A linked reference uses the
same release ID but receives its own version ID. Tool paths are bundle-relative;
Markdown links resolve relative to their containing document. Traversal and
cross-bundle paths cannot escape this scope. External citations are ordinary
links, never an instruction to fetch them through the skill reader.
Local Markdown hrefs decode once before validation, so spaces and Unicode
filenames link normally. Decoded traversal, absolute paths and reserved path
characters remain invalid. Tool paths themselves stay literal and unencoded.

The read result starts with a complete JSON receipt header, then a blank line
and the raw Markdown chunk. This avoids escaped text consuming the output
allowance and hiding continuation fields. The optional reference inventory
lists at most eight targets and reports its listed/available counts; the
Markdown retains its links. Catalogue output has a 28,000-character JSON
budget and resumes at the last returned entry, so a shorter page loses no skills.
The shared catalogue formatter exposes only skill ID, slug, release name,
description, category and exact release ID. A smaller prompt-index budget also
keeps complete entries; if none fits, it marks truncation and retains the input
cursor so the ordinary catalogue reader can continue with its larger budget.

An explicit catalogue query is a literal substring of the exact readable
release's name and description. An empty result for a natural language query
does not establish that no guide is relevant. Candidate pages
are bounded before release, review and query filtering, so even an empty page
may have a continuation. Discovery metadata states the query mode, returned
and scanned counts, whether that page chain is exhausted and whether a budget
shortened the output. An empty literal search includes a recovery descriptor
that removes the query and restarts inside the same category. The model may
continue the filtered pages or browse metadata and judge relevance itself.
Neither action changes admitted IDs, frozen releases or live policy. An absent
frozen release binding never falls back to the current published release.
Metadata exposure carries its own skill/release/hash receipt. That receipt
rechecks publication, withdrawal, review evidence and the same six metadata
fields at provider-call and resume boundaries; the worker also checks the live
agent policy and admitted release. It records discovery, not a body read or
proof that the guide was applied. Body reads retain their separate exact
document-version receipts.

Publication checks local instruction links. Each read checks the published
bundle, release, document and version again. An exact version/release/hash
receipt enters the existing consumed-source system, which rechecks withdrawal
at provider-call and resume boundaries. Instructions confer no tool, browser,
identity, tenant-data or action permission and cannot override higher-priority
instructions or the person's request.

Every readable agent has a Skills tab beside Instructions and Access. It uses
the same published catalogue and reader, while drafts, edit history and review
details remain superuser-only. Each skill row has one switch, “Fin can use
this”, and once it is on a second, “Read it at the start of every task”; both
save when pressed, one optimistic revision at a time through the patch queue.
All published skills is the initial mode, and any skill in it can be switched
off (an `excluded` choice); Selected skills only remains an explicit allowlist,
where a skill is off by not being selected. There is no mode control: the two
switches map onto the stored policy, and switches that say what a skill
inherits save no choice at all, so turning the effective Unslop default back on
restores the default. Defaults are switches already on, marked “Added by
Nessie”. Built-in agents show effective choices read-only. A refused press
draws the switches back to the saved policy and says why; live team/read/edit
authority is checked again inside each mutation transaction.

The agent Skills routes take the reader's entitlements from the request's
original admitted authority (`resolveOriginalActorEntitlements`), as every
other per-agent read does. They never rebuild a UOA read from the session's
identity fields: that read has no assurance resolver, cannot complete in a UOA
organisation and used to answer `404 Agent not found` for an agent its own page
had just loaded. An authoritative refusal or another team's agent is `404`; a
check that cannot complete is `503 UOA_AUTHORIZATION_UNAVAILABLE`. When its
reads fail, the Skills tab keeps the agent page, says what failed and offers one
Retry for the policy, the catalogue and the categories; the other tabs are
unaffected.

One policy resolver governs listing, guessed IDs, references, continuation and
retained receipts. Run admission freezes available IDs, exact releases and the
always-loaded set before recovery can restore a checkpoint; later grants wait for a new run
and restrictions take effect immediately. An always-loaded skill loads its
`SKILL.md` completely, and nothing else, with an ordinary version/hash receipt
for that root only. Its linked pages are read on demand with `skill_read`, so
text a skill needs on every task belongs in its root; a one-file skill behaves
as it always did. There is no per-skill load mode.
Unavailable always-loaded choices block starting the task rather than silently
dropping content. Size never does: a root that does not fit beside the work is
named for an on-demand read instead (see below). Skills never override the
separate tool policy.
Formerly published inherited defaults remain visible when withdrawn; an explicit
exclusion lets the agent proceed. A draft default that has never had a release
does not become a required instruction.
Clones preserve configured choices. Portable Agent Store policies carry slugs;
unresolved slugs stay visible as unavailable and never widen selected-only.
All choices retain known skill bindings through withdrawal and republication;
current published-release eligibility is decided separately at every use.
A negative unresolved slug also denies a later matching default; it never
becomes an inherited grant. Saving its resolved policy binds the exclusion once.
Delegation intersects the recipient's policy with its parent's admitted skills.
The parent's restrictions suppress inherited defaults on delegated runs. An
explicit Always loaded choice outside that intersection blocks admission rather
than silently disappearing.
Always-loaded documents enter as supplemental catalogue content below platform
and agent instructions. They carry version/hash receipts; provenance metadata
stays outside model instructions. Each root carries its `skillId`, `releaseId`
and `path`; when the run holds both `skills_list` and `skill_read`, it also
carries `pages` (every linked page path, at most 50) and the system prompt
gains one sentence telling the model to read a page with `skill_read`, using
that `skillId` and the page's path, when the task needs it. A run without both
readers (website chat, an untrusted wake whose event admits no `knowledge`
tools) receives the roots without `pages` or that sentence. The roots together
take a quarter of the model's estimated input window, sized from the real
window with no fixed ceiling; linked pages do not count, however large they
are. A root that does not fit beside the ones already loaded is never a
failure: `loadAgentAlwaysSkills` returns it in `deferred`, and a run that holds
the readers lists it with its `skillId`, `releaseId` and `readFirst: true` and
is told to read each such `SKILL.md` with `skill_read` before it works on the
task. A run without the readers keeps the roots that fit; the worker logs how
many were left out. `skill_context_limit` is never produced; the notice key
stays only so that older messages still render.
External MCP agent bridges bypass this inference setup, so their Skills tab
explains that loading is unsupported and offers no misleading edit control.

## Run discovery context

When both skill readers survive tool policy and the worker's capability scope,
the task prompt receives a thin page of the admitted published catalogue.
Each entry contains only its ID, slug, name, description, category and pinned
release ID. The same policy-aware catalogue reader supplies this page and
`skills_list`; missing admission never opens an unscoped catalogue. Reviewed
email-reply confinement receives neither the index nor a discovery doorway.
The index's JSON is bounded to the smaller of 8,000 characters and one sixteenth
of the estimated input character window. Whole entries are retained, with
pagination metadata for the rest. If even the empty envelope cannot fit, the
prompt retains only the ordinary reader doorway. This presentation size is
separate from the always-loaded roots' share of the window.

The model judges relevance from descriptions, reads a relevant `SKILL.md`
before applying it, and follows references only as needed. It may proceed
without unrelated reads when no guide applies. Empty literal searches and
empty pages with continuation are not evidence that no guide is available.
The prompt explains clearing a narrow query, following cursors and retrying
ordinary `skills_list` when the thin index has no room for an entry.

Only metadata actually exposed by the index or a catalogue tool result enters
the consumed-source system as a `platform_skill_release` receipt. Its hash
binds the exact six-field projection and release. The provider/resume source
gate checks current publication, release review, policy and admitted pins.
This receipt proves metadata exposure only. Document reads and always-loaded
roots retain their separate `platform_skill_version` receipts; a linked page
gets one only when it is actually read; useful
application requires observed work and grounded output, not a listing or read
alone. Repository source edits do not update an existing published release.

## Shipped source material

The original [starter corpus](../platform-skills/README.md) covers Browser,
Nessie navigation, Clients, Clients setup and authoring. A deterministic
generator compiles Markdown into API data; production does not read a checkout's
`docs/` directory. `pnpm lint:platform-skills` rejects source/generated drift.

The existing database reconciliation step provisions absent starter slugs.
Repeated reconciliation never overwrites edits or republishes an unpublished
skill. Later source changes therefore do not silently change an existing
installation's library; platform superusers maintain its published guidance.
When the source of a shipped skill is split or rewritten, an installation that
seeded the earlier version keeps it. A platform superuser brings it up to date
in Admin → Skills; nothing does it automatically and nothing is deleted:

1. The new skills arrive as drafts on the next update, because their slugs are
   missing.
2. In the skill that kept its slug, replace `SKILL.md` with the new text and
   archive the pages that moved. Archiving keeps each page's history.
3. Run Check content on each skill and publish it.

An earlier check result stays on record. The Sales Director's first version,
one skill of 39 documents, is such a case: its `sales-director` draft stays
oversized until step 2 is done.

Import previews an exact commit from `UnlikeOtherAI/nessie-skills`, then creates
only missing slugs as unpublished bundles. It never executes repository code,
updates from branch heads, overwrites a retained slug or publishes automatically.
See the corpus README for source evidence and licensing. Public availability
alone is not permission to copy another skill.
Imports retain full licence and modification notices as human-readable
provenance with their distribution commit. They never become agent instructions.
The checked digest binds that retained metadata along with the complete bundle.
Category aliases preserve old name-based links through renames and moves.
Retired names remain reserved, so an old link cannot silently select a different category.
Superusers may approve the current complete draft from its Details dialog,
whose fields save as they change — name and description when left, the
category when chosen, the approval when its switch is pressed — over the
revision last read, with Close and no Save; a new skill keeps **Write
instructions**. Category names save the same way in Manage categories.
Approval stores the exact content digest privately and is shown only while that
digest still matches. Changes to instructions, paths or covered metadata remove
the approval from the new draft; prior published releases retain their own
classification and matching review evidence.
The `unslop` import has an inherited Always loaded default that becomes effective
only when a checked release is published. An existing slug keeps its current
content and settings during subsequent imports.

## Verification

Run `test:platform-skills` through Turbo for runtime, knowledge, API and worker with a
dedicated migrated `DATABASE_URL`, concurrency two, and the test environment
described in [testing](testing.md). The gate covers role denial, revision
continuation, publication, reference boundaries, withdrawal, seed preservation,
the size and structural scan of every seeded skill,
tool summaries, catalogue discovery, dispatch and the compact prompt. UI journeys run locally and headlessly,
never in CI. An API implementation alone does not complete the capability.
The content-check subscription requires a configured Ledger credential and UOA
identity signer. A bearer-only deployment cannot produce checked catalogue
content; every model call requires the requesting operator's linked identity.
