# Admin UI architecture review

Reviewed on 16 October 2026 against source commit
`95fa0a3860ed4042a13acb3bb8db8541eb920fee`. The merged API documentation at
`9f9e25f798b0694c87484664c2351924b73e2168` was incorporated for contract
coordination; it did not change the source reviewed here. Source line references
in this review and its supporting maps refer to the first commit.

Implementation status: A01–A10 are resolved; the [delivery evidence](#implementation-and-delivery-evidence)
below records the changed owners, verification and remaining test-fixture limitation.

## Assessment and scope

Keep the existing architecture. React composition, domain facades, shared
controls, a navigation registry and selected-team content fences already give
the admin useful owners. A new framework, component inheritance tree or general
folder rewrite would add migration work without addressing the concrete gaps.

The highest-priority work is at the boundary between the server, browser state
and persisted reads: the team response has conflicting shapes, and the browser
snapshot stores UOA-owned identity and membership data despite the explicit
in-memory-only rule. Other work completes existing ownership boundaries and
makes verification results harder to misinterpret.

This is an architecture audit: naming and placement, composition, dependency
ownership, API contracts, state, navigation, shared primitives and enforcement.
It excludes performance optimization and third-party library evaluation. No
production code, UI design, dependency or runtime configuration changed. The
continuing rules are in [Admin UI architecture](../standards/admin/architecture.md).

Supporting evidence maps:

- [Structure and ownership](2026-10-16-admin-architecture-structure.md)
- [Contracts and state](2026-10-16-admin-architecture-state.md)
- [Navigation and enforcement](2026-10-16-admin-architecture-navigation.md)

These are source-based findings, not a claim that browser journeys or native
flows were executed. Consequences inferred from code are identified below.
Priorities order refactoring work; they do not assert that every item is a
release-blocking runtime defect.

## Existing boundaries to preserve

| Concern | Current owner and evidence | Architectural value |
| --- | --- | --- |
| Application composition | `admin/src/providers/AppProvider.tsx`, `AppProvider` | Providers, host gates, frame and router are composed in one root; no component inheritance hierarchy was found |
| Transport and admission | `admin/src/lib/api-client.ts`, `createApiClient`; `packages/client-core/src/api-client.ts`, `parseResponseEnvelope` | Host configuration and team fences wrap one JSON transport; successful envelopes are validated and domain data schemas are supported |
| Team lifetime | `AdminShellLayout.tsx:111`, generation-keyed `TeamQueryProvider`; `providers/useContentMutation.ts`, `guardContentMutationCallbacks`; `lib/team-content-context.ts`, `runInTeamContent` | A late response or mutation belongs to the generation that admitted it; generic key names alone are not evidence of a team leak |
| Domain cache identity | `facades/<domain>/keys.ts`; `admin/test/query-key-invariants.test.ts` | Key-family uniqueness, prefix reachability and literal-use checks have an established enforcement path |
| Navigation | `navigation/surfaces.ts`, `navigation/back.ts`, shell controller and ledger | Route classification, Back and retained layers have shared owners; direct router changes are observed by the framework |
| Shared presentation | `IdentityTile`, `TabBar`, `ScreenHeader`, sidebar menu, `Icon`, `DataTable` | Reuse is already practical; repair concrete forks rather than inventing a second component system |
| Mechanical boundaries | `scripts/lint-admin-layers.mjs`; root ESLint hooks and size rules | Exact exceptions and a stale-entry check constrain migration debt; source gates complement behavioural checks |

The layer checker passed across 2,286 TypeScript source files with seven
allowlisted edges. That is evidence for its allowed-edge policy, not for a
cycle-free graph, complete facade adoption or one semantic owner per view.

## Findings

### A01 — P1: the team response and persisted projection disagree

`TeamRecord` in `packages/client-core/src/api-types.ts:46-64` requires
`callProviderAvailability` and carries `externallyManaged`.
`listTeamsForOrganization` in `packages/team-admin/src/project-structure.ts:254-278`
emits the external-management fact, and `GET /api/teams` in
`api/src/routes/teams.ts:195-215` decorates the response with deployment call
availability. `TeamRecordSchema` in `packages/schemas/src/team-records.ts:270-289`
contains neither field and gives `memberCount` a different optionality.

`directoryReadSchema` in `admin/src/providers/read-cache-policy.ts:83-96` uses
that base schema for the same `teamKeys.all` rows. The projection strips the two
response fields before saving/restoring them. `CallProviderSelect` in
`admin/src/pages/settings/team/TeamCallProvider.tsx:34-53` directly indexes the
availability map. The restored row can therefore throw before refresh supplies
the full response; this consequence is inferred from the source, not a browser
reproduction. `TeamProfilePage.tsx:77-84,207` instead defaults the dropped
external-management flag to false, changing its rename/avatar affordances.

Define one explicit **team-directory response schema**, distinct from a base
team record if deployment decoration remains intentionally separate. Derive
the client response type and any permitted cache projection from it. Do not
weaken the view with a fabricated availability map or silently assume local
management. This fixes the record's owner and prevents a validated projection
from being mistaken for a richer response.

Coordinate this with API review A02 (shared public contracts) and A01 (UOA
authority). The API's existing reader does emit `externallyManaged`; this is
not a request to invent a second server source for it.

### A02 — P1: browser snapshots persist UOA-owned profiles and hierarchy

`sidebarReadSchema` in `admin/src/providers/read-cache-policy.ts:39-45` admits
`UserRecordSchema[]` and `OrganizationSummarySchema`. The user schema includes
email, display name, role and avatar fields
(`packages/schemas/src/directory-records.ts:23-41`); the organisation schema
includes name, role and the administration decision
(`packages/schemas/src/identity.ts:304-323`). The same projection admits team
directory records. `readCacheScope` at `read-cache-policy.ts:112-128` serializes
role ids and membership hierarchy into the snapshot's scope string too.

`createTeamQueryState` (`admin/src/providers/team-query-state.ts:10-24`) supplies
`window.localStorage`; `createReadQueryCache` (`admin/src/lib/read-query-cache.ts:4-18,48-72`)
writes the scope and projected entries with a 24-hour maximum age. The explicit
UOA rule permits bounded in-memory reuse, not durable duplicate profile,
membership or organisation/team stores. A disk snapshot is still persistence.

The implementation does have meaningful safeguards: live `/me` admission,
scoped storage keys, revalidation on mount, age/size limits and retirement on
context changes. This finding does **not** establish a server authorization
bypass or claim that the snapshot is the current permission authority. Those
safeguards do not remove the durable-copy conflict.

Remove UOA-owned fields and hierarchy from persisted projections and metadata;
retain only stable references and genuinely product-owned state where needed.
Use live API reads with bounded in-memory reuse for the identity presentation.
Provide a versioned cleanup of old snapshots so the forbidden fields are not
merely ignored while remaining on disk. Preserve product-owned project grants,
drafts and preferences. This is the browser portion of the API authority
migration, not permission for a local fallback identity path.

### A03 — P2: client contract ownership remains incomplete

The shared JSON client already supports `ApiResponseDataSchema` and validates
the response envelope (`packages/client-core/src/api-client.ts:10-16,134-158`).
Its optional data schema means a typed generic can still admit unchecked data:
`useTeams` (`admin/src/facades/projects/hooks.ts:60-69`) and
`usePageAttachments` (`facades/knowledge/file-hooks.ts:119-126`) are concrete
examples. Do not describe this as an absent validation mechanism.

Attachments have a second issue: `admin/src/lib/uploads.ts:28-51` hand-copies
`AttachmentRecord`, omitting `emailMessageId` and weakening `hasThumbnail`
relative to `api/src/contracts/messaging.ts:95-124`. `uploadAttachment` casts
the parsed JSON at `uploads.ts:80` without validating its envelope/data. This
is confirmed contract drift; no present user-visible failure is attributed
solely to the missing TypeScript property.

Use the existing shared domain/schema owner, infer client types, and pass the
schema at the owning facade boundary. Keep multipart transport specialized
while sharing the response contract. Migrate a complete domain boundary and
its consumers at a time, including malformed-response tests. API review A02
already owns the shared messaging/attachment move; this checklist consumes
that result rather than opening a competing schema migration.

### A04 — P2: some pages still own domain operations

`OpsHealthPage` owns `OpsHealth`, its query and refresh mutation
(`admin/src/pages/OpsHealthPage.tsx:16-62,71-91`). `PolicyPage` owns
`PolicyRule`, the paged read, create/delete calls and cache invalidation
(`admin/src/pages/PolicyPage.tsx:24-41,58-109`). Other examples are
`BillingCyclesPage.tsx:33-60`, `BillingInvoicesPage.tsx:25-60` and
`pages/admin/ToolFeedbackPage.tsx:23-54`.

The existing provider client still gives these calls admission protection.
Policy and Ops also use key factories, so the older claim that all their keys
are ad hoc literals is no longer true. The remaining problem is ownership:
response types, query policy and command effects live in a screen instead of
the facade that another doorway would reuse.

Move complete domain reads/commands and their key families to the existing or
smallest appropriate facade; keep display state and page composition local.
Reuse the existing billing protocol schemas rather than restating them. Test
the public hook/operation's refusal and invalidation behaviour. This allows
additional surfaces to share the same operation without importing a page or
copying its network logic.

### A05 — P2: imperative navigation has an incomplete ownership boundary

The consumer contract is also coupled to shell composition:
`PhoneNavigationProvider.tsx:22,267` imports/mounts
`NativePhoneNavigationBridge`, which imports and calls `usePhoneNavigation`
from the provider at `NativePhoneNavigationBridge.tsx:22,44`. These are value
imports in a real two-module cycle. The same provider file supplies the hook
used by three upward edges recorded in the layer allowlist. No initialization
failure is claimed; the concrete cost is that consuming navigation state also
imports its shell composition.

The route registry and observer are real; direct React Router changes still
enter the framework. However, the `navigate`/`useNavigate` restriction in
`eslint.config.js:344-367` is explicitly off pending a controller push method.
Current callers include `TaskDocuments.tsx:40,58-65` and
`TriggersPage.tsx:31,41,162`. This is an unfinished migration, not evidence
that those particular routes bypass the stack or are broken.

Separate the context/consumer contract from the shell that mounts its provider
and native bridge, without creating a second navigation state owner. Complete
the semantic route-action API, preserving state, replacement,
cross-section return and explicit redirect behaviour, then migrate callers and
enable a narrow gate. Preserve declarative links and named router-boundary
adapters. A wrapper that merely renames `navigate` without establishing those
semantics does not solve the ownership gap.

### A06 — P2: route inventory checks can miss a newly composed module

`scripts/lint-navigation-surfaces.mjs:24,43-74,160-164` scans an explicit list
of route modules and extracts literal paths. Both
`admin/test/navigation-surfaces-total.test.ts:9-28` and
`route-code-splitting.test.ts:4,29-32` use that list/parser. The explicit module
list is intentional and the current Clients module is registered. No missing
current route is claimed.

There is no independent assertion that actual router composition still agrees
with the list, or that a new declaration uses syntax the extractor understands.
The two checks can therefore share the same omission. Validate the declared
manifest against composition and fail on unsupported declarations, with
positive/negative parser fixtures. Do not replace it with an ambient scan of
unrelated page files. The benefit is coverage that cannot silently shrink when
a route family moves.

### A07 — P2: a skipped navigation run has the same exit status as a pass

`admin/e2e/navigation/run.mjs:36-38,77-82` exits zero when PostgreSQL is missing
or unreachable. It prints `SKIPPED`, so a careful reader can distinguish it;
an automation or review that records only the exit status cannot. Browser
suites are intentionally local, making their result evidence especially
important.

Expose a machine-distinguishable skip result and require the verification
caller to recognize it, or fail the explicitly requested journey when its
prerequisite is unavailable. Test both prerequisite rejection and an executed
case. Do not run browser suites in CI to compensate for this reporting gap.

### A08 — P2 investigation: Knowledge selection has multiple state owners

`KnowledgeProvider` synchronizes route space into `useKnowledgeNavigation`
(`components/features/knowledge/KnowledgeProvider.tsx:178-210`), and
`KnowledgeBasePage.tsx:43-80` synchronizes product view and folder path.
`useKnowledgeNavigation.ts:57-70` also owns local root/view/path/open-page
state. This duplication is confirmed; it does not by itself prove a broken
Back action. Embedded project/agent workspaces also need scoped local state.

Characterize cold links, reload, retained-layer Back/Forward and scoped mounts,
then name the authoritative owner for each addressable selection. Derive
URL-owned state directly where appropriate and retain intentional transient
state in the feature. Do not encode the entire Finder into the URL or remove
local state solely to reduce hook counts. The benefit is a documented and
tested synchronization contract, followed by a smaller refactor where the
characterization establishes redundant ownership.

### A09 — P2: data-aware avatars are classified as primitives

`admin/src/components/primitives/ProjectAvatar.tsx:1` imports
`useAuthedObjectUrl` from `lib/uploads`. That hook fetches authenticated
attachment bytes and participates in the shared blob/content lifetime
(`admin/src/lib/uploads.ts:152-222,277-278`). The primitive's network dependency
is hidden from the layer checker because `primitives -> lib` is allowed. The
documented primitive contract is presentation without data dependencies.

`TeamAvatar.tsx:1,48` has the same ownership issue through `useTeamAvatarUrl`
(`lib/team-avatar.ts:19-24`), which resolves authenticated attachment URLs.

Keep the visual identity control in the primitive layer and put the
authenticated project/team-avatar wrappers alongside data-aware `AgentAvatar`
and `UserAvatar` in shared UI. Separate React lifecycle hooks from upload/download
transport by cohesive responsibility; `lib/native-shell-avatar.ts` and
`lib/popover-placement-hook.ts` are other current React-hook placements to
classify, not reasons to rename every utility. Do not widen the primitive layer
to admit domain data just to make a move compile. This makes isolation and
reuse assumptions reflect what rendering the component actually does.

### A10 — P2: reused UI and contracts remain owned by page directories

`LocalOllamaSection` is consumed by both `ConnectionsPage.tsx:31,219` and
`pages/admin/integrations/IntegrationConnect.tsx:13,133`.
`PersonalChatgptSection` is consumed by both `ConnectionsPage.tsx:33,218` and
`ComputerDetailPage.tsx:18,159`. Both implementations live under
`pages/settings/connections/`, although the frontend rule says page-local files
have one owning surface. The same-layer allowance lets these imports pass.

The same ownership issue applies to nonvisual contracts:
`pages/settings/connections/connection-tabs.ts` serves both `AccountPage` and
`ConnectionsPage`; `pages/admin/scope-entitlements.ts` supplies several admin
routes and `pages/settings/team/TeamOverridesPage.tsx:38`.

Move the reused UI and its cohesive controller to the existing local-inference
or model-subscription feature owner; leave routed page composition in place.
Expose the existing scope differences through typed props. Reuse is already
better than a copied view, but its owner should not be one of the pages using
it. Move shared tab and scope contracts to their domain owner too. Do not apply
the old audit's blanket recommendation to move every
non-routed page subview: a private single-consumer chain is legitimate.

## Earlier audits rechecked

The [August architecture audit](../plans/2026-08-13-architecture-audit.md) and
the [September admin audit](../plans/2026-09-05-admin-architecture-review/overview.md)
are evidence to recheck, not an unfiltered backlog.

| Earlier claim | Current result |
| --- | --- |
| Duplicate agent drawer/column implementations (August §14) | `AgentDetailColumn` is gone; `AgentDetailDrawer` is a quick look with a doorway to the owning agent page |
| Inline Ops/Policy requests and raw keys (August §14) | Partly resolved: key factories exist, but page-owned DTOs/operations remain (A04) |
| Channel/agent/project DTO copies (August §6; September 03-F1) | Those client types now re-export shared types; team and attachment response ownership remains open (A01/A03) |
| Missing React hooks lint and no 500-line enforcement | Root ESLint now enables hooks rules as errors and has a code-size ratchet; do not repeat the old absence claim |
| `agents/keys.ts` owns realtime state; escaped private key factories | Realtime has its own module and the key invariant test walks domain key modules |
| Duplicate call SSE and activity WebSockets | Shared `useEventStream` and `activity-socket` now own those transports |
| Oversized Knowledge provider/deep-link loop | Navigation/mutation modules and stable callbacks address those specific findings; state ownership needs the narrower investigation in A08 |
| Hard-coded workflow colours (August §13) | Current `lib/workflow-designer/constants.ts` uses semantic theme tokens; this review does not repeat the old palette claim |
| Trigger-alert and Task Documents doorways (September additional-ten review) | Current shared trigger URL and scoped Project Docs links have regression coverage; see the navigation map |

Historical performance claims are excluded rather than copied into this audit.
Different relative-time helpers also have different current semantics; a count
of matching function names is not evidence that they can be merged unchanged.

## Prioritized refactoring checklist

The implementation below closes A01–A10. Each item preserves its existing
surface and entry points; the delivery evidence records local headless visual
verification. Package tests use Turbo with `DATABASE_URL` exported, following
the [testing standard](../standards/testing.md) and
[focused gates](../testing/focused-gates.md).

- [x] **A01 — Align the team-directory response.** Acceptance: one response
  schema represents the server decoration; client types derive from it; every
  permitted product-owned projection preserves required data. Remove durable
  UOA team rows under A02, rather than repairing that forbidden copy.
  Verification: API/schema response fixture, allowed-projection and legacy
  cleanup cases, and team-settings reload using the live parsed response for
  an externally managed team. Coordinate API A02/A01.
- [x] **A02 — Remove persisted UOA identity/hierarchy copies.** Acceptance:
  profile fields, roles and UOA hierarchy are absent from both persisted data
  and scope metadata; old snapshots are selectively migrated or purged; live
  API reads remain the owner and genuine product state is preserved.
  Verification: inspect serialized snapshots, test upgrade cleanup and
  revoked/team-switched/offline reads, then exercise directory/settings
  journeys. Coordinate API A01; do not add an outage fallback store.
- [x] **A03 — Complete the shared wire-contract migration.** Acceptance:
  attachment types and other selected response types derive from their domain
  schema; multipart and JSON paths validate them; malformed data never enters
  the cache as successful typed data. Verification: shared-client malformed
  envelope/data cases, domain contract fixtures and affected attachment
  journeys. Reuse API A02's schema move.
- [x] **A04 — Move page-owned operations into facades.** Acceptance: the named
  Ops/Policy/billing/tool-feedback pages compose domain hooks; contract types,
  keys and mutation effects have one owner; no page-to-page reuse is needed.
  Verification: focused facade refusal/invalidation tests, layer/key gates and
  local journeys for the moved surfaces, with visible output preserved.
- [x] **A05 — Finish the navigation action boundary.** Acceptance: shared
  context/consumer contracts no longer depend on shell composition, the
  provider/bridge value cycle is removed, actions cover real caller semantics,
  callers are migrated, and the route
  action gate rejects new bypasses with only named adapters allowed.
  Verification: Back/replace/origin/redirect unit cases and local phone, split,
  cold-link and retained-layer navigation journeys.
- [x] **A06 — Make route inventory coverage fail closed.** Acceptance: an
  omitted composed module and unsupported path declaration fail; declared
  modules remain explicit. Verification: negative/positive scanner fixtures,
  navigation-surface gate and route registry tests.
- [x] **A07 — Make browser skip results unambiguous.** Acceptance: a requested
  navigation run cannot be reported as passed solely because it skipped with
  exit zero. Verification: no-database/unreachable-database runner cases and an
  executed selected navigation case, with the reporting contract documented.
- [x] **A08 — Characterize Knowledge selection ownership.** Acceptance: a
  state-owner matrix distinguishes addressable selection, retained workspace
  state and transient editor state; any redundant synchronization removed is
  covered by tests. Verification: cold link, reload, Back/Forward, project and
  agent mount cases; retain deliberate local state.
- [x] **A09 — Restore the primitive/data boundary.** Acceptance: project
  and team-avatar presentation render without a network dependency; the data-aware
  wrapper and extracted hooks have explicit owners; layer rules need no new
  broad exemption. Verification: primitive isolation and authenticated avatar
  lifecycle cases, layer gate, and local avatar/header journeys with visual
  output preserved.
- [x] **A10 — Give reused sections and contracts a domain owner.** Acceptance:
  Connections, the integration surface and computer detail share the same
  feature components without importing another page's private modules; shared
  connection-tab and scope-entitlement contracts leave their page directories.
  Verification: import-boundary checks and the affected local connection and
  computer-detail journeys; private single-consumer page subviews stay local.

## Original audit delivery and validation

This change adds the continuing admin standard and its AGENTS signpost,
preserves `docs/architecture.md`, and links the existing frontend guidance to
the new standard. The provider guide now describes its permitted-edge graph
accurately, including both named exceptions. The navigation guide no longer
claims browser suites run in CI or that the disabled route-action gate already
enforces all callers; its planned-work list names the missing migration.

Validation is limited to the documentation change and source-audit checks.
Translation lint passed for all seven locales on Minis, and the admin layer
gate passed as recorded above. Markdown structure passed for 915 tracked
Markdown files; all 235 relative links in the nine changed documents resolved,
including their Markdown heading targets. Final whitespace checks passed.
No build, package test, rendered UI or native installer was run; none of those
components changed.

The API implementation owns the shared schema and durable-authority
migrations. This dated audit does not claim those separate implementations
have already landed.

## Implementation and delivery evidence

A01–A10 are implemented by the [admin architecture standard](../standards/admin/architecture.md#architecture-audit-implementation)
and [Knowledge selection ownership](../standards/admin/knowledge-selection.md).
The dated findings and source maps above describe the audited revision; moved
source paths in those maps are historical evidence, not current import guidance.

- **Contracts and authority (A01–A03):** the shared team-directory schema owns
  required management and call-availability decorations. Shared attachment
  contracts validate JSON, multipart fetch and progress-upload responses.
  Version-1 read snapshots are purged across account/team slots. Version 2
  persists explicit product-only projections behind fresh session admission
  and an opaque admission digest; human profiles, membership hierarchy and
  permission fields stay live. Canonical refusals retire saved families.
  Drafts, preferences and server-owned grants keep their owners. Live
  entitlement changes independently retire in-memory reads.
- **Facades and ownership (A04, A09, A10):** Ops, policy, billing and tool-feedback
  operations have domain owners. Data-aware avatars and lifecycle hooks leave
  primitives; reused local-inference sections leave page-private directories.
  Existing surface doorways remain in place. The billing browser journey also
  exposed and verified the shared compact-button coarse-pointer target fix.
- **Navigation and selection (A05–A08):** the consumer context removes the
  provider/bridge cycle; one action dispatcher fences transitions while
  retaining caller-relative routing. The AST inventory checks actual composed
  routes and fails closed. Missing browser prerequisites return BLOCKED/2.
  Knowledge route selection has one owner with retained editor state explicit.

Verification runs through the [focused gates](../testing/focused-gates.md#admin-architecture-boundaries):

- **Maxis, Windows:** root lint; full admin unit suite (2,696 passed); 94 focused
  architecture checks; eight focused UI checks; admin/schema typechecks and
  schema tests; authenticated avatar lifecycle (token rotation, safe MIME,
  team change, late responses, generated/refused bytes and URL cleanup);
  API build with its dependency closure and six policy contract
  tests. Frontend-only tasks received an explicit unused database URL; these
  runs do not claim PostgreSQL integration coverage.
- **Minis, local headless Chromium:** desktop/phone live-entitlement revocation
  and cold reload, team directory/settings and Ops malformed-response/refusal,
  policy refusal/retry/invalidation at three widths, billing cycles/invoices
  at four viewport/palette combinations, routed tool feedback, avatar rendering
  and shared local-inference/Computer controls. Composer uploads survive reload
  and safe send retry; Gmail and mailbox attachments cover upload, removal,
  reload and send at both widths. A real PostgreSQL HTTP regression also checks
  regular and organisation-wide team creation counts against their member rows.
  Screenshots are inspected and
  retained outside the worktree under `~/.nessie/testing/admin-1377/` (the
  live-entitlements journey retains its separate timestamped evidence folder).
- **Scope limitation:** the unfiltered navigation-forms fixture also exercises
  unchanged Security Programs pagination and failed there. The affected policy
  surface was rerun with `--surface=policy` and passed all three widths. This
  delivery does not claim the unrelated full forms fixture passed.

The real API navigation journey uses a separately migrated task database in the
existing local PostgreSQL service; no shared live data is mutated. Ten selected
cases pass (380 checks): phone push/Back/tab/cold start, tablet and desktop
split push, phone Knowledge, desktop Knowledge cross-navigation, and iOS/Android
bridge swipe fixtures in Chromium. The cold-tab fixture now waits for the
selected section's committed render and measures motion through that paint;
its focused rerun passes. Knowledge assertions verify document URLs and their
Back destination. Missing/unreachable database runs independently return
BLOCKED/2, so neither can masquerade as an executed pass. Native installers
are outside this change's verification scope.

Integration verification also covers the newer conversation-menu and avatar
changes: the tree-menu return journey passes at phone, tablet and desktop
widths, including the latest-conversation preference. Uploaded/generated avatar
switcher cases pass with the pure request policy in `lib` and its React lifecycle
in `hooks`. These additional browser runs execute headlessly on Maxis; the
SQL fixture uses the isolated task database through a loopback SSH forward.
