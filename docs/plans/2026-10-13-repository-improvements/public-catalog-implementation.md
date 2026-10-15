# Public Nessie MCP catalog: implementation contract

**Decision:** implementation is authorized for this catalog track. The user chose
the public repository **`UnlikeOtherAI/nessie-mcp-catalog`**, collection from
several public sources, automatic refresh, and two independent boolean flags:
`nessieApproved` and `madeByNessie`. This supersedes the pending decisions in the
[earlier catalog proposal](mcp-catalog.md), including its proposed in-product
curator screen and 20–33-day sequence. The other improvement tracks remain
proposals. This document itself changes no runtime or public data.

The implementation's current operating contract is
[public catalog](../../standards/mcp-public-catalog.md). The public source
[implementation PR](https://github.com/UnlikeOtherAI/nessie-mcp-catalog/pull/1)
is merged. The first full walk measured 43,035 Registry records and the resulting
artifact has 43,042 canonical components (51,470,635 bytes). The bounds below
were increased after the original capped walk correctly refused to publish a
partial catalog. All imported approval/authorship flags initially remain false.

**Checked:** 13 October 2026. Nessie implementation inspected at product base
`fb6054de995d28ada3bb2265acb3961d95315cd0`; planning branch base `0437a486f`.
GitHub source metadata and pinned files below were read afresh through GitHub's
REST API. Parent reports the new public repository has empty bootstrap main
commit `9451237`; all substantive work there goes through its first PR.

## First delivery and ownership

Deliver a working aggregate, not just a manifest of websites: selected inputs,
their sanitized snapshots and attribution, deterministic normalized observations,
canonical entries, editorial overrides, a published versioned artifact, scheduled
refresh, and Nessie ingestion plus visible flags. Include actual data from every
enabled source and measured parse/identity/installability counts in the first PR.
Public GitHub PRs are the curation workflow; the README links to contribution,
identity correction and approval instructions. There is no new curator app.

The public repository is the shared discovery and curation authority. Existing
Prisma `McpCatalogEntry` remains Nessie's operational projection, preserving IDs,
slugs, accounts, selected-team entitlements and installation policy. Both Apps
and the separate MCP Library consume that projection. Move the Library's public
remote curation into public editorial input; remove its live Registry lookup,
including the personal-assistant caller. Product-owned built-in implementations
and custom/private connectors keep their existing implementation/configuration
owners. They are not copied from customer databases into the public repository.

Success does not require approving any third-party server without evidence.
Ship real aggregate entries with both flags false unless an actual, applicable
review or authorship record supports a true value. Package-only and ambiguous
discoveries remain inspectable in the public repository; Nessie only offers
connectable supported remotes and existing built-ins. Do not execute downloaded
packages or claim that a discovered package is installable.

## Source selection with current primary evidence

Stars are a point-in-time source-selection signal, not an endorsement or a server
quality measurement. The following counts came from `GET /repos/{owner}/{repo}`;
dates are default-branch commit dates, not `updated_at` (which can move for stars).
All selected GitHub repositories were unarchived when checked. A search sorted
by stars for `awesome-mcp-servers in:name fork:false` informed the comparison;
this is a bounded shortlist, not a claim to rank every catalog on GitHub.

| Input and decision | Stars; latest default-branch commit | Exact first revision and reusable material |
| --- | --- | --- |
| **Official MCP Registry — primary structured source** | Registry implementation repo: **7,348**; 11 Oct 2026. Popularity does not determine authority. | Consume [`/v0.1/servers`](https://registry.modelcontextprotocol.io/v0.1/servers), retain response hashes and observation times rather than inventing a Git revision for API data. [Terms](https://modelcontextprotocol.io/registry/terms-of-service) dedicate registry data to CC0; referenced packages retain their licenses. |
| **punkpeye/awesome-mcp-servers — daily** | **96,281**; 9 Oct 2026 | [`cc7f1f42c3fa8ced6fd5c0e02ea366ef7ed8cf1b`](https://github.com/punkpeye/awesome-mcp-servers/commit/cc7f1f42c3fa8ced6fd5c0e02ea366ef7ed8cf1b), `README.md`; [MIT notice at this revision](https://github.com/punkpeye/awesome-mcp-servers/blob/cc7f1f42c3fa8ced6fd5c0e02ea366ef7ed8cf1b/LICENSE). Highest-starred general directory in the checked result; much coverage is local/package discovery. |
| **wong2/awesome-mcp-servers — weekly** | **4,359**; 13 Jul 2026 | [`39eb1d76d76e562657f3c657266a504cea159e23`](https://github.com/wong2/awesome-mcp-servers/commit/39eb1d76d76e562657f3c657266a504cea159e23), server sections of `README.md`; [MIT](https://github.com/wong2/awesome-mcp-servers/blob/39eb1d76d76e562657f3c657266a504cea159e23/LICENSE). High-star unarchived general list, but substantially less recent. README redirects submissions to its website; do not scrape that site's additional data. |
| **punkpeye/awesome-remote-mcp-servers — daily** | **1,159**; 9 Oct 2026 | [`325234c8091c265e059e3196965a6cb8a38f0d13`](https://github.com/punkpeye/awesome-remote-mcp-servers/commit/325234c8091c265e059e3196965a6cb8a38f0d13), `README.md`; [MIT](https://github.com/punkpeye/awesome-remote-mcp-servers/blob/325234c8091c265e059e3196965a6cb8a38f0d13/LICENSE). Explicit hosted endpoint listings; upstream's handshake claim stays an upstream claim. |
| **jaw9c/awesome-remote-mcp-servers — daily** | **1,143**; 24 Sep 2026 | [`bad1d9fc57875ea9062497fc0321e50f1ce1994e`](https://github.com/jaw9c/awesome-remote-mcp-servers/commit/bad1d9fc57875ea9062497fc0321e50f1ce1994e), server tables in `README.md`; [MIT](https://github.com/jaw9c/awesome-remote-mcp-servers/blob/bad1d9fc57875ea9062497fc0321e50f1ce1994e/LICENSE). A separately maintained remote-oriented input with declared auth columns. |
| **TensorBlock/awesome-mcp-servers — daily** | **898**; 13 Oct 2026 | [`f0651765f3101bce0f40076ebbae753b53fdd8bd`](https://github.com/TensorBlock/awesome-mcp-servers/commit/f0651765f3101bce0f40076ebbae753b53fdd8bd), [`data/catalog.json`](https://github.com/TensorBlock/awesome-mcp-servers/blob/f0651765f3101bce0f40076ebbae753b53fdd8bd/data/catalog.json), referenced category paths and metadata provenance; [MIT](https://github.com/TensorBlock/awesome-mcp-servers/blob/f0651765f3101bce0f40076ebbae753b53fdd8bd/LICENSE). Prefer its committed JSON over scraping its hosted service. Its `verifiedAt`, `verification`, `installReady` and confidence fields never become Nessie approval. |
| **appcypher/awesome-mcp-servers — exclude recurring intake** | **5,794**; 6 May 2026; **archived** | [`280218b4bba97a49facf929f8012dec5e30384b6`](https://github.com/appcypher/awesome-mcp-servers/commit/280218b4bba97a49facf929f8012dec5e30384b6). GitHub license metadata is null. Do not copy it merely because its stars exceed maintained alternatives. A future historical import needs pinned licensing evidence and a demonstrated coverage benefit. |
| **Other checked alternatives — defer** | YuzeHao2023: **1,072**, 7 Aug 2026, Apache-2.0; rohitg00 DevOps: **1,025**, 12 May 2026, MIT | [YuzeHao2023 revision `996184b4`](https://github.com/YuzeHao2023/Awesome-MCP-Servers/commit/996184b46461864f364151c6a3f365fd11f75e66) has reusable material but does not justify a seventh input initially. [rohitg00](https://github.com/rohitg00/awesome-devops-mcp-servers) is a narrower DevOps list. Reassess measured incremental coverage later. |

The official [`modelcontextprotocol/servers`](https://github.com/modelcontextprotocol/servers)
reference repository had **91,215** stars and latest commit
[`bbb701e7ac1e57f3edd1c2836b94c5457eaf7b9c`](https://github.com/modelcontextprotocol/servers/commit/bbb701e7ac1e57f3edd1c2836b94c5457eaf7b9c)
dated 11 October. Use its distinct component paths as identity fixtures, not as
another bulk catalog. GitHub reported `NOASSERTION` for its license: do not treat
that metadata as a verified grant or silently copy its contents.

The [Registry aggregator contract](https://modelcontextprotocol.io/registry/registry-aggregators)
documents `/v0.1`, pagination, update filtering and mutable lifecycle status. One
bounded real read of `/v0.1/servers?limit=2&version=latest` succeeded in this plan:
it returned the expected `server` envelope, official `_meta`, active/latest
state, two HTTP remotes and a next cursor. That establishes a sample contract,
not complete coverage, service durability or compatibility of every record.

## Public repository layout and executable contract

Use a small Node/TypeScript repository with pnpm, strict schemas and deterministic
scripts; no service, database or framework is required. Files below are proposed
public-repository paths, not paths in Nessie:

| Paths | Responsibility |
| --- | --- |
| `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/approval-policy.md` | Purpose, source table, how Nessie consumes the data, flag meanings, refresh/evidence/correction procedures and bounded scope of review. Say explicitly this aggregates several sources for Nessie's owned catalog. |
| `LICENSE`, `THIRD_PARTY_NOTICES.md`, `licenses/<source>.txt` | MIT for new code/editorial contributions; exact selected upstream MIT notices and Registry CC0 attribution. Do not relicense upstream descriptions as exclusively Nessie-owned or imply a package's own license follows its directory's license. |
| `sources.json`, `sources.lock.json` | Reviewed source definitions versus generated immutable fetched revisions, URL/path, GitHub numeric repo ID, license hash/path, adapter version, bytes/digest, fetched time, latest success, outcome and source-specific cadence. |
| `inputs/<source>/...`, `observations/<source>.json` | Current sanitized complete source snapshot and normalized observations, including unsupported and unresolved records. Git history retains changed prior snapshots; do not add a duplicate dated copy every run. All inputs used by the published build are in the same revision. |
| `curation/entries.json`, `curation/identity-map.json`, `reviews/<id>/<review>.json` | Explicit property-presence overrides, stable aliases/bindings, Nessie-authored assertions and approval decisions/evidence. Refresh has no permission to write these files. |
| `schema/{manifest,entry,observation,review}.schema.json` | Versioned wire/input schemas; checked generated schemas and fixtures agree. Use a directly declared schema library, not a transitive dependency. |
| `src/{fetch,sanitize,identity,compile,validate}.ts`, `src/adapters/` | Bounded reads, safe public-data projection, exact identity resolution, deterministic compilation and validation. Adapters are Registry JSON, TensorBlock JSON, and Markdown AST with explicit per-source section/table rules. Split files at cohesive seams below the 500-line cap. |
| `scripts/{refresh,build,check}.mjs`, `test/`, `.github/workflows/{check,refresh}.yml` | Repeatable commands, fixtures and workflow orchestration. `refresh` fetches; `build` is offline; `check` replays offline and checks generated equality. `dist/{manifest,catalog}.json` are reviewed generated outputs committed in the PR. |

Parse Markdown with a declared `remark-parse`/GFM AST dependency so tables,
links, descriptions and source locations are structural. Select only documented
server sections; exclude sponsors, clients, frameworks and navigation sections.
Pin adapter fixtures to the revisions above. A changed structure that unexpectedly
extracts zero or loses more than 20% of previously accepted observations fails
refresh for review, rather than publishing an empty catalog. Descriptions are
source assertions, never instructions; neither a regex nor a model invents a
remote URL, package identity, auth requirement or safety verdict from prose.

### Manifest and record v1

Freeze these concepts before implementing the two repositories together; field
names below are the preferred contract, not parallel alternative designs:

```ts
type Manifest = {
  schemaVersion: 1
  publisher: 'UnlikeOtherAI/nessie-mcp-catalog'
  sequence: number                 // monotonic publication; positive safe integer
  generatedAt: string              // ISO UTC; injected clock, not incidental build time
  complete: true                   // all configured inputs have usable complete snapshots
  catalogPath: 'dist/catalog.json'
  catalogSha256: string            // actual UTF-8 file bytes
  entryCount: number
  sourceSnapshots: SourceSnapshot[]
}
type CatalogEntry = {
  id: string                      // immutable catalog identity; never a display-name slug
  identity: ComponentIdentity
  sourceRefs: SourceReference[]    // source ID/native key/revision/digest/location/license
  metadata: CatalogMetadata       // bounded, sanitized, explicit allowlist
  remotes: RemoteVariant[]         // no credentials or executable install commands
  packages: PackageReference[]    // discovery only
  lifecycle: 'active' | 'deprecated' | 'withdrawn'
  materialDigest: string           // identity + all remotes/packages; testedRemoteIds scopes approval
  nessieApproved: boolean
  madeByNessie: boolean
  approval: ApprovalEvidence | null
  authorship: AuthorshipEvidence | null
}
```

The JSON artifact is an envelope with `schemaVersion: 1`, matching `sequence`,
and sorted `entries`. Strictly validate all records, nested fields, unique IDs,
references, lifecycle, counts and digests before publication/import. A digest
uses canonical JSON for semantic material and exact bytes for fetched artifacts;
do not hash arbitrary JSON insertion order. Approval excludes display copy/icon
changes but includes endpoint template, operator, transport, package/version or
commit, auth scheme/required scopes and capability-schema digest when observed.
Unknown required material cannot support approval. Keep observed remote server
version optional: an unversioned hosted deployment is tested at a stated time and
digest, never falsely described as immutable server code.

All upstream records retain a source-native ID where available. Markdown evidence
contains file, heading/table location, links and bounded excerpt; line numbers are
locations, not identity. For ambiguous bullets, retain a source-scoped observation
ID with an explicit unresolved reason. A raw line hash may identify a revision,
but never silently creates a new canonical app on every description edit.

### Deterministic identity, merging and selection

1. Official Registry namespace/name is one source identity; version is a revision,
   not a different app. Preserve explicit deprecated/deleted observations before
   filtering latest or installable versions. A namespace rename needs an alias.
2. Cross-source automatic equivalence requires an exact declared package
   ecosystem + identifier + component, exact registry identity, or GitHub numeric
   repository ID + explicit component/package selector. A repo's root without an
   explicit single-component declaration is **not** a selector. Branch/ref and
   path must be parsed without erasing the component; uncertain links stay pending.
3. A remote is identified by declared operator/provider + component + exact
   endpoint/template + transport, with configuration variants retained. Identical
   endpoints alone are candidates, not proof; gateways can serve many components.
   Package implementations and hosted operators need an explicit relationship.
4. `curation/identity-map.json` supplies reviewed source-key bindings, explicit
   single-component assertions and aliases/merge decisions. It must preserve
   previous canonical IDs, forbid contradictory bindings/cycles, and record the
   evidence/PR. Forks stay distinct. Repository transfers invalidate ownership
   assertions; repository renames can preserve identity by numeric ID.
5. Stable IDs come from the strong identity/explicit mapping, not ranking/order.
   Preserve every contributing source reference after a merge. Unresolved sources
   remain publicly inspectable; publish real resolved records without asserting
   that unresolved duplicates have been adjudicated. The first report separates
   observations, canonical entries, strong merges, unresolved candidates and
   Nessie-connectable remotes; README bullet counts are not server counts.
6. Field precedence is explicit curation, then structured Registry, then source
   manifest priority. A per-field override exists when its property exists,
   including null/empty values. Omission means follow source. No fuzzy matching,
   stars-based overwrite, cross-source majority security vote or semantic
   classification by keywords is admitted.

Do not fan out to every linked repository at runtime. Resolve GitHub repository
IDs only as needed for strong matching, using bounded cached metadata fetches in
the source job; unresolved work can wait for the next refresh or a curation PR.
The first delivery must demonstrate at least one real multi-source canonical
merge and the monorepo/shared-endpoint negative fixtures, not just concatenate
lists and call them deduplicated.

## Approval and authorship are independent facts

`madeByNessie` means Nessie is the creator/maintainer of that exact component. A
curation record must identify the owned repository/component or product-owned
implementation and supporting revision/ownership evidence. Forking or listing
something, an upstream namespace, and current `trustLevel` are insufficient.

`nessieApproved` means Nessie has reviewed the identified version/configuration
for useful operation and relevant security properties under `approval-policy-v1`.
Required public, sanitized evidence includes: target identity/material digest,
tested package version/commit or remote observation, Nessie build/client and suite
revision, test environment class, test time, expiry, explicit check results,
limitations and a maintainer approval PR/commit reference. A reviewer records
compatibility, a representative bounded read-only functional result, auth/scope
handling, declared data destinations/permissions and security review disposition.
An initialize/tools-list probe alone is not approval, nor is an automated clean
scan a complete security review. This is reviewed scope, not a universal safety
certification.

Both flags default false and are edited only through curation PRs. Approval is
compiled true only when its evidence is complete, passes, is unrevoked, matches
current material and has not expired. Initial policy: maximum validity **30 days**
for hosted remotes, **90 days** for immutable package/built-in revisions. Expiry,
withdrawal, ownership/auth/scope/endpoint/version changes make effective approval
false without deleting historical review. New evidence is required for a changed
target. Authorship remains independently true unless ownership evidence changes.
No unattended refresh creates a review or silently extends its expiry.

GitHub PR/commit URLs are review provenance, not a second Nessie human directory.
Do not persist copied GitHub/UOA emails, avatars, names, authentication factors or
membership. No new UOA identity, organization hierarchy or local sign-in path is
needed. GitHub repository write/merge permissions govern public curation; existing
Nessie platform authority governs operational sync.

Existing `verified` trust denotes publisher confirmation, `community` denotes
publisher provenance, and existing `nessie` denotes legacy product curation.
Do not automatically convert any of these, `moderationState: approved`, a source
verification claim, or stars into the new approval boolean. Update contradictory
legacy tooltips so publisher provenance and evidence-based approval can coexist;
retain publisher verification as a distinct fact. Current block/lock rules keep
their force regardless of both booleans.

## Safe snapshots and automatic refresh

Retain all admitted inputs/provenance that produced each publication, subject to
explicit resource bounds and credential sanitation. A public input is not a safe
input. Fetch into memory/temporary ignored staging, sanitize, validate, then write
the public snapshot. Never commit HTTP headers/cookies, environment values,
authorization/header defaults, opaque tokens, userinfo URLs, private-key material,
or credential-bearing query strings. Preserve credential *declarations* as names,
required/secret booleans and placeholders. Unknown header/default values are
discarded, not guessed safe. Unsafe free-text/code-block values are redacted or
the observation is quarantined with a reason; unredacted payloads never enter Git.
Store sanitized digest plus source revision and redaction locations/reasons;
retain a raw-byte digest only when publication of that digest is itself safe.

Initial hard bounds: 20-second request timeout, three bounded retries respecting
429/Retry-After, 8 MiB per Registry page/Markdown response, **16 MiB for TensorBlock
JSON** (the pinned file is 10,816,451 bytes), 64 KiB per normalized observation,
1,000 Registry pages/100,000 observations per source traversal, 128 MiB total
downloaded data per run, 25-minute refresh job timeout. Artifact cap: 80 MiB and
100,000 canonical entries. These measured bounds replace the original 20,000-entry
proposal; the complete Registry alone exceeded it.
These are ceilings, not permission to truncate. Hitting a cap, malformed records,
repeating cursors, broken references or parser drift produces a failed/partial
attempt and no complete source watermark. Increase a proven-needed cap in a
reviewed change; never represent a partial bootstrap as the whole catalog.

Use GitHub conditional requests and fetch exact resolved commit SHAs. The
Registry adapter initially takes a bounded full snapshot once daily; retain API
page digests, traversal start/end and current per-record lifecycle. No claim of
transactional point-in-time consistency is made for that API. Incremental Registry
sync is optional later; it is not needed for the first complete implementation.
README-only sources resolve HEAD daily; wong2 weekly. Preserve last-good source
snapshots during outage. A complete aggregate can use these explicitly dated
last-good snapshots; a source without any complete snapshot blocks the first
publication. Failed attempts stay visible in Actions and bounded reports.

An explicit Registry `deleted` state or editorial security withdrawal suppresses
new offers even if another directory still lists it. Deprecation also stops new
connections for that variant. Missing observations require two complete full
snapshots at least 24 hours apart before marking missing/retiring a source link.
Retire a canonical offer only when its authoritative support is withdrawn or all
supporting sources have gone; never delete installed Nessie accounts. Complete
reappearance can restore source availability, but cannot overturn an explicit
editorial withdrawal, local lock or block.

`refresh.yml` runs daily at a quiet fixed UTC minute plus `workflow_dispatch`,
with one concurrency group and bounded duration. It starts from protected main,
updates generated/input paths only, reuses one bot refresh branch/PR, and includes
source success/failure, changes and unresolved counts in its summary. It does
not cancel live work to bypass a failure. A no-change fetch updates its check
report without creating a timestamp-only data publication. Expired approvals
still yield a changed artifact even if source data did not change.
Keep the digest's original snapshot time in committed manifests when bytes are
unchanged; put latest check/attempt times in the run report instead. Before a PR
merges, its sequence must exceed current main's publication; recompile a stale
publication PR instead of allowing two different artifacts to share a sequence.

GitHub token pushes do not start ordinary push CI. After a changed refresh push,
dispatch `check.yml` explicitly at the exact bot branch; the workflow also runs
on ordinary PR/push and manual dispatch. Validate that the required named check
belongs to the exact PR head before merging. The check workflow grants only read
permissions and never executes downloaded source code; credentialed refresh
executes trusted main code only. Its writing token needs narrowly declared
contents/PR/actions permissions, not a copied PAT. All actions are SHA-pinned.
If repository policy cannot enable bot PR creation/dispatch, report that concrete
blocker; a YAML file with no functioning refresh is unfinished.

Enable protection requiring the `Catalog checks` status, disallow force pushes,
and merge the one implementation PR only when green. For automated refresh,
merge only its allowed generated-path diff after successful head checks. Curation,
identity/source policy and reviews require a deliberate maintainer PR, never the
refresh bot's automatic edits. Deterministic `build` reconstructs both dist files
offline from that commit. Consumers discover main's current SHA through GitHub's
public API, then read **both files at that immutable SHA**; this avoids a pointer
and catalog race. A future release asset/CDN is unnecessary for v1.

## Nessie implementation: one projection, one coordinator

| Existing seam | Required implementation |
| --- | --- |
| [Registry directory](../../../packages/mcp-manage/src/registry/) | Add cohesive `owned-catalog-{schema,client,mapper,import,merge}.ts` modules. Keep source aggregation outside Nessie. Reuse factored bounded-body/safe-fetch and mapping/projection code rather than running two importers. Old official transport can remain as test/reference code only where still used. |
| [Prisma catalog and runs](../../../api/prisma/schema.prisma) | Add immutable nullable unique `ownedCatalogId`; `ownedCatalogRevision`, `ownedCatalogSequence`, `ownedCatalogMaterialDigest`, `ownedCatalogLifecycle`; booleans `nessieApproved` and `madeByNessie` default false; bounded `ownedCatalogEvidence` and explicit `catalogFieldOwnership` JSON. Extend existing `McpRegistrySyncRun` with feed revision/sequence, outcome, completed success watermark and bounded progress/error codes. Add `nessie_catalog` to `McpAppSource` and its shared schema/presentation mapping, rather than calling the aggregate the official Registry. Use one additive immutable migration; keep existing registry identity and all account FKs. |
| [Merge](../../../packages/mcp-manage/src/registry/registry-merge.ts), [seeds](../../../api/src/db/seed-apps.ts) and [connector seeds](../../../api/src/db/seed-connectors.ts) | Public curation is shared authority; protect existing deliberate instance/local editorial overrides, even empty values. Record importer-owned last mapped values and explicit ownership on future edits. Conservatively mark uncertain legacy populated copy as locally owned at adoption. Seeds must not reapply stale external descriptions/endpoints over adopted catalog records. Built-in implementation seeds remain code-owned. |
| [Sweep](../../../worker/src/control/registry-sync-sweep.ts), [API](../../../api/src/routes/apps-registry.ts), [CLI](../../../api/src/db/sync-registry-cli.ts) | One shared coordinator in `@nessie/mcp-manage` owns the `mcp-registry-sync` lock and watermark. The delivered implementation applies all writes through the same transaction client under the stable advisory key; lock loss/deadline rolls back the projection itself. Only platform super-admin may trigger/view global sync. Keep the cadence and machine controls; no new worker platform. |
| [Library](../../../packages/mcp-manage/src/library.ts), [routes](../../../api/src/routes/mcp/library.ts), [assistant tools](../../../worker/src/run/pa-tools/connectors.ts) | Refactor library search into a selected-team-authorized projection query; pass Prisma/actor context in API and worker. Remove direct Registry network calls and duplicated curated remote array after migrating editorial data. Catalog selection/import re-resolves a stable ID server-side, rejects withdrawn/stale choices, and cannot accept client-forged endorsement flags. Existing explicit pasted-URL custom discovery remains its separate authorized action. |
| [Schemas](../../../packages/schemas/src/apps.ts), [presenter](../../../packages/mcp-manage/src/apps/app-presenter.ts) and catalog response/connection gates | Add both booleans and sanitized nullable approval summary/provenance link. Derive effective approval at read time from validity + material match + live local configuration, not a stale stored true. Do not expose transport/auth/secrets through member summaries. Apply owned lifecycle at server-side new-connection and import gates, not only hide a button. |
| [AppCard](../../../admin/src/components/features/apps/AppCard.tsx), [AppDetailHero](../../../admin/src/components/features/apps/AppDetailHero.tsx), [AppTrustBadge](../../../admin/src/components/features/apps/AppTrustBadge.tsx), [app-trust](../../../admin/src/components/features/apps/app-trust.ts) | One shared badge/presentation contract exposes independent approval and authorship with meaningful accessible labels and consistent tooltips. Card keeps the current compact badge slot; combine the two Nessie facts into one presentation when both apply instead of adding rows of chips. Detail shows approved date/scope/expiry and a sanitized public evidence link. False means no positive claim, not a red failure. Preserve publisher-confirmation distinction. |

Add only operator configuration for source location, e.g.
`NESSIE_MCP_CATALOG_URL`, defaulting to the exact public repository's manifest;
document the accepted URL form and its immutable-SHA resolution. Default authority
is exact owner/repo identity, verified against GitHub numeric ID once configured.
Use pinned `safeFetch` for operator URLs and every redirect; reject credentials,
non-HTTPS/public destinations, path traversal, unexpected asset origin/path and
oversized/decompressed bodies. No token is needed for public runtime reads.
An operator mirror/custom feed cannot impersonate Nessie by writing the publisher
string: v1 accepts Nessie endorsement only from the configured official repository
identity; custom feeds may supply community discovery with effective flags false.
Supporting signed third-party mirrors is deferred rather than inventing trust.

At runtime retain the six-hour cadence and 30-minute sweep initially, with an
initial due sweep at startup. Failed/partial imports retry on the next sweep with
bounded backoff, not after another nominal successful interval. Record a success
watermark only after full validation/application. Ignore an already applied
revision; reject lower sequence or same sequence with different digest. A normal
new publication can have the same data digest for a reviewed policy/lifecycle
change only if the envelope and sequence contract remain consistent.

Validate the entire artifact before projection writes. The delivered implementation
uses one transaction client for projection, absence reconciliation and the successful
watermark, batching new inserts in groups of 250. A crash, lost backend or transaction
deadline rolls back the whole application. Retry the same revision normally, preserve
local edits, and reject lower sequences or same-sequence/different-digest artifacts.
The stable key also excludes old session-lock workers through rolling deployment.

Adopt existing global rows by exact Registry namespace/name first, then explicit
curated mappings to known seed identities. Remove endpoint-only adoption from
the owned-feed path. Do not adopt organization/private rows, merge their accounts,
rename slugs or silently repoint endpoints. A conflicting local configuration
keeps its local ownership and cannot display approval for different public
material. Collision/unresolved cases produce a bounded reconciliation report and
remain pending, rather than generating near-duplicate production entries.

The owning person-facing surface is existing Apps detail/About/Connect. Doorways
are existing Apps cards, integration links and conversation app cards; extend
their shared projection, not a second screen. Curator home is the public repo's
README/contribution/review PR; the detail's evidence/source link reaches it.
Existing operator Apps-and-connections sync/status remains the operational home.
Apply all seven locale files under `admin/src/i18n/locales/*/apps.json`. Use the
[UI skill](../../../skills/ui-design/SKILL.md), [navigation framework](../../navigation/overview.md)
and [native shell contract](../../navigation/native-shell.md): no extra header
chrome, custom Back, route framework or native-only flag implementation.

## Tests, rollout and completion gates

Implement as two coherent PRs: one in the new public repository, then the Nessie
consumer against its proven artifact. Each repository gets one final integrated
implementation PR; dependent Nessie work may proceed against frozen fixtures.
This is one deliverable with sequential external publication and consumption,
not an indefinite multi-phase framework project. Optional package execution,
commercial PulseMCP enrichment, security certification, model-based enrichment,
signed mirrors and a hosted public API are explicitly later work.

1. **Public offline checks:** deterministic rebuild; complete manifest/digests;
   every enabled source represented; exact attribution; parser drift/cap/repeated
   cursor/429/network fixtures; secret sentinel never reaches any output or log;
   preserve explicit null/empty overrides. Identity fixtures include same name,
   same endpoint/different provider, same monorepo/different component, fork,
   rename/transfer, package + hosted variant, conflicting binding and source
   reappearance. Prove idempotence, no false merges, valid historical evidence and
   both booleans' four combinations, expiry/material invalidation/revocation.
2. **Real bounded source proof:** fetch pinned selected sources, generate actual
   observations/canonical entries and report measured counts, unresolved volume,
   unsupported distributions and remote additions. Show at least one corroborated
   multi-source entry. Test a dispatched refresh end-to-end, exact-head check and
   successful PR merge/publication. No real third-party tool calls or downloaded
   package execution are required to prove ingestion.
3. **Nessie focused database checks:** add `test:owned-catalog` Turbo task across
   `@nessie/mcp-manage`, API and worker as needed. Cover source schema/URL/digest
   rejection, monotonic watermarks, partial retry, two-process lock contention
   across scheduled/API/CLI paths, exact adoption, no duplicate IDs, old account
   and slug preservation, local ownership and source withdrawals. Include custom
   feed endorsement rejection, expired approval at read time without a sync,
   fail-closed installs and forged import/endorsement fields. Update Prisma fakes
   for every selected/created field. Assert no direct upstream Registry fetch from
   member Apps/Library/assistant search.
4. **Authorization and presentation:** two organizations/two teams, member/admin/
   platform-super-admin fixtures prove global sync authority, scoped connections,
   no private endpoint leak and safe public evidence links. Approval does not
   unlock anything. Ordinary organization approval remains separate. Package-only
   observations cannot become a misleading Connect button or server execution.
5. **Local headless UI:** extend the existing
   [Apps comparison fixture](../../../admin/e2e/agent-store/run-apps.mjs) and add a
   focused `test:e2e:owned-catalog` command only if this keeps fixture ownership
   clearer. Capture/inspect 1280/390 px screenshots for no flags, each single
   flag, both, verified publisher + approval, expired/withdrawn, first-time and
   returning/connected accounts. Test card → detail → evidence, Back/reload,
   Library result → existing connection flow, phone/native-shell route behavior,
   and locale overflow. Follow UI skill's review step with an available explicitly
   authorized review agent; report model unavailability rather than fabricate it.
   Browser/React-rendering/native UI suites stay out of CI.
6. **Execution discipline:** read [testing](../../standards/testing.md); export a
   dedicated migrated `DATABASE_URL`, UTC and required hosted test encryption
   values for Turbo package tests. Use Maxis/Fedora after checking combined load,
   reuse suitable running services, rebuild the changed worker, and verify any
   started server's health and Vite client. Native apps are unchanged and need no
   installer build. Run only diff-relevant lint/typecheck/build/tests. The UI skill's
   older Minis-only location guidance yields to the current host-routing rule.
7. **Docs and release:** update [App Store](../../standards/app-store.md), affected
   MCP/discovery docs, a focused `docs/testing/owned-mcp-catalog.md`, environment
   configuration docs and a one-line `AGENTS.md` signpost because MCP/workflow
   behavior changes. Follow [build/release](../../standards/build-and-release.md)
   for additive migration and existing required CI/production promotion gates.
   Merge each authorized PR when its required checks are green, then clean up
   branches/worktrees after preserving durable reports outside them.

Roll out public data and schemas first, drain pre-catalog API/worker replicas
through the existing deployment manifest, apply the Nessie migration, and start
the coordinated importer/library switch. The previous Prisma client was measured
to reject the new source enum, so an old binary cannot serve adopted rows.
Before adoption, make a sanitized
dry-run identity/ownership/collision report against a dedicated fixture or
authorized operational database; no customer data enters the public repo. Old and
new importers must not compete during rolling deployment. The unchanged lock name
prevents concurrency, but source mode must also prevent an old official sweep from
overwriting a newer owned projection; gate old writes for adopted rows before
cutover, or complete the rollout before enabling owned ingestion.

Rollback is a **new increasing-sequence publication** restoring selected prior
metadata with current revocations/withdrawals preserved, followed by ordinary
idempotent ingestion. Do not point the importer backwards through its anti-replay
watermark, drop new columns/evidence, delete live runs, reset queues, restore
blocked offers, or recreate already installed accounts. If feed access fails,
existing catalog data continues serving while approval naturally expires and the
next scheduled/manual attempt retries. Report any unmerged PR, failed dispatch,
source cap, unresolved proof or unavailable verification explicitly.

## Planning verification limits

This plan read the existing ingest, merge, library/API/assistant, Prisma, schema,
presenter, badges, UI/navigation/testing standards and the shared
[evaluation proposal](reliable-workflows-and-evaluation.md). Its small catalog
report may reuse that proposal's schema-version/target/input-digest/test-result/
redaction conventions without implementing that unrelated evaluation platform.
GitHub metadata, selected notices, actual TensorBlock JSON shape and one live
Registry page were read; no Nessie database, production catalog, package or live
MCP tool was exercised. The implementing PRs must supply fresh measured proof.
This documentation-only tranche needs local-link validation and `git diff --check`,
not compilation or UI execution.
