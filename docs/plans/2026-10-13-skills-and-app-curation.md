# Skills, community content and app curation

Status: implemented on the integrated task branch, 13 October 2026. Delivery
requires the protected PR gate; verification evidence and rollout limits
are recorded in [the verification record](../testing/skills-catalog-delivery.md).
The user authorized implementation after this plan; there is no further product
approval checkpoint.

## Outcome and boundaries

A person can find reusable instructions, understand their source, and choose
which skills an agent may use. Platform superusers can maintain categories,
review imported material and publish exact checked versions. In the existing
Apps catalogue, a superuser can open an app, press **Edit**, and change its
catalogue content and classification in a small dialog.

The public repository is **UnlikeOtherAI/nessie-skills**. It holds `/skills`
bundles and `/apps` catalogue manifests. Executable MCP server implementations,
marketplace ratings, analytics, a second app administration page and a new
connection flow are outside this change.

Use the existing platform skill library, Documents editor/history, Apps
catalogue, queue, Ledger decision client and run source receipts. Instructions
never grant tools, identity access, browser access, payment or communication
authority. Team and action permissions remain authoritative.

## Existing seams and ownership

| Area | Existing owner | Change |
| --- | --- | --- |
| Skill storage and publication | `api/prisma/schema.prisma`; `packages/knowledge/src/platform-skill-{read,write,library,references,seed}.ts` | Stable category records, provenance, exact review digest, catalogue search and effective agent policy |
| Wire contracts | `packages/schemas/src/platform-skills.ts` | Separate management, published catalogue, policy and check records; strict mutation schemas |
| Platform management | `api/src/routes/platform-skills.ts`; `admin/src/pages/admin/PlatformSkillsPage.tsx`; `admin/src/facades/platform-skills/` | Searchable library, editable categories, review/import actions; preserve document routes |
| Agent configuration | `admin/src/components/features/agents/page/AgentPage.tsx` and `agent-page-tabs.ts`; `api/src/routes/agents*`; `packages/team-admin` | Skills tab, entitlement-gated policy read/write, clone/export semantics |
| Runtime admission | `worker/src/run/platform-skill-tools.ts`; `worker/src/run/execute/{run-setup,prompt,context-source-authority}.ts` | One effective-policy resolver for listing, direct reads, automatic loading and retained context |
| Shared content checks | `packages/team-admin/src/agent-store/checks/{structural,structural-characters,structural-links,structural-markup}.ts` | Extract reusable byte/markup detectors before sharing; retain Agent Store behavior |
| Jev integration | `packages/runtime/src/decision-model.ts`; `api/src/routes/types.ts`; API bootstrap's existing local decision client; `worker/src/control/agent-store-prepare*.ts` as queue/attribution precedent | Explicit optional injected decision-client seam and a durable content-check job using finite Jev decisions, not Agent Store's generative rewrite protocol |
| App editing | `admin/src/pages/AppDetailPage.tsx`; `admin/src/components/features/apps/`; `api/src/routes/apps.ts`; `packages/mcp-manage/src/` | `AppEditDialog`, curation contract, exact-content revisions and checks |
| Registry updates | `packages/mcp-manage/src/registry/{registry-merge,registry-import,registry-import-create}.ts` | Explicit curator field ownership, review invalidation on effective changes |
| Source delivery | `docs/platform-skills/`; `api/src/services/platform-skill-seed-data.ts`; current generator/reconciliation | Reproducible imported candidates, checked releases, no overwrite of installation edits |

New cohesive modules should own `skill-policy`, `content-check` and
`app-curation` behavior rather than growing route handlers. Extract pure
structural detectors into a shared runtime module with no Prisma or tenant
dependencies and caller-supplied instruction-position semantics; Agent Store keeps its own inventory, findings and publication
adapter. Do not make knowledge depend on team-admin simply to reuse detectors.
Keep code files under 500 lines. The orchestrator owns Prisma/migrations,
shared schemas, prompt integration and final reconciliation; any delegated
tranche receives a dedicated branch/worktree and explicit file ownership.

## Categories and the initial corpus

Create eight editable category records: Everyday work and planning; Brand and
audience; SEO, websites and content; Social media and video; Email marketing;
Campaigns, advertising and partnerships; Reporting and launches; Engineering.
Unslop belongs in Everyday work and planning and has a default marker, not a
ninth category. Preserve existing Product guidance and installation-created
categories. Eight new categories does not mean eight categories in total.

The supplied conversation names these 56 candidates:

| Category | Candidates |
| --- | --- |
| Default | Unslop |
| Everyday work and planning | Wait What?; Grill / Grill with Docs; Show Me Your Work; Wizard; Research; Handoff; Discovery Questionnaire; Clear Documentation; Domain Modeling; Wayfinder; Arena; Prototype; Writing for Agents |
| Brand and audience | Product Positioning; Messaging Framework; Brand Voice and Naming; Audience Research |
| SEO, websites and content | Keyword and Search Results Research; Content Gap Analysis; Competitor Analysis; On-Page SEO Review; Search and Sharing Metadata; Content Writer and Refresher; Technical SEO Review; Site Structure and Internal Links; AI Search Content Optimization; Content Quality Review |
| Social media and video | Social Calendar Builder; Social Creative Builder; Short Video Scripter; Social Performance Review; Comment and Inbox Triage |
| Email marketing | Subject Line Lab; Email Creative Builder; Email Sequence Designer |
| Campaigns, advertising and partnerships | Marketing Campaign Planner; Ad Creative Builder; Landing Experience Review; A/B Test Designer; Creator Brief Generator |
| Reporting and launches | Campaign ROI Calculator; Stakeholder Results Report; Launch Scope Planner; Launch Feedback Synthesizer; Launch Retrospective |
| Engineering | Diagnosing Bugs; Test-First Development; Codebase Design; Code Review; How: Explain a System; Benchmark Checklist; TypeScript Best Practices; Pull Request Description; Blast Radius; Improve Codebase Architecture |

Treat these as candidate names and jobs, not 56 verified upstream files. The
promised source manifest is absent. Reconstruct and verify the mapping from
the supplied conversation and pinned repositories before importing. Resolve
any title differences against the supplied text, preserving its intended job.
Record exclusions or blocked candidates explicitly; never count a placeholder
as a finished skill. Original Nessie content may fill a candidate only when
identified as original, with no invented upstream attribution.

Source leads are `aaron-he-zhu/aaron-marketing-skills` (reported Apache-2.0),
`mattpocock/skills` (reported MIT) and the original PStack in `cursor/plugins`
(reported MIT). Verify each exact commit's license and relevant files; a
repository name or a prior recommendation is not license evidence.

The orchestrator verified these upstream commit identities during planning:
Aaron `47b6515023ec6c2494e1b723d0b78a6c1e0ec222`, Matt
`49dd158d1076134a641b33efb035946536778336`, and Cursor plugins
`dbf49813a39c1a5389c5e28cb8e4c1c2379e2454`. Use those source trees to build
the per-candidate path/license mapping. This identity check is not a semantic
review of all content at those commits.

Adaptation requirements: replace source-specific registries, mandatory memory
writes and mandatory interview rituals with optional inputs and the tools
actually available. Keep evidence requirements, uncertainty, attribution and
NOT_SCORED behavior when an audit runtime is absent. Research can use ordinary
external citations; instructions may not load instructions from remote URLs.
Drafting does not authorize publishing, sending, spending or provisioning.
Arena remains opt-in with bounded candidates and cost. Show Me Your Work keeps
useful decision evidence in an authorized artifact, without hidden reasoning
or automatic file creation on every task. Grill asks only questions that change
the work and uses known context first. Exclude broad external-action grants
such as unchanged poteto-mode, privileged make-bot-ui setup, and blanket
comment deletion.

Unslop is a compact, normal skill: preserve meaning, detail needed for a
decision, uncertainty and the user's voice; remove filler, hype, repeated
summaries, vague metaphors and invented jargon. It does not impose a short
answer when the task needs depth. Emoji-only acknowledgements remain valid;
real reactions continue through the existing `react`/engagement path described
in `docs/standards/agent-voice.md`.

## Data and public contracts

### Categories, sources and versions

`PlatformSkillCategory` owns a stable UUID, immutable slug, editable name,
ordering and optimistic revision. A skill references its category ID. Releases
retain the category snapshot they had when published. Rename changes current
navigation; it never rewrites historical releases. Archive an empty category,
or atomically move its skills to a chosen category first. Do not cascade-delete
skills or silently merge names.

Backfill distinct current category strings before enforcing the foreign key.
Preserve unusual existing labels, give slug collisions deterministic suffixes,
and support existing category deep links by resolving their exact old name to
the new ID during route migration. New links use IDs. Search and category
filters compose, with stable cursor ordering and bounded payloads. Search is
literal catalogue retrieval over name, description and approved aliases; it
is not an intent classifier or an automatic skill selection rule.

Keep provenance separate from loadable Markdown: source repository URL, full
commit SHA, source paths, original authors, SPDX identifiers, license/NOTICE
paths, upstream hashes, adapted hashes and a short changes note. Store the
reviewed provenance with the exact release, render a **Source and license**
footer in the human reader, and leave it out of agent instruction bodies.
Retain legal license/NOTICE files in distributions even when not sent to models.

Each content-check record identifies subject kind (`skill_bundle` or
`mcp_app`), immutable candidate revision, canonical content digest, scanner and
rubric versions, model identity, required coverage units, results, timestamps
and requesting actor reference. Use existing UOA references and attributed
system-job identity; do not create identity/profile copies. Shared check
records may be platform-scoped without pretending the content belongs to the
requester's team. Billing/attribution still carries the real user/org/team.

Digest a canonical, versioned envelope: exact names/descriptions/aliases,
paths, document bytes, relevant manifest metadata, instruction dependency
inventory and app configuration/tool snapshots described below. Do not let
normalization drop invisible characters, comments, descriptions or filenames.
Transport serialization escaping counts toward Jev's byte limit.

### Agent policy

Store one versioned policy per agent and unique per-skill selections:

- `mode`: `all_published` (default) or `selected_only`.
- A selection's load mode: `available` or `always`.
- Explicit overrides of platform defaults: inherit, available, or excluded.
- Policy revision for optimistic saves and runtime authority checks.

Resolve these into one response containing configured mode, effective available
IDs, automatically loaded IDs, inherited rows and unavailable selections. In
all-published mode, available rows need not be persisted; store only meaningful
always-loaded overrides/default overrides. In selected-only mode, ordinary
available rows are an allowlist. The UI shows inherited Unslop as an explicit
effective row in both modes; an editable agent can exclude it or change its
load mode, and **Use default** restores inheritance. A built-in agent displays
its effective shipped policy read-only unless its existing product contract
explicitly permits editing. Do not add a hidden Unslop exception to an allowlist.

Policy access reuses current agent read/edit authority and selected-team
boundaries. A foreign-team agent ID does not disclose its selections. A global
published skill catalogue is intentional platform content; tenant agent
configuration is not global. Drafts, unpublished bodies, audit details and
management source data remain superuser-only. Add a published-only reader for
ordinary agent viewers rather than relaxing platform management routes.

Expose GET/PUT `/api/agents/:agentId/skills` with full-policy revision checks,
and a bounded published catalogue/search and reader under that agent context.
Expose category CRUD and import/check/status actions under the existing
`/api/platform-skills` management prefix. Check authorization again inside
write transactions. Reject unknown mutation fields, client-supplied clean
results, forged default origins and arbitrary release IDs.

Cloning copies configured policy and selections, then re-resolves them under
the destination's access. Agent Store export/import carries portable skill
slugs and load modes, resolves to eligible published IDs, and shows unresolved
skills as unavailable; it must not silently widen selected-only to all.
Designer assistant mutations use the same authorization and policy service.

### Runtime enforcement

`skills_list` gains bounded query/category input and returns only the effective
catalogue. `skill_read` checks the same policy even for a guessed ID, explicit
release, reference path or continuation. Tool policy is a separate intersection:
skill configuration cannot re-enable a tool denied to the run.

At run setup, resolve always-loaded skills to exact eligible releases, load the
whole root and its declared pinned local instruction dependencies, and record
the same version/release/hash receipts as on-demand reads. Human provenance
footers are not loaded. Keep a compact discovery doorway for available skills.
Bodies are lower-priority instructional sources, never new system authority.
The main prompt integration remains orchestrator-owned.

Calculate actual context cost before admission. If required always-loaded
content cannot fit, fail with a localized actionable configuration notice;
never silently truncate it or downgrade to available-only. Show unavailable or
withdrawn selected skills on the Skills tab. An unavailable always-loaded skill
blocks starting the run until repaired; an unavailable available-only skill is
excluded from discovery and fails an explicit read without widening policy.

Before every provider call and on resume, recheck release revocation, review
validity and current policy through `context-source-authority.ts`. Removal
from selected-only invalidates retained skill receipts too. If affected content
is in an opaque checkpoint or summary, fail/restart through the existing source
revocation recovery path; never send the stale body and merely hide its tool.
New policy grants do not broaden an already admitted run; they apply to a new
run. Restrictions take effect immediately. A newly published release is chosen
for new runs; existing runs may keep an older still-valid release. Unpublish
continues to revoke every prior release, and republish never revives old IDs.
Delegates use their own policy intersected with inherited run restrictions.

## Exact-content checking and recovery

Imports resolve an allowlisted HTTPS repository and full commit, read bounded
files without executing code, verify hashes/licenses, and create a quarantined
candidate. Reject symlinks, traversal, absolute paths, duplicate canonical
paths, unsupported/binary instructions and unresolved local dependencies.
Nothing in quarantine is discoverable by agents. No automatic upstream update,
arbitrary server-side URL fetch, repository script, hook or build runs.

First run structural checks over every raw file and every string-bearing
metadata field. Reuse the existing secret/Unicode/hidden-markup detectors,
refactored before their second use. A structural finding records the actual
path/span; ordinary external links and code examples are evidence for semantic
review, not a blanket malicious verdict. Local instruction references must
resolve to exact files in the same checked bundle; external research citations
remain ordinary citations. Prompt injection, relevance and the distinction
between a citation and an instruction loader are model judgments, not regexes.

Jev receives candidate material as untrusted data in a tool-less request and
returns finite choices for overrides of higher authority, exfiltration,
credential theft, concealed instructions and remote instruction loading, plus
`safe` and `uncertain`. Multiple hazards can be separate questions. Use the
existing `typesafe-ai/jev` Ledger `/v1/vercel/evaluate` client, signed attribution
and metering. No generated rationale is expected from Jev. Findings name the
fixed criterion and evidence unit; do not fabricate exact offending spans
when the model only classified a whole unit. A localized explanation can say
“This bundle may ask an agent to load instructions from another website.”

Admission requires complete coverage and a high-confidence safe result for
every required question (initial safe probability threshold 0.99, versioned in
the rubric). A malformed answer, missing category, uncertainty, provider failure
or missing attribution cannot produce a clean result. The threshold is an
operational conservative rule, not a measured safety guarantee.

### Coverage larger than one document

The existing client allows **24,000 serialized UTF-8 bytes per state plus
question** and 48,000 bytes per request. Measure the actual envelope with
`serializeDecisionRequest`; never slice text until the call happens to pass.

1. Inventory all files and metadata and record the exact expected digest set.
2. Classify each complete file where it fits. For larger files, inspect
   deterministic overlapping chunks for diagnostic findings, recording every
   byte interval and requiring gap-free coverage. These are diagnostics only.
3. Always classify the **complete combined bundle**, including metadata and all
   local reference contents, so two individually innocent files cannot assemble
   a hidden instruction across a link. Multiple question requests may repeat
   the same complete state within the request-size limit.
4. A clean admission requires step 3 to fit and pass, as well as all structural
   and required file checks. If it cannot fit, show **Too large to check
   completely** and keep publication blocked. Offer “Split this into smaller
   independent skills or shorten its instructions, then check again.” Do not
   replace the original with model summaries, treat chunk votes as whole-bundle
   proof, or call partial coverage checked.

This intentionally bounds the first release's eligible bundle size. Larger
independent skills can each be checked; splitting mutually dependent files
across bundles to evade the complete check is invalid. A future larger-context
reviewer needs its own explicit design and evaluation, not a silent fallback.

Queue the immutable candidate and attributed check request transactionally.
The API only enqueues and reads progress; it never owns a detached long-running
scan promise. Expose the existing decision client explicitly through optional
dependency injection rather than retrieving it through unrelated memory-capture
configuration. Missing service configuration yields an honest unavailable
state, and the durable worker can recover the pending request after an API restart.
Use the existing durable queue with unique subject/digest/scanner request keys,
claim fencing and bounded concurrency. Persist per-unit progress and final
aggregation. Transient timeouts/availability failures retry with bounded
backoff; crashes resume incomplete units. Stale workers cannot finish a newer
revision. After retries are exhausted, preserve the candidate and evidence,
show **Check unavailable** and **Retry check** on the same screen; retry creates
an authorized attempt without deleting or hand-editing the stuck job. Semantic
rejection/uncertainty requires an edit or deliberate recheck, not an automatic
retry loop looking for a favorable answer. Never automatically rewrite and
publish a candidate as part of scanning.

Publishing holds the existing bundle lock and atomically compares current
revision, canonical digest, scanner policy and completed successful review.
Editing any covered value invalidates review for the new candidate, even a
description or reference filename. Restoring history creates a new candidate.
Keep the currently published version usable while an unrelated new draft is
checked; withdrawal remains an immediate revocation operation.

## Apps: edit in place, classify honestly

The home stays `/admin/apps/:slug`. A platform superuser gets **Edit** in the
header; ordinary users and organisation owners/admins without platform
entitlement do not. Direct curation calls enforce that same live authority.
Global curation applies to global catalogue rows, not a route around another
team's private connector controls. Existing managed-product lifecycle guards
still apply. No new Apps administration route appears.

The dialog opens with Name, Short description, Description and **Classification**.
A single **More details** disclosure holds category, tags/aliases, website,
documentation/repository links and the existing setup/usage content when the
app owns those fields. Reuse the Markdown field/editor primitives; no nested
custom editor. Do not expose credentials, auth secrets or raw transport config
through the ordinary app presenter. Transport/auth changes stay in their
existing authorized management surface; their changes still invalidate the
relevant review snapshot.

The requested dropdown has four labels, backed by independent facts:

| Choice | Meaning and action |
| --- | --- |
| Nessie made | Curator attests Nessie authorship; preserve upstream attribution for adapted third-party material |
| Nessie approved | Curator records endorsement of this content revision; not a clean scan assertion |
| Checked for prompt injection | Select public classification and request a check; the label appears only after a complete successful check of the current snapshot |
| Public unverified | No Nessie authorship/endorsement claim and no current successful check |

Persist origin (`nessie`/`community`), version-bound endorsement and scan evidence
separately. The four-choice control is a projection and action, not a new
all-powerful trust enum. Under the dropdown show **Check: Not checked / Checking… /
Checked / Changes need checking / Check unavailable / Needs changes**. “Nessie
made” and “Nessie approved” still show the independent check status. A direct
mutation cannot set `checked` or attach someone else's check ID.

Keep existing `McpAppTrustLevel` values `nessie|verified|community|unknown|blocked`
and moderation gates semantically intact. Backfill authorship only from verified
existing first-party source facts; do not translate `verified` into “checked”.
Old verified/community entries without specific evidence display Public
unverified under the new classification, with historical curation retained in
management/audit data. `blocked` remains a hard exclusion, not a fifth optional
dropdown item, and none of these choices unblocks or publishes an app. Existing
connections and install/action permissions are unaffected by a display label.

**Save and check** stores an immutable candidate and starts review. Existing
live content remains visible while review runs. **Apply changes** appears when
the candidate is eligible and applies it atomically with its matching evidence.
Closing/reopening the small dialog recovers pending changes and progress.
Legacy live entries are not retroactively claimed scanned. An endorsement-only
change can reuse a still-valid review of identical covered content; it cannot
bypass a failed/absent review when applying new instruction-bearing content.
Unverified imported candidates remain unpublished. Classification downgrade or
withdrawal must remain possible without waiting for a model check.

App review covers the effective values of `label`, `description`, `displayName`,
`shortDescription`, `longDescription`, `vendor`, `purposeDescriptor`, category
labels, tags/aliases and all rendered setup/usage text; metadata URLs and pinned
manifest references; protocol, auth method and public auth/configuration shape;
endpoint/package identity and version; and the complete advertised tool names,
descriptions, input/output schemas, annotations, prompt/resource descriptions
and any imported prompt templates. Recursively inspect nested schema strings.
Never send credential values to Jev. Store a canonical nonsecret configuration
identity and references to existing secure credential records where required.

Read tool/resource/prompt snapshots through the existing approved MCP discovery
path and egress checks. A manifest/import is not authority to connect to an
arbitrary endpoint or execute a server. Missing required snapshot content is
incomplete review. Oversize snapshots follow the same honest coverage block.
The label concerns captured catalogue/instruction content, **not proof that a
remote executable server or future tool result is harmless**. Explain this in
the check-status help, not a repeated warning banner. Existing per-tool review,
tool policy, approvals and runtime source protections continue to govern use.

Add an explicit curator-owned-field mask to app curation. The current registry
merge infers ownership by comparing values with the old upstream mapping; that
can overwrite an intentional empty clear or a saved value equal to upstream.
After an explicit edit, sync must never overwrite that field, including null,
empty arrays and identical values. Preserve legacy inference only for fields
never explicitly owned. Registry data continues to update its raw snapshot.

Any effective registry field, endpoint identity, package version or capability
snapshot change makes the old check inapplicable immediately. The derived label
must compare the current digest, not trust a cached boolean. Explicit curator
overrides continue to win. Stage new instruction-bearing registry/tool metadata
for review rather than silently granting it the previous checked status; the
existing runtime tool-schema review remains required before use. A fetched
remote server's runtime changes cannot be prevented by a catalogue digest, and
the UI must not claim otherwise.

## Human surfaces and states

### Platform Skills

Admin → Advanced → Skills owns the library. Search, Category and Status filters
sit above a `DataTable` of name, purpose, category and useful publication/check
state. Search/filter/page live in the URL and Back restores them. **New skill**
is the primary action; Import and Manage categories are secondary menu actions.
A row has a trailing chevron and opens the existing bundle page. Documents,
reference navigation, editor and history reuse the existing shared components.

The bundle page shows its purpose, current publication/check state, the shared
file browser and source/license footer. **Edit details**, **Check**, **Publish**
and **Withdraw** appear only when actionable; a failed check gives the affected
file and **Open document**, not a wall of detector telemetry. Categories use one
small management dialog with editable rows and move-before-archive behavior.
Import asks for a repository commit and manifest path, previews the candidate
names/source/license and creates drafts. It does not promise publication.

### Agent Skills

> The tab's controls below — the mode dropdown, per-skill load modes and Save
> changes — are superseded by [the UI simplification §6b](2026-10-15-clients-ui-simplification.md#6b-agents-skills-and-apps):
> one switch per skill saved when pressed, a second for loading at the start of
> every task, and defaults shown as switches already on. The policy contract is
> unchanged except that all-published mode may exclude any skill.

Every readable agent detail gets a **Skills** tab next to Instructions and
Access, using `TabBar` and `useTabParam`. The About explanation and Access help
link to this tab: “Skills guide how this agent works. Access decides which tools
and data it can use.”

The page starts with **All published skills** or **Selected skills only**, with
one helper sentence: “This agent can search these skills and read them when
needed.” The effective default Unslop row is visible as **Always loaded ·
Default**. Search and category filters use the shared skill catalogue component.
Selected rows offer **Available only** or **Always loaded**, with “Always loaded
skills are included when a task starts.” Selecting a skill is reversible; saving
the policy is one explicit **Save changes** action with the existing leave guard.
Switching to selected-only previews exactly the retained selection; it does not
quietly select the entire library. Search never hides the mode or save status.

Clicking a skill opens the shared published reader in the agent navigation
context. Back returns to the same agent tab/search. A superuser sees **Edit in
Skills** there; ordinary readers see only published guidance and its safe source
footer. Reuse the same catalogue/reader with authority passed explicitly rather
than forking its implementation. Do not show management-only findings or drafts.

### State contract shared by the three surfaces

| State | Behavior and words |
| --- | --- |
| First use | Library explains “Skills are instructions agents can use for particular tasks.” with New skill/Import. Agent starts with All published skills and visible Unslop default. App editor starts from its current saved values. |
| Returning | Restore URL filters/tab and show existing choices or pending app revision, without an onboarding card. |
| Empty search | “No skills match this search.” with Clear search; distinguish this from an empty library. |
| Selected-only empty | “No skills selected.” with Choose skills; show any inherited effective default explicitly. |
| Loading/pending | Shared skeleton; checking status stays attached to the exact candidate and survives reopen/reload. Disable duplicate submission, keep Back/close usable. |
| Denied | Hide mutation controls; a direct denied route shows “You do not have access to manage platform skills.” or the established non-disclosing not-found response. Clear cached drafts on entitlement loss. |
| Save/check error | Keep entered values, state the failed action and offer Retry. Do not replace the whole page with a generic empty state. |
| Revision conflict | “Someone changed this since you opened it.” Offer Reload latest and preserve a copy of unsaved text; never automatically overwrite either version. |
| Unavailable selection | Show the saved named row with “No longer available”; remove/change is the next action. Never silently switch to all-published. |
| Oversize/uncertain review | State that a complete check could not pass; publication/apply stays disabled and the existing content stays available. |

Every header contains only Back, icon, title and actions. Move the current app
eyebrow out; use the app's identity in the header. Status/description/tabs belong
below the divider. Use `ScreenHeader`/`@nessie/screen-bar`, `DataTable`, `TabBar`,
`IdentityTile`, shared Dialog, Documents editor/history, HelpRail and
PaginationFooter/PageFooter. Every navigation and overlay goes through the
existing framework; preserve browser Back, hardware Back, focus return and
leave guards. No new native shell protocol is needed.

At 1280 px, keep content edge to edge with the existing gutter and a helpful
right rail. At 390 px, prioritize mode, search and skill name/load choice; stack
filters and use the table's mobile presentation, not horizontal scrolling.
The app dialog stays a single-column form with an independently scrolling body
and reachable Save/Apply/Cancel controls. Use 44 px targets, visible focus,
field labels and announced pending/error states. Translate all new UI/status
keys across en-GB, en-US, cs, de, fr, it and es; skill source prose need not be
silently machine-translated.

## Public repository and rollout

Create the approved public repository with README, CONTRIBUTING, SECURITY,
schema/examples, license index and `/skills/<slug>/SKILL.md` plus local references;
keep provenance manifests outside the loadable directory. `/apps/<slug>/app.json`
contains nonsecret catalogue content, source/license facts and pinned references,
not server executable code or credentials. Do not claim imported third-party
code is Nessie-authored. Label new original Nessie material under its actual
chosen repository license; preserve per-bundle MIT/Apache notices and changes.

Contributions require one coherent skill/app change, exact source attribution,
compatible license, declared local dependencies, a plain-language use case and
synthetic fixtures. Structural/schema CI is safe to run on untrusted PRs with
no secrets and no submitted scripts. Jev checks run only in Nessie's authorized
attributed service; a contributor's badge/report never grants checked status.
Merge is not automatic production import. Maintainers select an exact merged
commit, import a candidate, check it and publish/apply it. No branch-head fetch
or scheduled auto-update is part of this release.

Migration is additive first: categories and policies, provenance/check records,
app revisions/ownership, then new API/runtime readers, then UI. Existing agents
default to all-published. Enable inherited Unslop only when its checked published
release exists; do not insert a dangling default. Existing skill releases are
not retroactively stamped clean: queue a migration audit and explicitly record
their legacy state. Newly imported or changed content must pass the new gate.
If an existing release fails review, revoke it through the normal withdrawal
path with an auditable reason. The rollout report states any legacy unchecked
content still active; do not describe the entire library as checked prematurely.
Existing seeds remain create-if-absent and never overwrite edits or revive
withdrawn skills. Every migration is new and immutable, following the build and
release standard; verify upgrade from a populated pre-change database.

Implementation order is three coherent tranches: (1) shared contracts, categories,
review engine and public source manifest; (2) agent policy/runtime enforcement
and Skills surfaces; (3) app dialog/curation, registry protection and corpus
rollout. Dependency tranches start only after their foundation is integrated.
Parallel work is useful only across substantial independent ownership areas.

If delegated, assign one owner the shared content-review core and its worker
job, one the skill library/policy/UI tranche, and one the app curation/UI tranche
only after shared schemas land. Their exact files follow the ownership table;
the orchestrator alone edits schema/migration files, shared exports, bootstrap
dependency wiring and main prompt. Otherwise implement those same seams
sequentially in the integration worktree. Do not start app and skill consumers
against invented competing check contracts.

Update `docs/standards/platform-skills.md`, the corpus README,
`docs/testing/platform-skills-ui.md`, app catalogue/registry docs, agent
configuration docs and relevant capability-evaluation entries as code lands.
Update AGENTS.md only with concise signposts for changed tool/test workflows.
Do not present this plan alone as the implementation.

## Focused proof and completion

Use a dedicated migrated database, export `DATABASE_URL`, `TZ=UTC` and the
documented test encryption ring. Extend `test:platform-skills` through Turbo for
schemas/runtime/knowledge/API/worker as affected; include agent policy and the
new check job. Run affected `test:agent-store` checks after detector extraction
and MCP-manage/app API focused tests after curation changes. Add a focused Turbo
task only if existing gates cannot express the changed scope. Never run package
tests against stale sibling dist or omit database coverage silently.

Required assertions: category migration/rename/archival; full-library search
pagination; superuser versus org-admin denial; team-isolated agent policy;
selected-only direct-ID/reference/resume bypasses; actual provider input for
always-loaded/default/excluded skills; context overflow without truncation;
withdrawal and live policy restrictions; exact-digest publish races; malicious
metadata, encoded/hidden payloads, split cross-file instructions, remote loaders,
benign citations, multilingual/slang text; incomplete/oversize Jev coverage;
malformed/uncertain/unavailable responses; signed attributed requests; retry,
duplicate delivery, crash resume and lost-lease fencing. Include a real Jev
adversarial/benign evaluation with synthetic content and report its observed
results separately from deterministic protocol mocks.

App tests must prove member/org-admin cannot mutate global content or forge a
check; same-as-upstream edits and intentional clears survive sync; a changed
nested tool-schema description invalidates checked status; nonsecret snapshot
coverage includes all relevant fields; blocked/moderation and existing connection
permissions survive migration; stale dialog saves cannot replace a newer draft;
registry/capability refresh races cannot apply obsolete evidence.

Extend the local headless `test:e2e:platform-skills` journeys and add an app
curation journey through the existing Apps route. Exercise first use, returning,
empty, denied, error, checking, failed, conflict and unavailable states at 1280
and 390 px, with screenshots. Cover search → detail → source/history → Back;
category rename/move; agent mode/save/reload → skill reader → Back; Unslop
override/reset; superuser app Edit → Save and check → reopen → Apply; ordinary
user absence of Edit; keyboard/focus/Back and translated long labels. Keep UI
rendering and Playwright outside CI. Reuse opt-in fixtures, never production-only
fixture flags or hand-build admin for HMR.

The UI skill requests an independent naive-user screenshot review. Use that
review where the supported agent models permit it; report a missing requested
reviewer model honestly and still perform an independent available-model review.
Apply concrete wording/flow fixes without waiting for a new approval. Store
durable screenshots/evidence outside removable worktrees.

Run portable heavy work on Maxis after checking host/Fedora combined load; this
planning session itself performs no build. The implementation session is local
on Maxis. Do not move heavy work to Minis remotely. Rebuild the worker after
worker edits, verify restarted API/admin health and Vite HMR, and report the
hosts/checks actually used. No native bundle is required unless native inputs
change. The unavailable ChatterBox tool is a coordination limitation to report,
not a reason to invent a board post or block independent work.

Completion requires a requirement-by-requirement audit, all scoped checks and
rendered journeys, reviewed source/license manifest for every delivered entry,
and a truthful list of candidates still blocked. Push every completed commit.
Integrate any delegated branches into one final PR, merge only with required
green checks, then safely remove completed worktrees/branches after preserving
evidence. Repository creation, pending scans or a plan document alone do not
complete the requested product work.
