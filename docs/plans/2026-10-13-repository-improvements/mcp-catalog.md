# MCP catalog: extend ownership, provenance and review evidence

**Status:** research baseline superseded by the authorized
[public-catalog implementation](public-catalog-implementation.md) and its
[operating contract](../../standards/mcp-public-catalog.md). This investigation
itself performed no import or runtime change; the later catalog implementation
is tracked separately. The other three research tracks remain proposals.
**Checked:** 13 October 2026. **Inspected Nessie base:**
`fb6054de995d28ada3bb2265acb3961d95315cd0`.

## Decision and answer to the original question

**Apps already serves Nessie's stored catalog.** `/admin/apps` reads `/api/apps`,
which queries Prisma `McpCatalogEntry` records. The official MCP Registry is
imported into those records; browsing Apps does not fetch its live listings.
There is also a **different live-search path**, `/api/mcp/library`, which combines
a source-controlled curated list with an on-demand official Registry request.
Importing a library result creates a local catalog entry. Conflating these two
paths explains the earlier uncertainty about importing versus reading a feed.

Recommend extending this existing catalog, starting with reliable refresh and
explicit review evidence, then adding a second discovery source. Do not build
another app database, replace the Apps surface, or introduce a workflow platform
for this bounded ingestion job.

The user's public source repository remains **unidentified**. Searches of the
Apps path, importer, seeds, curated library and catalog documentation found the
official Registry, local TypeScript definitions and per-server repository links;
they did not identify a user-owned external catalog feed. This is an unresolved
input, not proof that the repository does not exist. Obtain its URL and intended
role before proposing its adapter or moving its editorial authority.

This trace establishes behavior at the inspected commit. It does not establish
the deployed SHA, production row counts, last successful sync, environment
overrides, or whether that public repository fed historical/manual imports.
Historical documentation's approximately 5,500-app figures are not a measured
current inventory. No production database or live Nessie server was inspected.

## What exists, with code evidence

| Layer | Inspected implementation and implication |
| --- | --- |
| Home and reads | [AppsPage](../../../admin/src/pages/AppsPage.tsx) and [Apps hooks](../../../admin/src/facades/apps/hooks.ts) call `/api/apps`; [routes](../../../api/src/routes/apps.ts) delegate to [app-store-list](../../../packages/mcp-manage/src/apps/app-store-list.ts), [visibility](../../../packages/mcp-manage/src/apps/app-store-visibility.ts) and [presenter](../../../packages/mcp-manage/src/apps/app-presenter.ts). Listings, ranking and counts belong to Postgres; the presenter excludes configuration, endpoints and credential references. |
| Persistent owner | [Prisma schema](../../../api/prisma/schema.prisma) has `McpCatalogEntry`, immutable public `slug`, nullable globally unique `registryName` enforced by a partial index, `registryVersion`, normalized `upstream`, timestamps, editorial fields, moderation and trust. It also has `McpRegistrySyncRun`. This is already the owned catalog. |
| Ingest | [registry-client](../../../packages/mcp-manage/src/registry/registry-client.ts) pages `/v0/servers` using pinned `safeFetch`, 100 records/page, at most 200 pages/20,000 records, 8 MiB/page and request timeout. [schema](../../../packages/mcp-manage/src/registry/registry-schema.ts) normalizes selected fields; it does not retain arbitrary raw payloads or package metadata. [mapper](../../../packages/mcp-manage/src/registry/registry-mapper.ts) accepts latest, active records with HTTP/SSE remotes, choosing one remote with HTTP preferred. |
| Reconciliation | [registry-import](../../../packages/mcp-manage/src/registry/registry-import.ts) matches `registryName`, then may adopt one instance-global, public, published row lacking a registry name by normalized endpoint. Organization-owned entries are not adopted. A shared endpoint alone is insufficient evidence for general cross-catalog identity. |
| Existing overrides | [registry-merge](../../../packages/mcp-manage/src/registry/registry-merge.ts) compares each current field with a re-mapping of the previous normalized snapshot. Empty/default fields or unchanged importer-owned values can refresh; differing values are preserved. Slug/name remain stable and moderation is handled separately. This is useful existing protection, but a deliberate override equal to the previous source value, or an intentional empty value, cannot be represented reliably; changing mapper rules also changes inferred ownership. |
| Automation | [worker sweep](../../../worker/src/control/registry-sync-sweep.ts) uses a session advisory lock and defaults to a six-hour interval; [worker-sweeps](../../../worker/src/worker-sweeps.ts) checks every 30 minutes, without a startup kick. Environment variables can change these values. The 30-minute stale-run window permits recovery after a dead process. [manual API](../../../api/src/routes/apps-registry.ts) and [CLI](../../../api/src/db/sync-registry-cli.ts) already exist. No new external scheduler is needed. |
| Seeds and live library | [seed-connectors](../../../api/src/db/seed-connectors.ts) supplies deterministic built-in/remote entries; [seed-apps](../../../api/src/db/seed-apps.ts) enriches selected rows and assigns curated metadata/trust. [library](../../../packages/mcp-manage/src/library.ts) separately contains `CURATED_MCP_LIBRARY` and live registry search; [library routes](../../../api/src/routes/mcp/library.ts) expose search/import. These are local code, not a verified user-owned public feed. |
| Publication | [mcp-catalog-review](../../../packages/mcp-manage/src/mcp-catalog-review.ts) handles submission, approval/rejection, reviewer and time. Instance super-admin approval writes `moderationState: approved`; it does not write `trustLevel: verified` or record a tested version/configuration. The [App Store standard](../../standards/app-store.md) requires reuse of this single catalog and existing connection machinery. |

### Specific gaps worth fixing before increasing volume

1. **Completion is not completeness.** A page/record cap or repeating cursor ends
   iteration normally. The run records `completedAt` without a distinct complete
   snapshot outcome. Network failures also receive `completedAt` plus `error`,
   while the cadence gate reads only start/completion times. A failed run can
   therefore postpone the next attempt for the ordinary interval. Counters and
   bounded failure samples exist; durable cursor/checkpoint and success-watermark
   semantics do not appear in this path.
2. **Upstream withdrawal does not reconcile existing rows.** The mapper skips
   deprecated/deleted/non-latest records before upsert. There is no missing-record
   retirement pass. An already-listed row is not withdrawn merely because a later
   source record is deprecated. Automatic promotion is deliberately one-way.
3. **One source/version/remote wins today.** A single `registryName`, latest
   `registryVersion`, one normalized snapshot and one selected endpoint cannot
   express independent packages/components, multiple providers' claims, variant
   tests, source renames or historical approvals.
4. **Listing quality is not test evidence.** Automatic `curated` promotion depends
   on metadata/HTTPS/safety gates or a source-controlled home suggestion. It does
   not run MCP compatibility tests. Existing connection probes and capability
   review answer different questions and must not be relabeled as catalog audit.
5. **Every entry point must agree.** The manual sync route currently uses
   `requireOrgAdmin`, despite writing instance-global data. The scheduled path
   owns the advisory lock, whereas manual API/CLI entry points call `syncRegistry`
   directly. Phase 1 should unify dispatch/admission and audit intended authority,
   rather than adding another process-local lock or making a new source callable
   by every organization administrator.

These are code findings, not reproduced production incidents.

## Source comparison and freshness evidence

External sources below were read on the checked date. Their metadata is untrusted
input; none supplies Nessie approval. No numerical coverage or overlap claim is
made: no snapshot join against the actual Nessie database was performed.

| Source | Format, useful coverage, freshness | Rights and proposed role |
| --- | --- | --- |
| Existing Nessie seeds/curation | Typed local definitions, fixed IDs and product-owned associations; known install behavior and editorial presentation. Official Registry is already the bulk upstream. The user's separate public feed is unresolved. | Preserve these decisions and identities. Confirm that feed's owner, license, revision and intended precedence; do not silently replace it. |
| [Official MCP Registry](https://modelcontextprotocol.io/registry/registry-aggregators) | Structured versioned REST API, cursor pagination and `updated_since`; publisher namespace and packages/remotes are better identity inputs than names scraped from prose. Current docs specify `/v0.1`; Nessie uses `/v0`. | [Registry terms](https://modelcontextprotocol.io/registry/terms-of-service) dedicate submitted registry data to CC0, excluding referenced packages, and prohibit misleading endorsement. Retain as primary structured upstream. No API incompatibility was reproduced: validate current fixtures and a read-only contract sample before choosing an API-version migration. |
| [punkpeye/awesome-mcp-servers](https://raw.githubusercontent.com/punkpeye/awesome-mcp-servers/main/README.md) | Markdown categorized links, language/platform symbols and linked badges. The current README focuses on GitHub implementations users run themselves and points hosted-server discovery to a separate remote directory. Latest GitHub API commit observed: [cc7f1f42](https://github.com/punkpeye/awesome-mcp-servers/commit/cc7f1f42c3fa8ced6fd5c0e02ea366ef7ed8cf1b), 9 October 2026. | [MIT](https://raw.githubusercontent.com/punkpeye/awesome-mcp-servers/main/LICENSE); preserve notice for substantial copied material. Useful discovery candidates, often outside the current remote importer's installable coverage. Do not treat cloud-service symbols as proof of a hosted MCP endpoint. |
| [PulseMCP](https://www.pulsemcp.com/api) | Maintained partner offering combines official Registry, submissions and crawler/manual curation, adding compatibility/popularity/security metadata. [API docs](https://www.pulsemcp.com/api/docs/v0.1) expose versioned JSON, cursor/incremental reads, API-key/tenant authentication and a daily ETL recommendation. | Public site and [terms](https://www.pulsemcp.com/terms-of-service) are not an open-data grant for its proprietary enrichment. Obtain partner redistribution/caching/retention terms and price. Optional structured enrichment after measured value; do not scrape around access requirements. Official-registry-derived overlap is inherent, but its size is unmeasured. |
| [wong2/awesome-mcp-servers](https://github.com/wong2/awesome-mcp-servers) | Markdown reference/vendor/community links, with submissions directed to its website. Latest GitHub API commit observed: [39eb1d76](https://github.com/wong2/awesome-mcp-servers/commit/39eb1d76d76e562657f3c657266a504cea159e23), 13 July 2026. Less recent repository activity than punkpeye at this check; website freshness was not measured. | [MIT](https://raw.githubusercontent.com/wong2/awesome-mcp-servers/main/LICENSE). Low-cost comparison snapshot; defer a production adapter until it adds useful remote candidates beyond the first two sources. |

A commit timestamp measures repository maintenance, not verification of every
listed server. Official Registry timestamps measure publication/update; PulseMCP
documents that some enriched records may change without a version bump. Keep
observation time and payload digest even when a semantic version is unchanged.
The reference [MCP servers repository](https://github.com/modelcontextprotocol/servers)
is useful for component identity fixtures, not a complete production directory.
Its filesystem, memory and fetch components must not collapse into one app.

Before adopting a second feed, take bounded, revision-pinned snapshots and join
by structured identities. Report unique components, remote-installable additions,
exact matches, ambiguous candidates, unsupported packages and curator workload.
Manually adjudicate a stratified sample, including forks and monorepos. Do not
reuse the handover's README bullet counts as server counts or coverage evidence.

## Options and library fit

| Option | Benefit | Cost/tradeoff | Decision |
| --- | --- | --- | --- |
| Harden existing Registry only | Fastest improvement to freshness, truthful labels and recovery; no new upstream dependency | Does not broaden discovery beyond current source | First phase |
| Registry plus punkpeye staging | Open, inspectable additional candidates and provenance | Markdown drift; substantial package-only coverage; editorial matching effort | First multi-source pilot |
| Add PulseMCP enrichment | Structured metadata and compatibility information may reduce manual work | Commercial terms, cost, service dependency; evidence remains third-party | Conditional on pilot value and agreement |
| Run a separate registry product/workflow engine | Could serve external consumers or very large ingestion estates | Duplicate ownership and operational burden without demonstrated requirement | Reject for this scope |

Use current TypeScript, Zod, Prisma/Postgres, `safeFetch`, and worker sweep/locking
facilities. Refactor the current importer into source-adapter, observation and
reconciliation responsibilities before reusing it for another source. Keep the
API as validation/authorization/dispatch, not a second importer.

For Markdown, evaluate [remark-parse](https://raw.githubusercontent.com/remarkjs/remark/main/packages/remark-parse/readme.md)
with [mdast](https://github.com/syntax-tree/mdast) traversal. The
[lockfile](../../../pnpm-lock.yaml) already resolves remark-parse 11.0.0 and
mdast-util-from-markdown 2.0.3 transitively; declare a direct dependency where
used rather than relying on hoisting. Remark's [MIT license](https://raw.githubusercontent.com/remarkjs/remark/main/license)
permits this use with its notice. A syntax tree is a better fit than a regex over
bullet lines for nested links/badges; it does not solve server identity.
Avoid executing README commands or an upstream package
while parsing. OpenAPI-generated types are optional for schema drift checks;
runtime validation still belongs at the boundary. No graph database, vector
deduplicator or fuzzy auto-merge is justified initially.

## Proposed data contract: one catalog, several evidence records

Keep `McpCatalogEntry.id` and `slug` as the durable app identity and every existing
connection foreign key. Add narrowly owned side records, not another app table.
Names below are proposed, not existing models.

| Record | Responsibility and minimum identity |
| --- | --- |
| `CatalogSourceObservation` | Source key + native record key + source revision/version + payload digest; fetched/first-seen/last-seen times, source lifecycle, source URL and bounded original evidence. Links to one catalog entry after reconciliation or remains an unresolved candidate. Store source license/attribution and adapter version. Redact forbidden credentials from hostile payloads; retain digest and redaction reason. |
| `CatalogArtifactRevision` | Catalog entry + distribution/component identity + immutable revision/configuration digest. Package identity is registry ecosystem + package identifier + exact version/digest + component path; repository identity is stable host repository ID + component/package selector + commit, with current URL recorded separately. Remote identity includes operator/provider, transport, exact normalized endpoint/template and required configuration, not merely a hostname. |
| `CatalogReviewEvidence` | Exact artifact/configuration target, Nessie client/build and test-suite version, environment, timestamp, individual outcomes, redacted artifact references, expiry/invalidation reason and reviewing UOA subject/reference. Approval references evidence IDs and policy version; no copied reviewer email/name/avatar or parallel identity store. |
| Explicit field ownership | On existing editorial fields, record imported source versus Nessie override, including deliberately empty values and reset-to-source actions. Persist the actual previous mapped values/mapper version for migration; do not infer all history by rerunning today's mapper. |

Matching rules:

- Same source-native ID/revision updates that source observation. A namespace
  rename creates a reviewed alias relationship; keep old links and source IDs.
- Stable repository ID survives a URL rename, but a transfer is an ownership
  event requiring review. Same repo with different package/path is different
  component identity. Forks remain distinct even if their name or code matches.
- A package registry identity plus exact component can corroborate two listings.
  Repository URL alone, display name, popularity and description similarity only
  propose candidates. Endpoint equality alone also proposes a match when service
  operator/component evidence is missing; shared gateways can host many products.
- Preserve query/path/transport distinctions that select different services;
  never normalize away auth-sensitive configuration. Do not include actual
  credentials in identity. Two hosted operators wrapping the same code are
  distinct deployment variants with separate evidence.
- Multiple transport variants can belong to the same app while retaining their
  own tested configurations. A logical component may have remote and package
  variants; package discovery does not add an installation capability to Nessie.
- Human decisions record aliases, merge/split rationale, old IDs and provenance.
  Do not repoint existing accounts automatically. Correct mistaken matches by
  moving observation associations, preserving connection ownership and history.
- Natural-language classification or suggested matches can use a model with
  recorded evidence, but cannot approve or merge. Never introduce intent/meaning
  keyword heuristics; deterministic parsing is limited to structural facts.

## Refresh, withdrawal and override preservation

Retain the current six-hour Registry cadence initially, with source-specific
watermarks and bounded exponential retry/jitter after retryable failures. A
punctual tick does not mean a complete refresh. Route API, CLI and worker through
one source-scoped coordinator/lock, with durable run state. Distinguish completed,
partial, failed, cancelled and truncated outcomes; persist page progress and
counts. Advance a success watermark only after a complete admitted batch.

After confirming `/v0.1` support, use `updated_since` with an overlap window and
idempotent source revisions; run a bounded full reconciliation periodically.
Stage oversized traversals across continuations instead of silently blessing a
cap as complete. A source with invalid schema or repeated cursor keeps its last
good catalog state and exposes actionable failure to the operator. Honor 429/
Retry-After and source-specific budgets. Readme feeds can use conditional reads
and immutable commit snapshots, initially daily; do not poll them every member
page load. PulseMCP cadence must follow the partner contract if selected.

Explicit deprecated/deleted status is evidence even when the version is not the
selected latest version. Record it before installability filtering. A deletion
or security withdrawal should quarantine new connection offers and queue review;
deprecation should mark retirement/replacement according to agreed policy.
Preserve source history and installed account records. Ordinary disappearance
only becomes a missing-source observation after a **complete** full traversal,
never after an incremental or failed run. Proposed default: require two complete
misses at least 24 hours apart before review; do not silently delete the app.

One source withdrawing a listing does not erase corroborating sources. Preserve
the conflict for a reviewer; security deletion is not outvoted by directory
popularity. An unavailable endpoint, expired test and upstream deletion are
different facts. Existing installed connections follow a separately agreed
security response; ordinary retirement must not destroy their credentials or
cancel live work. Never hand-edit/cancel a stuck sync to hide its failure.

Treat identity, endpoint, auth scopes, package digest, tool schema and execution
permissions as material changes. They invalidate applicability of approval to the
new revision, retain historical approval of the old revision and queue review.
Description/icon changes normally update provenance without rerunning every
compatibility test. An upstream change cannot overwrite explicit Nessie copy,
locks, approval, rejection or block decisions. Seed enrichment must follow the
same ownership rule so a later seed does not undo a curator's work.

## Trust labels and the person's path

Today [app-trust](../../../admin/src/components/features/apps/app-trust.ts) and
[English copy](../../../admin/src/i18n/locales/en-GB/apps.json) distinguish:

- `nessie`: built and reviewed by Nessie;
- `verified`: reviewed by Nessie and confirmed with its publisher;
- `community`: community-published and not reviewed by Nessie;
- `unknown` and `blocked`: separate fallback/moderation states.

The importer always assigns community trust. Seed listings explicitly assign
Nessie/verified trust to selected entries. `curated` and `approved` are publication
states, not equivalent trust badges. The schema records only the current review
fields, not a version/configuration evidence ledger. Do not backfill invented
test runs from these existing flags.

Keep publisher provenance separate from two proposed evidence statements:
**Tested with Nessie** means named checks actually passed for the displayed
revision/configuration; **Approved by Nessie** means an authorized Nessie reviewer
made a recorded decision under a named policy. Neither claims security in all
environments. An organization administrator's own decision must say **Approved
for your organization**, not speak for Nessie. Final wording and authority are
user decisions; retain existing badge semantics until a deliberate migration.

**Owning member surface:** the existing app detail About/Connect area. **Doorways:**
existing All apps card, integration page and in-conversation app connection card
lead to the same detail. A concise evidence statement helps decide whether to
connect; details show date, applicable configuration and failed/expired coverage.
Avoid adding several new chips to every shelf card or exposing sync telemetry
to members. Credentials and tenant-specific endpoints remain presenter-private.

**Owning curator surface:** a catalog-review section of the existing Admin Apps
and connections home, visible only to the relevant authority. **Doorways:** a
review-needed action on app Manage and an actionable queue link from that home.
Reuse the app detail for a selected review and preserve its slug. Current
[AppManageTab](../../../admin/src/components/features/apps/AppManageTab.tsx)
reviews discovered connection capabilities and locks; it is not already a
version-evidence catalog review UI. Governance APIs alone do not satisfy reachability.

Follow the [UI design skill](../../../skills/ui-design/SKILL.md), shared catalogue
components, `TabBar`, URL-state tabs and [navigation framework](../../navigation/overview.md).
If screen-bar descriptors change, follow the [native contract](../../navigation/native-shell.md).
Keep first-time/returning states, Back/deep links and 390 px layout in the plan.
Connections, counts, agents and private test results stay inside selected-team
entitlements. Public source metadata does not confer access to another team's
accounts. Review actors use existing UOA identity/membership authority through
stable references, never a new durable identity/profile store.

## Delivery phases, file ownership and effort

Effort is engineering days for one experienced engineer, including focused tests,
documentation and review, excluding vendor negotiation, waiting for credentials,
CI queues and independent security certification. These are planning ranges,
not implementation commitments.

| Phase | Concrete work and likely files | Estimate and exit decision |
| --- | --- | --- |
| 0: baseline | Read-only deployment/source inventory; pin fixtures; join snapshot sample; record current Apps/trust behavior. Existing `registry-*.test.ts`, `worker/test/registry-sync-sweep.test.ts`, `worker/test/db/registry-sync-lock.test.ts`; shared workflow-evaluation result contract. | 2–3 days. Confirm source URL, authoritative actors, actual gap and baseline. |
| 1: minimum useful improvement | Extend `registry-client.ts`, `registry-import.ts`, `registry-sync-sweep.ts`, `apps-registry.ts`, CLI and Prisma sync-run fields for complete/partial outcomes, retry watermark and common coordination. Process explicit withdrawals without destructive deletion. Add an actionable operator status/review doorway using existing Apps home. Update App Store/MCP standards and focused fixture checks. | 5–8 days. Ship independently with existing source only; no new “tested” badge. |
| 2: provenance and second-source pilot | New bounded observation/reconciliation modules under `packages/mcp-manage/src/registry/`; additive Prisma migration; explicit ownership; stable alias mapping. Add revision-pinned punkpeye Markdown adapter as staging-only. Update seeds and existing merge to respect ownership. | 6–10 days. Admit publication only when identity/override gates pass and incremental remote coverage justifies ongoing curation. |
| 3: evidence and curation | Add artifact/review evidence models and services; extend existing review authorization and app presenter/schema; app About/Manage and curator queue, translations and local headless journeys. Isolated fixture-based MCP compatibility runner; scoped real-provider checks only where authorized and configured. | 7–12 days. New evidence wording is truthful and reachable; updates invalidate only applicable evidence. |
| Optional enrichment | PulseMCP adapter and contract-specific metadata, or the identified user-owned source adapter; provider terms and fixtures first. | 2–5 days per structured source, after access; public export/subregistry and local package execution separately scoped. |

Phases 0–3 total **20–33 engineering days**; Phase 0+1 alone is **7–11** and is the
recommended initial decision. Do not commit to all phases merely to fix refresh
correctness. Schema names/files for new models must be settled during design;
do not modify existing migration history. Follow [build/release](../../standards/build-and-release.md)
for additive migrations and [testing](../../standards/testing.md) for scoped runs.

The [workflow/evaluation track](reliable-workflows-and-evaluation.md) owns the
common run IDs, redaction, artifact
retention, latency/cost fields and replay format. Catalog owns source/schema,
identity, lifecycle, authorization and compatibility cases. Agree the small
result envelope in Phase 0; this need not wait for a replacement workflow engine
or every tracing feature. Retrieval can reuse provenance IDs later but is not a
prerequisite. Memory/model-routing changes are not prerequisites.

## Acceptance gates and evaluation cases

Targets below are proposed release criteria, not measured results.

1. A fixed replay includes duplicate names, monorepo components, forks, repo and
   namespace renames, shared endpoints, package/remote variants, source conflict,
   intentional empty overrides and mapper upgrades. **Zero false auto-merges**
   and **zero lost overrides/locks/review decisions** on every labeled case.
   Replay/concurrent runs create no additional entries or evidence revisions.
2. Restart between pages and inject 429, timeout, malformed records, repeated
   cursor and truncation. Every run has an explicit outcome, counters and durable
   progress; partial runs never advance success watermarks or retire missing
   records. Worker/manual/CLI concurrency permits one active run per source.
   Healthy Registry refresh age meets the configured six-hour cadence plus its
   30-minute polling allowance and bounded run time.
3. Deleted/deprecated revisions, two complete misses and source reappearance
   produce the agreed review state, retain all installed account references and
   recover through ordinary future runs. A material endpoint/scope/version change
   cannot inherit applicable approval without evidence.
4. Every tested/approved statement resolves to exact version or observed remote
   digest, configuration, suite/build, time and decision. Historical seed badges
   never generate synthetic test evidence. Passing initialization/tool discovery
   is labeled as that limited check; it is not a claim that all tools work.
5. Compatibility tests include handshake, tools/resources/prompts discovery,
   schema validity, bounded read-only fixture calls, OAuth rejection/recovery,
   capability changes and credential redaction. No automatic execution of
   arbitrary newly discovered packages or destructive live tools.
6. Two organizations with two teams each, members/admins/super-admin and private
   accounts prove correct catalog access, selected-team counts, review authority
   and absence of endpoint/credential leakage in member responses. Organization
   approval never becomes an instance-wide Nessie endorsement.
7. Local headless Playwright proves card → detail → evidence, curator home →
   review → decision, changed revision → review-needed doorway, Back/reload and
   first-time/returning states at 1280/390 px. Capture and inspect screenshots;
   reuse [existing Apps comparison fixture](../../../admin/e2e/agent-store/run-apps.mjs)
   and relevant connection flows. Browser/UI tests stay out of CI; shared shelf
   changes require both Apps and Agent Store verification.
8. Phase 2's sample report shows incremental **installable** additions and
   curator minutes per accepted app. Proposed stop rule: if a second feed adds
   fewer than five useful remote apps in a 100-candidate adjudicated pilot, or
   needs over 15 median curator minutes per accepted app, reconsider its adapter
   before enabling recurring ingestion. Adjust this business threshold with the
   user rather than presenting raw catalog growth as success.

Implementation tests run through Turbo with an exported dedicated migrated
`DATABASE_URL`, using Maxis/Fedora per repository routing and current load. No
portable build, native build or UI suite was run for this planning-only change.

## Migration, rollback and unresolved decisions

Backfill observation links from existing `registryName`/`upstream` while keeping
catalog IDs, slugs, account references and locks unchanged. Mark unknown provenance
and legacy review evidence honestly; do not infer a missing version or reviewer.
Treat uncertain field ownership as Nessie-owned until reviewed. Produce a dry-run
collision/ownership report, retain an export of before/after associations and
roll out observation writes before switching reads. Keep one reconciler as the
only catalog writer during cutover; duplicate reconcilers are not a rollback plan.

Per-source admission flags and an evidence-read flag allow rollback to the last
good projection without dropping additive history. A rollback must preserve any
new quarantine/security decisions and curator edits; old code must not restore
blocked offers. For mistaken matching, restore recorded observation associations
transactionally and keep app IDs/accounts intact. Never reverse-migrate by
deleting evidence, reset a live queue, or discard source history to look healthy.

The user should decide: the missing public-repository URL and authority; whether
the first outcome is broader discovery or a smaller reviewed remote shelf; who
may issue a Nessie-wide endorsement; the exact test/approval wording and expiry;
whether upstream security deletion only stops new connections or also restricts
existing use; acceptable curator workload; and whether commercial enrichment is
worth negotiating. Local package execution and publishing a public Nessie
subregistry are separate product decisions, not implied by catalog ingestion.

## Research verification limits

Inspected the listed code, seeds, schema, controls and tests without executing
them; checked current primary source documentation/licenses and two GitHub commit
timestamps. Checked existing local Markdown targets and `git diff --check` for
this file; the sibling workflow proposal link awaits branch integration.
No production access, catalog export, installation benchmark, statistical overlap
measurement, real-provider MCP test or runtime API compatibility test occurred.
This proposal changes documentation only.
