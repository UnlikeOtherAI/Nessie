# Delivery

Chapter of [the Agent Store](overview.md). Who builds what, in what order, how
each piece is proven, which standards change, and what is still open.

## Who builds what

The initial Claude implementation supplied the plan, contract, tables, screens,
translations and two server branches. Codex now integrates the MVP with Sol
coding three coherent areas: server/checks and memory seeding, real-stack browser
verification and UI wiring, and independent review/repair of the two side fixes.
Each works in an exclusive worktree and pushes scoped commits; the orchestrator
reviews and integrates them before updating the feature PR. The two confirmed
side fixes retain separate PRs, as requested in the handoff.

The feature remains one integrated server-and-screens delivery through #1123.
No successful fixture run substitutes for the real-stack test below. Final gate
results and their tested revision are recorded in
[the feature PR](https://github.com/UnlikeOtherAI/Nessie/pull/1123); unfinished
checks stay unfinished. The independent memory and selected-team fixes are
[#1124](https://github.com/UnlikeOtherAI/Nessie/pull/1124) and
[#1125](https://github.com/UnlikeOtherAI/Nessie/pull/1125).

The MVP evidence distinguishes fixture rendering, database assertions and the
real stack with deterministic HTTP inference. It does not claim production
deployment, UOA sign-in or live-provider reasoning. Connected-app policy edge
cases have unit coverage; a dedicated persisted-policy database case remains
coverage work. Seed admission has artifact-shape coverage and the real stack
checks worker recall; a dedicated sibling-team seed-recall database case and
live Remember admission are not claimed by that browser run.

## Waves

Each agent works in its own worktree on its own branch cut from the
integration branch, commits only its own paths, pushes every commit, and
reports its branch and hashes. Nobody but the orchestrator merges or opens a
pull request. Builds, typechecks, suites and databases run on Minis, never on
the Mac.

| Wave | Who | Owns (exclusive) | Leaves ready for |
| --- | --- | --- | --- |
| **0** | Fable | `docs/plans/2026-10-05-agent-store/**`; `packages/schemas/src/agent-store*.ts` and its test | everyone |
| **1a — tables** | Opus | `api/prisma/schema.prisma` (the five models, five enums); one migration; `packages/team-admin/src/agent-store/{snapshot-config,authority,visibility}.ts` and their tests; `packages/db` team-scope fragments if one is needed | 1b |
| **1b-A — catalogue, publish, install** | Opus | `packages/team-admin/src/agent-store/{catalogue,publish,review,install}/**`, `alerts.ts`; `api/src/routes/agent-store*.ts` and their registration; audit actions; the alert kind; `api/test/agent-store-*.test.ts` | the screens' real data |
| **1b-B — checks and the prepare job** | Opus | `packages/team-admin/src/agent-store/checks/**`; `packages/schemas/src/text-identifiers.ts` and the two-line change in `consolidation-filing.ts`; `worker/src/control/agent-store-prepare.ts` and its subscription; `packages/config` for the one setting; their tests and fixtures | a version that prepares |
| **2 — seeding, origin, standards, real stack** | Opus | `install/seed.ts`, the `admissionFor` change, the origin routes; `docs/standards/agent-store.md` and the routed edits below; `admin/e2e/agent-store-real/**` | done |
| **alongside 1a–2** | Fable | `admin/src/components/shared/catalogue/**`; `admin/src/components/features/agent-store/**`; `admin/src/pages/Agent{Store,Listing,Publish}Page.tsx`; `admin/src/pages/admin/AgentStoreReview*.tsx`; `admin/src/facades/agent-store/**`; the `agentStore` catalogue; `admin/e2e/agent-store/**`; the router, surface registry, Admin menu and agent-page edits | done |
| **later, not scheduled** | — | Agent tools (`agent_store_search` for every agent; `agent_store_install` identity-delegated on the Agent Designer) mirroring the two routes | — |

The seam between 1b-A and 1b-B is three things, all written before either
starts: the tables (1a), the job's topic and payload
(`AGENT_STORE_PREPARE_TOPIC`, `AgentStorePrepareJobPayloadSchema`,
`agentStorePrepareJobKey` — in the contract), and the item text shapes
(`checks/item-text.ts`, which 1a writes with its parser tests because both
sides call it).

Two pull requests: this plan with the contract (inert, merged on green), then
the feature whole — server and screens together, because a capability nobody
can reach is not delivered.

## What every agent's brief carries

1. Its exclusive paths, and the paths it must not touch.
2. The contract's exported names it uses, quoted.
3. The Minis recipe: push the branch; on `ondre@Minis.local` add a worktree of
   it under `C:\Users\ondre\Projects\Nessie\.claude\worktrees\`;
   `pnpm install --frozen-lockfile --prefer-offline`;
   `pnpm --filter @unlikeotherai/billing-statement-protocol build`;
   `pnpm prisma:generate`; build workspace dependencies with
   `pnpm exec turbo run build --filter="@nessie/api^..." --filter="@nessie/worker^..." --no-daemon`;
   a throwaway `pgvector/pgvector:pg16` on a port of its own with the whole
   migration chain applied; tests through Turbo with `DATABASE_URL` exported
   and `?connection_limit=3&pool_timeout=120&connect_timeout=60`; TAP output
   to a file, exit codes read from `$LASTEXITCODE`, never from a pipe.
4. The gates it must report with real output: typecheck and lint of every
   package it touched, its tests, `pnpm lint` at the root for the repo-wide
   rules (500-line files, test globs, navigation surfaces, translations, raw
   UI strings).
5. One test shown red without the guard it tests and green with it.
6. A compact deviation list, and the names the next wave needs.

## Verification

Every row is a test that exists when the feature merges. "DB" is a
Postgres-backed test through Turbo; "fixture" is the admin fixture suite
`test:e2e:agent-store` at 1280 and 390 px; "real" is `test:e2e:agent-store-real`
on a fresh database with the embedded worker and the mock model.

| # | Case | Where |
| --- | --- | --- |
| 1 | The migration applies from an empty database through the whole chain; a second open version of one listing is refused by the index | DB |
| 2 | `agentListingVisibleWhere`: a team listing is found in its team and missing in a sibling team, another organisation, and for an owner standing in another team; an organisation listing in every team of its organisation and nowhere else; a public one everywhere; a draft only for its managers in its team | DB |
| 3 | A listing that is not visible answers 404 on detail, items, item text, avatar, plan and install alike | DB |
| 4 | No store read returns a source text, a source agent id, a creator, an organisation id of another organisation or a finding's rationale — asserted on the serialised responses of every catalogue route | DB |
| 5 | Publishing takes edit authority and the Documents read: a member who can see but not edit a team agent is refused; a private agent's owner is admitted and an organisation admin is not; a built-in agent, a helper and a locally-bound agent are not publishable, each with its reason | DB |
| 6 | Public is offered and accepted only for an owner or admin; a member's `global` draft is refused in the service | DB |
| 7 | Collect refuses, never drops: a ticked document with a basis row, a file page, another agent's thought, a thought the publisher cannot read, a personal checklist, a webhook trigger — each `AGENT_STORE_SELECTION_INVALID` | DB |
| 8 | The inventory offers only this agent's learned procedures, templates, examples and experiences; counts facts and preferences as staying; offers the team copy of a lesson filed twice | DB |
| 9 | One detector, one fixture that fires and one that must not, for every structural id — including balanced RTL in a knowledge document, an emoji ZWJ sequence, Indic joiners, a `data:` image, a fenced example of a tool call, a key format described in prose | unit |
| 10 | The identifier inventory finds a full name, an email, the tenant host and a two-word project name as `exact`, a lone given name as `possible`, and neither inside a longer word | unit |
| 11 | The rewrite's answer is treated as data: a scripted answer that adds a link is blocked by `link.external`; malformed JSON twice leaves the items `unprepared`; a batch's ids are matched, never positions | worker, mock model |
| 12 | The judge only adds: a scripted "no findings" over a text with a structural finding changes nothing; a judge that fails leaves items unchecked and the gate closed; its rationale is stored and returned only to a manager and a reviewer | worker, mock model |
| 13 | Non-English and informal inputs — Czech, German, slang, misspellings — go through rewrite and judge fixtures unchanged in shape | worker, mock model |
| 14 | The gate, in the service: a `fix` finding refuses; a `decide` finding refuses until kept; a decision made about an earlier text does not count after an edit; an excluded item's findings do not count; an unchecked item refuses | DB |
| 15 | Publishing clears every source text, source reference and selection in the same transaction, deletes excluded items, supersedes the previous version, and leaves the published items immutable (`PATCH` refused) | DB |
| 16 | Submitting clears the source text too; a reviewer's reads select no original; approve lists it; request-changes makes it editable; reject is terminal; a second decision is `AGENT_STORE_ALREADY_DECIDED`; a non-super-admin is refused whatever their organisation role | DB |
| 17 | Remove takes a listing down with its reason, alerts its managers, and makes its next version wait for a super-admin at any audience | DB |
| 18 | Install: owner is the installer, team the selected one, the model the installer's own (an unavailable model is refused by `assertAgentModelSelection`), tools a subset of the offer, a protected key refused, an app on only where connected, schedules paused, documents `origin: import` with an empty basis, checklists active, picture copied not shared | DB |
| 19 | Install writes nothing a listing did not carry: no binding, no grant, no mailbox, no run; and nothing links the new agent to the source agent | DB |
| 20 | Seeding files one thought per ticked memory under the agent, in the installing team, recalled by the recall entry point in a team room and absent in a sibling team; a second run files nothing twice; `admissionFor` builds one artifact source for a seed and the existing `learn` decision admits it | worker DB |
| 21 | The same listing installed in two organisations yields two unrelated agents; withdrawing the listing changes neither | DB |
| 22 | The Apps catalogue before and after the shared extraction, at 1280 and 390 px: identical markup and pictures, the toolbar's three marks aside | fixture, compared |
| 23 | The store: shelves, the three trust marks and their words, counts that omit zeros, the audience strip narrowing on the server, search narration read from the request the cards answer, every empty state with its button, a failed read as an alert | fixture |
| 24 | A listing: each viewer's control; About's three sections with an app in each state; What's inside opening an item as plain text; Checks' wording for a team, an organisation and a public listing, kept findings linked; Versions; Manage in each state | fixture |
| 25 | The add dialog: the model prefilled from the recommendation and changed; Private chosen; a group unticked; an app switched off; the posted body asserted field by field; a refusal shown in words | fixture |
| 26 | Publish step 1: the posted draft body asserted — ticks, audience, the picture's two ticks; Public disabled for a member with who can; knowledge documents unticked by default | fixture |
| 27 | Publish step 2: preparing with its bar, then a draft; a fix finding edited away and re-checked; a decide finding kept only after its passage was opened, then undone; an item left out and put back; the button's reason line at each stage; the What changed diff; a version that came back with changes requested showing neither the diff nor Start again | fixture |
| 28 | Review: the queue; a submission with Approve disabled until both instruction documents were opened; each decision's posted body; a submission decided meanwhile | fixture |
| 29 | Every screen in German and Czech at 390 px with no clipped control; every action 44 px under a coarse pointer; Tab order through a card, the publish panes and the dialogs | fixture |
| 30 | End to end on the real stack: publish a team agent with documents and learned memories to the team; a second member adds it choosing another model; the new agent's instructions, documents, paused schedule and seeded memories exist; a run of it recalls a seeded procedure; an owner submits it publicly and a super-admin approves it; another organisation sees and adds it | real |

## Standards and documents that change with the feature

- New: `docs/standards/agent-store.md` — the invariants of
  [architecture](03-architecture.md#invariants), the requirement matrix, the
  routes' authority table, and the failure each rule was written against as
  they are learned.
- `AGENTS.md` → Architecture: one routed sentence for the store.
  `CLAUDE.md`: the two browser suites, in the list's own style.
- `docs/standards/team-model.md` → "The team is the data boundary": catalogue
  entries (apps and agent listings) named among what lives above a team, and
  why a listing is not team content while a draft and an install are.
- `docs/standards/disclosure-boundaries.md` → "Learning after a run": seeded
  memories — published text filed under the installing agent, not a widening.
- `docs/standards/agent-memories.md`: the seed source and its admission.
- `docs/standards/agent-ownership.md`: publishing takes edit authority.
- `docs/standards/app-store.md` and `design-system.md`: the shared catalogue
  shelf, grid and toolbar, and that both stores render through them.
- `docs/standards/user-alerts.md`: the `agent_store` kind.
- `docs/navigation/page-types-and-motion.md`: the new hosts in the tab table.
- `docs/plans/2026-09-17-agent-package-portability`: a note that the content
  model and the scan landed here, and what remains there (the file, signing,
  the Designer drop).
- `docs/marketplace.md` stays the aspirational document it says it is; it gains
  a line pointing here for agents.

## Open questions for Ondrej

1. **What "Public" reaches.** This plan: every organisation on this Nessie.
   *Recommend:* keep; a catalogue between installations is the package file
   plus UOA attestation, built when a second installation wants one.
2. **Who may publish publicly.** This plan: owners and admins.
   *Recommend:* keep for v1; add a per-organisation setting only when a member
   asks and an owner agrees.
3. **Who pays for the checks.** This plan: the publishing organisation, as
   utility inference. *Alternative:* a UOA tariff that absorbs it for public
   submissions, since those benefit everyone.
4. **Facts.** This plan never carries learned facts. *Alternative:* offer
   them unticked, each rewritten and judged. *Recommend:* no — a document is
   the deliberate way to share a fact.
5. **Files.** PDFs and spreadsheets do not travel. *Recommend:* keep until
   there is a check that can read them.
6. **The reviewer sees who sent it.** The organisation and the person, by
   name. *Recommend:* yes — a moderator must be able to ask.
7. **Applying a newer version in place.** Not built. *Recommend:* build it
   only once people ask; until then "add the new version beside the old one"
   is honest and safe.
8. **The check's default model.** `deepseek/deepseek-v4-flash`, which is what
   the code calls DeepSeek's default; the personal-subscriptions standard says
   `deepseek-flash` is canonical and the two disagree. *Recommend:* one
   setting, and settle the name where that standard lives.
9. **A correction made in the Memories view** lives in the memory service, not
   in the thought the store reads, so a publisher may see a memory's earlier
   wording — or one somebody forgot there. They read every memory before it is
   published, twice; the underlying gap is flagged separately.

## Deviations and adjudications

Filled as waves report. Each entry: what the plan said, what the code needed,
the decision, and why — so nobody re-litigates a settled point.

### The admin UI

- **The shared toolbar's marks come from the icon library.** The plan said the
  Apps page would not change by a pixel. `admin/test/icon-library.test.ts`
  refuses a file under `components/shared` that draws its own mark, and the
  search field and category select moved there. Their three marks now come
  from `Icon`; the before/after comparison masks the toolbar in the picture
  and leaves its marks out of the markup, and holds everything else to
  equality.
- **The card tile is three class constants, not a `CatalogueCardFrame`.** A
  wrapping component would have added an element to the App card, which the
  comparison forbids. `CATALOGUE_CARD_CLASS`, `CATALOGUE_CARD_LINK_CLASS` and
  `CATALOGUE_CARD_ACTION_CLASS` give both cards the same tile.
- **Two more pieces were shared than the plan listed:** the category select
  and the search highlight, which had no App-specific half.
- **The comparison holds markup to equality and pictures to "nothing moved".**
  The markup of all ten captures is identical (React's generated ids
  normalised). The pictures are not byte-identical: the widest pair differs in
  314 of 1.15 million pixels, on icon and glyph edges, none by more than 44
  levels of 255 — nothing a person can see, and not a shift, which changes
  thousands of pixels by a hundred levels. So a frame is kept once the next
  one is the same picture, captures use software rendering without sub-pixel
  text, and a pair passes while fewer than one pixel in five hundred differs
  at all and fewer than one in forty thousand differs strongly (by more than
  64 levels).
- **An agent's store read carries its origin.** The plan had a separate
  `GET /api/agents/:agentId/store-origin`. The agent page asks "can I publish
  this?" and "where did it come from?" every time it opens, so both are one
  read, `GET /api/agents/:agentId/store`, and loading the rest of what an
  added agent learned is `POST /api/agents/:agentId/store/load-learned`,
  which answers with the new origin.
- **The review queue is bounded, not paged:** everything waiting, oldest first
  (at most 100), or the 50 most recent decisions, with `total` so the screen
  can say when there is more. A moderation queue that needs a second page
  needs more reviewers, not a pager.
- **A name finding's sentence depends on who reads it.** "A name from your
  organisation" is true only for the publisher. A reviewer reads "the
  publisher's organisation" with the name; a reader of a listing reads it
  without the name, which the listing's read never carries
  (`findingSentenceKey`, four more catalogue keys).
- **The shared toolbar takes its stacking class from its caller.**
  `scripts/lint-layers.mjs` allows no new literal z-index and its allowlist
  only shrinks. The App Store's toolbar keeps the literal its allowlisted file
  already had, so its markup is unchanged; the Agent Store passes a layer of
  the scale, and its card's own controls sit on the scale too.
- **The store's audience strip is labelled "Who it is for"**, not "Who
  published": its options are audiences, not publishers.
- **A schedule's timing is said in words** in step 1, through
  `describeRepeatingSchedule`, never as its cron expression.
- **Two icon names were added to `@nessie/screen-bar`** (`agentStore`,
  `shieldCheck`), because every name in the admin's icon registry must be one
  a native bar can draw. Their Material glyph names (`store`,
  `verified-user`) are in the shipped glyph map, which
  `mobile/src/lib/screen-bar-icons.test.ts` holds every name to; neither has
  been looked at on a device.
- **A public version waiting for its reviewer says so.** The hero's mark
  followed the audience alone, so a submission's preview read "Public ·
  Reviewed" before anybody had read it. A listing read in full says
  "Reviewed" only when its checks carry a review date (`listingDetailTrust`).

### Wave 1a — tables (`agent-store/w1a-tables`, `e76e5a149`, `fa06009cd`)

The tables are integrated into the feature branch; final feature delivery is
subject to the verification checklist above.

- **Refusals carry `statusCode`, one per code**, like the package's other coded
  errors, and map through `sendApiError`.
- **An agent the caller cannot reach answers `AGENT_NOT_FOUND`**, the 404
  `/api/agents/:agentId` itself gives; the contract has no store code for it.
  Open: add one to the contract, or keep the house code.
- **Both authority functions take the Documents-home read as a dependency**
  (`AgentStoreAuthorityDeps.canReadAgentDocumentsHome`), because that check
  lives in the API.
- **An install's foreign keys are deferred, not immediate.** Deleting an
  organisation that added its own listing passed or failed on the order two
  cascades fired. History is still protected at commit; a publishing
  organisation cannot be deleted while another organisation holds an install.
- **Publish authority checks reachability before publishability**, so a
  built-in agent answers 404 there and its `built_in` reason comes from the
  publication read.
- **Item CHECKs are "exactly"**: a document carries a role and a memory a kind.
- **A `## ` line inside a block is escaped, not refused**, and the parsers
  enforce the checklist writer's own limits.
- **Not built, for 1b to settle:** the install row has no "how many were filed"
  column (count thoughts by `metadata.store.itemId` instead, or add one);
  "one published version per listing" is held by the pointer alone, so
  publishing must supersede before it publishes; search must use the same
  dictionaries as the trigger, as `app-search.ts` does.

### Install learning and provenance

- **The installer’s learned-memory choice is durable.** The install adds an
  `includeLearned` boolean (default false for earlier installs). Its About
  origin counts zero offered memories when the installer declined them. An
  explicit retry may only file the selected group, as its original installer
  on their own agent in the selected team.
- **Seed identity includes the published item.** Capture keeps two identical
  texts distinct when they came from two publication items; a partial unique
  index prevents concurrent retries from filing the same installed item twice.
  Retired seeds remain counted as filed and are never resurrected by retry.
- **Core provisioning accepts origin and trust.** Store installs stamp both
  canonical instruction documents as `import` / `unverified_import`; existing
  callers keep the provisioner’s existing defaults.
- **Removal and publication serialize on the listing.** Publish recomputes the
  removal review requirement under its row lock, so a concurrent moderator
  removal cannot be bypassed with an earlier authority snapshot.

### Service-owned audit

Store mutations write their audit entries through `writeAuditEntryInTransaction`
inside the same transaction as the state change. This replaces the original
route-owned audit plan: direct service callers must produce the same trail,
and an audit write failure must not leave an unaudited publication. Audit
metadata contains identifiers, audiences, counts and digests, never item text.

### Public metadata is checked text

- **Item titles are derived from prepared text.** A document's source heading
  joins its body before rewriting; each rewritten or edited item's public
  label comes from its prepared first nonempty line. The two canonical file
  names remain fixed. No original memory, checklist or schedule label bypasses
  the checked text.
- **Folders preserve hierarchy through neutral labels.** Source folder paths
  are mapped to `Folder 1`, `Folder 2`, etc. within the publication, preserving
  common parents without publishing their original names. This deliberately
  replaces the plan's original folder names, which were outside the scan.
- **Public change notes join the listing item's checked text.** Changing one
  rechecks the item just like changing its summary. Stable listing addresses
  use an opaque random slug; repairing a listing name cannot leave its old
  private name in a public URL.
- **Pictures use a neutral filename.** The publication attachment, catalogue
  download and installed copy carry `agent-picture`, including signed URL
  download responses, so Content-Disposition does not expose the source name.

- **Configuration declarations join the listing's checked text.** Every string in the complete
  portable configuration is rendered literally below its words, so app names and keys,
  model display names, tool labels and all other strings cross the same
  structural and model checks. Every listing edit regenerates that section
  from the stored immutable configuration. Findings refer to the exact text
  the item viewer reads. A blocked declaration must be corrected at its source
  and prepared as a new draft; the current publish form does not edit it.

### Install failure cleanup

The existing knowledge and file writers commit through their own provider
transactions. MVP installation therefore performs bounded compensation rather
than the planned single final transaction: a request failure hard-removes only
the new agent's Documents homes/pages, new private home and agent together,
then deletes every tracked staged attachment, including one stored before a
page writer fails. It never detaches a Documents home into orphan team content.
The original failure and any cleanup failure are both preserved. A process
crash can still interrupt setup before compensation; installation is not claimed
atomic. Supporting an outer transaction across those provider writes is deferred.

- **Portable app choices are the complete app offer.** Ordinary builtin
  defaults remain the normal new-agent baseline; a carried builtin wish left
  unticked is switched off. A selected connected app enables only its declared
  stable tool ids in the installing registry, with destination-only operations
  and unrelated default-on apps explicitly disabled. Protected allow-mode
  operations remain absent until granted separately through Access.
