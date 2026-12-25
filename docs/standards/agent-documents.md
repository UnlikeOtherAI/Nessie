# Agent documents — required core, one shared home

Authoritative standard, routed from [`AGENTS.md`](../../AGENTS.md). Read this
before changing agent creation, cloning, run admission, knowledge access, the
Documents Finder, or any editor/tool that can mutate an agent-owned space.

An agent's instructions are edited on its page's About tab; its documents live
under Advanced → Documents on that page and in the Knowledge Finder.
What it learned is under Advanced → Memories on the agent profile in Admin →
Agents, backed by the memory service; see [agent memories](agent-memories.md).

A person who owns an agent can publish regular pages in its Documents when
the selected team, notebook write entitlement and version disclosure all
permit it. Explicit publication denies and required approvals apply. The
separate authority for active instruction files still governs core documents.

## The durable shape

Every ordinary root agent owns one private `<Agent> — Documents` Knowledge
space. `packages/knowledge/src/provisioning.ts` is the only home provisioner.
Its displayed name always comes from the current owning agent, including in
the Finder directory, breadcrumbs, document information and recent documents.
The stored creation-time caption is not a second naming authority: renaming an
agent preserves its home, document IDs, version history and access rules.
Knowledge rows require a project-shaped storage envelope, but that envelope is
not the home's audience: the resolver keeps an existing home's project, then
prefers the agent's creation project, then an invisible channel root. The
oldest live project is only a pre-root legacy/test fallback. It never uses the
caller's ambient project. Because that envelope can be a channel root, the
home is in its agent's team, not its project's. The provisioner writes the
live agent's `teamId` explicitly so its core and imported pages inherit the
team even when the storage root has no team
(`knowledgeSpaceInTeamWhere`): with another team selected it is absent, to its
explicit members and to the agent's own steward alike. A spawned child uses its
parent's home; it never receives a second copy. The Personal Assistant and
other system-managed agents are code-owned and do not get an organisation-wide
personal notebook.

An ordinary agent's active core is exactly two top-level Markdown file pages:

| Durable role | Canonical filename | Meaning |
| --- | --- | --- |
| `identity` | `AGENTS.md` | identity, purpose and durable operating instructions |
| `working_rules` | `personality.md` | voice, temperament and working style |

The typed `AgentCoreDocument` mapping is the authority; a name alone never
turns a page into an instruction. The canonical names are nevertheless an
invariant so the files are legible to people and tools. Core files inherit the
home's project, visibility and sensitivity, remain at its top level, and cannot
be archived, moved, renamed, rescoped, or replaced with a non-Markdown file.
The About editor publishes a new immutable version when a person saves
changed instructions. A field resent unchanged writes nothing. Edits through
Documents or a paired source editor use the shared active draft writer. That
draft holds the latest saved Markdown and stays separate from the instructions
the agent uses. The same `assertAgentFieldAuthority` decision behind About
governs every core writer. Each file keeps its canonical name and stores its
attachments through `FileService`.

Run admission pins the exact published version in `RunCoreDocumentSnapshot`.
The run keeps reading those bytes even after About publishes newer ones. If
an existing reference pins an unpublished revision, the writer retains that
physical row and attachment and advances the draft revision at the same
version number.

Creation, clone, the human Documents route, the Knowledge root repair pass and
run admission all enter the same idempotent `ensureCanonicalAgentCore` seam.
It creates the complete pair in one database transaction; there is no blank or
one-file cutover. Staged bytes are removed when the transaction loses a race or
fails. The former marker-zero legacy state is resumable through the same seam.
Authorship is truthful: human creation/editing records `user`; run-time repair
records the acting `agent`. Existing mapped pages, versions and run snapshots
keep their IDs when their historical filenames are migrated.

A complete migration marker does not prove that its attachment still exists.
When a mapped published source is missing and its immutable SHA-256 proves it
contained zero bytes, the same provisioner publishes those exact empty bytes as
a new version through the canonical compare-and-swap writer. It retains the
page, broken historical version, disclosure lineage and pinned run snapshots.
Missing nonempty text is never reconstructed from rendered HTML. Referenced
version sources are excluded from attachment drawers and their download/delete
routes; human attachment deletion and staged-core cleanup use the shared
attachment ownership lock and refuse sources still named by a version.
Upload, ticket-file and spreadsheet snapshot rollback use that same guard:
a lost publication acknowledgement must not free a committed source. Explicit
whole-page purge and compensating transfer/archive removal retain their owned
page/version cleanup semantics.
An instruction-read failure fences only the Instructions editor, with an
explicit Retry. Navigation, Activity and other tabs remain reachable, and
settings saves cannot send instruction fields until the canonical pair is read.
A retained historical archive is a distinct `restore_required` state. The
About tab offers **Restore required file** only after the ordinary home
and exact published-version read checks and canonical human field authority.
`POST /api/v1/agents/:id/core-documents/restore` accepts the role, page ID and
expected published version. It rechecks the original human authority under
canonical source-policy/page locks, restores only that archived mapped page,
and retains its IDs, versions, disclosure lineage and snapshots. Same-version
repeats are idempotent; stale references conflict. Reads never unarchive a page,
and soft-deleted pages are not restorable through this action. A subsequent
normal read can repair a provably empty missing source as described above.

## Reviewing instruction drafts

A newer unpublished version of a mapped file fences that field on About.
After the published pair passes its normal read gates, the documents response
reports `core.state: 'draft_pending'`, the independent `long` advisory, `canEdit`
and one entry per affected role in `files`. Each entry names the page and
published version. History and download require access to every retained
version. About applies the same check before showing the draft ID, revision,
number, author type and time. A private version retained after a previous decision
can therefore cause `draft: null` even when the latest upload is readable.
Archive repair takes priority.
PUT returns 409 `AGENT_CORE_DRAFT_PENDING` for a conflicting edit and
`AGENT_CORE_STALE` when the published version moved.

`POST /api/v1/agents/:agentId/core-documents/reconcile` takes `role`, `pageId`,
`expectedPublishedVersionId`, `expectedLatestVersionId`, `expectedDraftRevision`
and `action`.
A human editor with access to the full history chooses `publish_draft` to publish
the reviewed Markdown version, or `keep_published` to publish a new copy of
the current bytes. The writer checks the pair under the agent, source-policy
and page locks, seals the version and preserves both histories and disclosure
lineage. Repeating the same recorded choice while its result is current is
idempotent. Stale references conflict. Reading, autosaving and starting a run
never publish a pending draft. About opens the exact file version read-only
with `versionId` and `draftRevision`, shows the draft number, author type and
date, and asks for confirmation. A change to either version or its draft
revision cancels that confirmation. A refused
save refreshes the documents and leaves the unsaved text available to copy.
Resolving one file preserves the other field’s local text and conflict warning.

A signed-in person can reconcile in About. A paired MCP connection can do
the same for its granting human when they opted into `approvals_write` and
`agents_write`. Worker and machine actors cannot choose the version.
`nessie_agent_get` reports `coreState: draft_pending`, `pendingDrafts` with
readable details and `aboutPath`. The [Approvals section](mcp-human-approvals.md)
lists drafts that person can review. Ordinary document publication approval
covers a single version. Keeping the published text uses reconciliation.
About uses the agent field authority for publication, including for a member
who owns a private agent. After validating the mapping and full history under
lock, the transaction checks the page’s project and agent publication policy.
An explicit deny or approval requirement blocks publication. An absent allow
does not override the editor’s field authority.
It preserves the draft's lineage and fills any missing inherited restrictions.
Keeping the current version copies only its published lineage and omits the
unpublished ID from audit metadata. A SHA-256 digest of that ID and the
draft revision bind a repeat to the reviewed draft. A missing zero-byte source with a pending
draft stays unrepaired until the person decides, whether the attachment row
or just its storage object is missing. About can display the proven
empty bytes and keep them as a new version. Run admission still checks the
attachment and retains the worker's existing missing-Markdown recovery error.
Worker tools cannot make this choice or rewrite the instructions.

## Worker admission and recovery

Worker instruction admission runs inside the execution failure boundary, before
dispatch, and preserves the run's existing source provenance. An unrecoverable
nonempty source fails the run and task visibly without calling a model. Older
releases could instead leave a never-started pending run beside a dead execution
job. The existing worker progress sweep admits one normal execution job for
that exact missing-Markdown error, only when the run has no start, executor,
admitted core, Stop request or live starter. It locks and rechecks the run,
preserves the original dead job and typed request, and uses a deterministic
recovery key. Archived/deleted mapped pages and deleted homes, including a
child’s parent source, leave the recovery key unused until human repair. Readmission
validates the retained authority without capturing missing historical proof and
uses the conversation project for execution routing. It preserves the original
cap and immutable billing origin, skips an invalid source without consuming its
key or aborting other candidates, and propagates database faults. Normal admission
revalidates the original author's current authority; the sweep grants none. It does not retry work with possible effects.

An authorized person may edit and publish a core Markdown revision through the
shared Knowledge surface or the agent page's About tab. On that tab the
instructions (`AGENTS.md`) and manner (`personality.md`) save as they change —
when typing rests or the field is left — through the agent's existing PUT.
Each changed save through About publishes a new immutable version of that field.
When Knowledge has an unpublished draft of the file, About asks the person to
choose which revision to use before they can continue editing that field.
What the Design Assistant writes into them is a proposal on the fields until
the person applies it. An agent tool may read those
files but cannot revise, restore or publish them, even in its own home.
Post-run learning files inferred preferences in memory. An authorized person
edits the standing instructions through the agent page or Knowledge.
Their length is advice, never a limit. When the pair is
estimated above `NESSIE_AGENT_CORE_TOKEN_BUDGET` (default 2,000 tokens) the
documents read reports `core.state: 'long'`, and the About and Documents tabs
say the instructions are long and that shorter ones leave more room for the
work. New, resumed and voice runs admit the complete files whatever their
length; the model's real context window is the only limit they meet.
Mandatory instructions are never silently truncated.

System-managed agents keep their blueprint instructions in code. Their
About tab shows `AGENTS.md` and `personality.md` read-only, from the
record the agent ships with, and has no documents section; it must not
materialise an editable home or turn a blueprint into tenant-owned state.

## How an agent keeps its documents in order

The [`organise-documents`](../platform-skills/organise-documents/SKILL.md)
platform skill is the method: which space a document belongs in, a `Map`
document at the top of the home that the agent reads first, an `Index` in any
large folder, and what the tools refuse. Because an agent cannot write its
core files, the line that sends it to its map is added to `AGENTS.md` by its
owner. Change the skill when a rule here changes what an agent may read, move
or name. [How it was tested](../testing/organise-documents-skill.md).

## What reaches a model

Run admission pins the exact published versions of both required files in
`RunCoreDocumentSnapshot`. Before opening either attachment, it validates the
complete pair, re-resolves live space and version-source entitlement, and adds
their audience and disclosure lineage to `ConsumedSourceSink`. A resumed run
reauthorizes the pinned versions and tombstones again. A later publication can
affect a new run only; it never changes an admitted run in place.

The runtime system prompt is assembled in this order:

1. Nessie's platform/security instructions;
2. the acting agent's `AGENTS.md` snapshot;
3. its `personality.md` snapshot;
4. current conversation and task context.

A delegated child also keeps its immutable server-authored assignment. It
inherits the exact parent-run core snapshot, not whichever versions happen to
be current when the child wakes. Blueprint agents use the same prompt shape
from their read-only code projection.

Core is eager; every other accessible document is on demand. `kb_list`,
`kb_search`, and `kb_page_read` are safe built-ins enabled by default for
ordinary agent runs unless an administrator deliberately disables/restricts
them. The prompt supplies the real home id whenever that read set is present.
`kb_list` with no arguments names each project space's project and marks this
conversation's; when a person is asking and that project has no Docs space yet,
it makes it, as opening Docs does (`knowledge-space-catalogue.ts`).
`kb_document_compose` without a field it requires is answered with the missing
name, the unknown one and the names it takes (`requireDeclaredArguments`). The
refusal does not count toward switching the tool off, so several documents
written in one batch with the text under a wrong name cost one more turn.
`kb_page_read` pins a `versionId`, returns bounded text plus `nextOffset`, and
requires both for continuation so one read cannot mix revisions.
`kb_page_versions` lists a page's saved versions, newest first, fifty a call with
a `nextCursor` (a version number) for older ones. Earlier stacked drafts remain in history. A superseded
revision retained for an exact reference stays out of the list, so an agent asked what changed
this month finds the two `versionId`s `kb_page_diff` compares. It lists through
`readableKnowledgePageVersions` in `@nessie/knowledge`, the function behind
`GET /api/v1/knowledge/pages/:pageId/versions`, after the route's own gates:
the page is admitted by its space or a person-to-person share, in the selected
team, and a reader who cannot read every retained version (a published-only
reader) is refused the list. The page's home and each version returned are
recorded in the consumed-source sink before the list reaches the model.
`kb_page_diff` shows what changed between two versions of one page as bounded
line-diff hunks; it passes the same gates for the page and for each version
(`knowledge-page-gate.ts`) and records both
([document-triggers.md](document-triggers.md) → "Reading the change"). Compare
a published version with the active draft, or compare two retained revisions
by their exact IDs. An unpinned in-place edit leaves no earlier body to compare.
A stored file
without extracted text returns an actionable instruction to use a file-specific
tool or publish a text-readable version. Write tools are optional and are
described individually only when the resolved run actually has them.
`kb_folder_create` creates or reuses one exact named live folder in an accessible
Documents space and optional parent. Its parent, sibling privacy and space gates
apply before returning an existing folder too. Concurrent calls serialize through
an exact-name admission lock before taking page rows, then the canonical knowledge
tree lock. A busy tree produces an explicit retry conflict rather than waiting
behind a tree-first transfer while holding a parent row. Conflicting files or
duplicate live folders are refused. The node is the normal published Documents
folder, with no content version. Because its title has no protected version, the
tool checks source publication against the destination audience before writing
it; private conversation lineage and unproven private sources cannot enter the
name. The prepared destination scope/member key, creator, project membership and share
presence are checked again under the canonical space lock. The project-source
exception requires its extra Documents readers to be proved project readers;
unknown creator/member audiences or shares use the conservative team-wide source
floor. Agent-source checks use canonical channel reach and stewardship for every
proved reader, including nonmembers of public projects. A folder without source
provenance cannot be model-written.
Its returned named link and pageId let `kb_document_compose` save a dossier inside
it. This is a machine-facing adapter to the existing Documents folder surface, with
no separate store or UI.

A spreadsheet-capable run also receives its existing home id; this does not imply
that prose-reading, editing, spreadsheet inspection or restore tools are
enabled. Guidance is derived from actual resolved tool ids, never the presence
of an unrelated write tool. When a task needs tracking across runs, the prompt
points to a small document or spreadsheet record and requires recording only
successful actions. It does not create a log or widen the saved tool policy.

An existing rich-text page has `kind=document`; `kb_draft_write` appends to its
same `pageId`. `kb_document_compose` creates a new Markdown file and is never a
substitute for that amendment. List, search and read results expose kind, status
and `publishedVersionId`; only assembled writers appear in the prompt.
The existing list/search/read/publication-request tools accept `publishedOnly`.
It selects the published text/caption and its exact source, excluding unpublished
duplicates and unrelated pending metadata. Trusted unattended public email review
runs and confined private automatic replies enforce that selection even for an
owner who could read the older private draft. Ordinary full-metadata reads record
every retained version's basis, including historical private metadata sources.
Published text-readable files retain their `kind=file` and exact published version.
A published attachment with no extracted text cannot be captioned or discovered in
this projection; the agent must use an entitled file-specific reader instead.
The projection never substitutes a private filename or invents extracted content.
For a project amendment, the agent reads the published version and explicitly
passes that `publishedVersionId` as `baseVersionId`. The canonical writer checks
the still-current published pointer under its page lock and accepts a body-only
draft. A published-only email run must supply that explicit base when amending an
existing page; captured ownership cannot implicitly adopt a private latest draft.
It inherits that selected version and the current run's consumed sources,
preserving other private pending versions and their lineage without reading or
silently adopting them. Omitted base retains the ordinary latest-version union.
No amendment publishes automatically. A private-derived request returns a named
doorway to the existing document Review panel, keeping private metadata out of
broader approval records; a source-entitled human reviews the current draft.
The existing Review surface passes its displayed draft versionId when publishing;
the canonical writer compares it with latest under the page lock and refuses a
superseded draft without advancing the published pointer. Publication approval
effects likewise pass their captured versionId. Non-review internal callers keep
their existing optional current-version publication contract. Human HTTP publication
always requires `expectedVersionId`; Finder publication pins the selected row's
version, and create-and-publish pins the version created from the submitted body.
An old browser omitting it is refused rather than publishing an unseen successor.

Every read—eager core, Designer `agent_read`, search, list or page read—applies
the intersection of live home entitlement and the exact version's retained
source basis. Authorization and provenance stamping happen before bytes are
opened. Empty basis means no additional restriction. Current source-room access
permits reading even when its original author is unknown; missing or revoked
source access fails closed, and unknown original authors still prohibit release.
When a newer draft is unreadable, the shared reader exposes only an authorized
published rich-text version. Its caption comes from that version's text; newer
metadata, labels, counts, history, annotations and mutation controls remain
withheld. Publishing retains source restrictions and never grants export.
An explicit human [published-body share](document-body-sharing.md) releases only
the reviewed derived text to its named project, retaining raw lineage/history.
Seeing an agent is not permission to edit it, and a
session's ambient project is never an entitlement filter.

The existing channel Agent card reads the same authorized published identity
file through `useAgentDocuments`; ordinary agents never use the retired inline
prompt column for this summary. Loading, failed reads, cross-agent placeholder
data and denied sources cannot masquerade as empty instructions or disclose an
older agent's text. Built-in cards retain their code-owned record projection.

## Human surfaces and navigation

The owning surfaces are Documents under the agent page's Advanced tab and the
shared Knowledge Finder. The Knowledge root contains one **Agents** doorway, never one row per
agent. Opening it produces the agent directory; opening an agent produces that
agent's existing Documents home, preserving route ancestry:

`Knowledge → Agents → <agent> → folder/file`

Back unwinds that chain one level at a time on a phone, while split layouts keep
the same columns inline. Cold deep links and prewarm use the same routes. The
Finder, Tree sidebar and Move/Copy destination picker consume the same root
payload; agent homes may be destinations but are never duplicated among normal
spaces. Existing uploads, folder trees, document previews and history reuse the
shared Knowledge components rather than an agent-only browser.

A folder remains a page of kind `folder`: a published node with no content
version or publication step, never indexed. Ticket reads and document creation
do not automatically create folders; see the [automatic folder audit](../testing/automatic-document-folders.md). No writer or reader may revive the
retired `metadata.folder` flag or infer folder-ness merely from having
children.

Specs and forward learning work:
[agent documents](../plans/2026-08-31-agent-documents.md) and
[agent documents and learning](../plans/2026-09-08-agent-documents-and-learning.md).

Core provisioning accepts explicit origin and trust for newly created versions.
An Agent Store install supplies `import` and `unverified_import` for both
canonical instruction files, with the installer as author and an empty
conversation disclosure basis. The ordinary migration and edit callers retain
their existing provenance defaults.

Core migration and edit transactions bind every staged attachment to its owning
page through `Attachment.knowledgePageId`. Store document imports bind the
staged file immediately after creating its page, before publication; a binding
failure follows the install's cleanup path. Both writers accept only an unbound
attachment or one already bound to that same page, inside the same organisation.
Downloads use the existing document authorization route; the generic attachment
route does not grant access to knowledge files. Ordinary upload routes continue
to own their existing binding step.

Compose and edit receipts return the canonical named-document destination from
`buildEntityPath`. After a fenced save, the document recorder announces
completion without document content; the live dialog hydrates the final saved
target and status through the authorized document-session detail endpoint.


Search snippets and passages are bound to the exact immutable version selected
by retrieval; a changed publication is discarded before any bytes or receipt
reach an agent. Published-base edits and Review publication acquire the shared
canonical page lock before reading their current base/latest draft. Both race
directions retain newer drafts and history and refuse stale displayed/base
versions. Verify this source contract through `test:source-provenance` with an
exclusive migrated database; existing native Review browser evidence remains
applicable when its UI inputs are unchanged.
