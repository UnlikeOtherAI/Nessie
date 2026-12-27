# Platform skills

Home: **Admin → Advanced → Skills** (`/admin/advanced/skills`), shared Documents folder browser/Markdown editor/reader/version history. Browser journeys: [browser guide](../testing/platform-skills-ui.md).

## Authority and storage

- Platform superusers only manage/browse drafts & history (org owner/admin = none). `/api/v1/agents/platform-skills` checks live platform entitlement (rechecked in mutation txn); writes audit w/ actor ref (no duplicate identity/profile).
- `PlatformSkill` (docs/versions/releases/audit) = platform scope; tenant `KnowledgeSpace` keeps org/project boundary (no search leakage/fake tenant). Shared primitives/UI, separate access rules.
- Categories (stable IDs/slugs, editable names, order, optimistic revs): old name links resolve by exact label (new use IDs); rename keeps release names; archive needs empty category or destination for all skills. Search/category/publication filters, URL cursors, bounded catalogue table.
- Bundle: root `SKILL.md`, folders (no body), Markdown refs, metadata. Optimistic revs reject stale edits; bundle lock serializes publish vs edits. Max 8 path segments incl. filename. Archiving folder withdraws all descendants (incl. same-save move/rename).

## Publication and reads

- Each document has one working copy, enforced by a partial unique index. The same editor updates that copy under the bundle lock and current page revision. A different editor or an explicit restore preserves the previous text in history. Released versions stay immutable after withdrawal. The migration preserves existing history and marks only an unsealed head as a draft.
- The paired approvals section lets a current platform superuser with selected-team Admin access read, edit, check and explicitly publish a reviewed bundle. Read `nessie_platform_skill_get` again after saving, checking and publishing. Compare the returned release ID to the live one and verify the intended document IDs. A pending edit never changes an agent's pinned release. An unresolved check can only be considered in the existing person-facing Admin flow.
- Save = draft revision. **Check content** queues attributed durable review of raw docs + discovery/source metadata. Publishing checks the exact digest in a locked transaction and requires a passing check or the approval exception below. Metadata, path, reference and restored-version edits require another check. A pending or failed check never replaces a publication. Legacy releases stay unchecked (pending audit); new seeds/imports unpublished. Checked and approved releases revalidate on every read and on provider calls and resume. Human provenance = separate source/license footer (never in Markdown/receipts).
- Publish snapshots metadata + exact doc versions (running agents keep pinned release). Unpublish revokes earlier releases too (republish never revives IDs). Archived docs unreadable from old release. History restore creates new version.

### Publishing on a superuser's approval

- A superuser who has read the text can turn on **Approve this version for Nessie** after a finished check returns **uncertain** or **unavailable**. Approval binds the exact digest and is cleared on edit.
- Any **blocked** or **oversized** result for the digest prevents publishing. `requireApprovedCatalogContentReview` reruns structural checks at publication and on read.
- The release retains the check used to publish and shows as approved for Nessie. The audit log records `skill.published_on_approval`. When a check cannot finish, look for the cause in the worker's `[catalog-content-review]` log before editing the skill.

### A skill fits one content check

- Bundle + question in 1 request <=24,000 bytes (`DECISION_QUESTION_MAX_BYTES`); larger = **oversized** (final: cannot publish, dependent agent cannot be hired). Editor allows 200 docs × 200,000 chars w/o warning.
- Target ~20,000 bytes Markdown/skill (question + name/desc/category ≈2,500 bytes + JSON escaping). Split larger guidance into index + sibling skills (`sales-director` index + 10 `sales-director-…` skills, 38 pages; links cannot leave bundle). Archived pages excluded. Seed check: `api/test/platform-skill-seed-content-check.test.ts`.
- Safe built-ins `skills_list`/`skill_read`: published only, tool-policy gated. Catalogue = bounded metadata (no bodies); model judges relevance (no keyword classifier).
- `skill_read` defaults `SKILL.md`; paginate via release ID + version ID + next offset (linked ref keeps release ID, gets own version ID). Tool paths literal/unencoded, bundle-relative; local Markdown hrefs decoded once pre-validation (relative to containing doc). Traversal, cross-bundle, absolute paths, reserved chars invalid. External citations never fetched via reader.
- Output: complete JSON receipt header + blank line + raw Markdown chunk. Optional ref inventory <=8 targets (listed/available counts). Catalogue JSON budget 28,000 chars (resumes at last entry). 6 fields only: skill ID, slug, release name, description, category, release ID. Smaller prompt-index keeps whole entries (0 fit→truncated + preserves cursor).
- Query = literal substring of release name + description (empty != no guide; candidate pages bounded pre-filter so empty page may continue). Metadata reports query mode, returned/scanned counts, exhausted/budget-truncated flags; empty literal search gives recovery descriptor clearing query in same category. Missing frozen release binding never falls back to current published.
- Receipts: `platform_skill_release` (exposed 6-field metadata; rechecks pub/withdrawal/review/6 fields at provider-call/resume + worker live policy/admitted release; discovery only) vs `platform_skill_version` (body read / always-loaded root; linked page only when read; consumed-source check at provider-call/resume). Skills grant no perms, never override higher instructions/user request.
- Agent Skills tab (beside Instructions & Access): published catalogue/reader only. Two switches/row saving immediately (1 optimistic rev at a time via patch queue): “Fin can use this” + (when on) “Read it at the start of every task”. Stored: all-published (default, off = `excluded`) or selected-only allowlist (no mode UI; matching inherited state saves no choice, so re-enabling Unslop restores default). Defaults marked “Added by Nessie”; built-ins read-only. Refused press reverts + explains; live team/read/edit auth rechecked in mutation txn.
- Agent Skills routes use `resolveOriginalActorEntitlements` (never rebuild UOA read from session fields→bogus 404). Refusal/other team = `404`; unavailable = `503 UOA_AUTHORIZATION_UNAVAILABLE`. Error keeps agent page, offers 1 Retry (policy/catalogue/categories).
- Single policy resolver governs list/guessed IDs/refs/continuation/receipts. Run admission freezes IDs/releases/always-loaded set pre-checkpoint recovery (later grants wait for next run; restrictions immediate). Always-loaded loads full `SKILL.md` only (linked pages via `skill_read`). Unavailable always-loaded blocks start (size never blocks); never overrides tool policy.
- Withdrawn formerly published inherited defaults stay visible (explicit exclusion unblocks); never-published draft defaults aren't required. Clones preserve choices. Portable Agent Store policies carry slugs (unresolved stay unavailable, never widen selected-only; unresolved negative slug denies later matching default until saved policy binds exclusion once). Delegation intersects recipient w/ parent admitted skills (parent restrictions suppress defaults; explicit Always loaded outside intersection blocks admission).
- Always-loaded roots: supplemental catalogue below platform/agent instructions (no provenance), carrying `skillId`, `releaseId`, `path`; w/ both `skills_list`+`skill_read`, also `pages` (<=50 linked paths) + prompt sentence (omitted on website chat/untrusted wake w/o `knowledge` tools). Budget: ¼ real model estimated input window (no fixed ceiling; linked pages excluded). Overflow→`loadAgentAlwaysSkills` returns `deferred`: w/ readers list `skillId`/`releaseId`/`readFirst: true`; w/o readers keep fitting + log dropped count. `skill_context_limit` never produced (legacy notice key kept). External MCP bridges bypass setup (tab notes unsupported, no edit controls).

## Run discovery context

- When both readers survive tool policy + capability scope, prompt gets thin catalogue page (same 6 fields, policy-aware reader; missing admission never opens unscoped catalogue; reviewed email-reply confinement gets neither index nor doorway).
- Index JSON budget: `min(8000 chars, 1/16 estimated input char window)`. Whole entries + pagination; if empty envelope won't fit, keep ordinary reader doorway only (separate from always-loaded ¼ budget).
- `platform_skill_release` binds exposed index/catalogue metadata; `platform_skill_version` binds read docs/roots. Source gate rechecks pub, review, policy, pins. Repo edits don't alter published releases.

## Shipped source material

- [Starter corpus](../platform-skills/README.md): Browser, Nessie navigation, Clients, Clients setup, authoring; deterministic generator compiles Markdown→API data (prod never reads `docs/`); `pnpm lint:platform-skills` rejects drift.
- DB reconciliation adds absent starter slugs only (never overwrites edits/republishes). Split/rewritten shipped skills require manual Admin → Skills update: (1) new slugs arrive as drafts; (2) replace `SKILL.md` on kept slug + archive moved pages (history kept); (3) Check content + publish each (`sales-director` legacy draft stays oversized until step 2).
- Import previews exact commit from `UnlikeOtherAI/nessie-skills`, creates missing slugs as unpublished (never executes repo code, tracks branch heads, overwrites retained slug, or auto-publishes). Full license/mod notices + commit kept as human provenance (in digest, excluded from model instructions).
- Category aliases preserve old name links; retired names reserved. Details dialog autosaves on change (name/desc blur, category select, approval switch; Close, no Save; new skill keeps **Write instructions**; Manage categories same). Approval binds content digest privately (dropped on edit; prior releases keep evidence). `unslop` import has inherited Always loaded default (effective once checked release published; existing slug keeps content/settings).

## Verification

Turbo `test:platform-skills` (runtime, knowledge, API, worker), dedicated migrated `DATABASE_URL`, concurrency 2, env per [testing](testing.md). Covers role denial, revision continuation, publication, ref boundaries, withdrawal, seed preservation, seeded size/structure scan, tool summaries, catalogue discovery, dispatch, compact prompt. UI journeys local headless only (no CI). Content-check needs Ledger cred + UOA identity signer (bearer-only cannot produce checked content).
