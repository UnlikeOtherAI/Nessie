# Admin UI architecture

This is the coding standard for new admin work and for code changed during a
refactor. Read it with the shared [architecture guardrails](../../architecture.md)
and the relevant subsystem standards. Existing deviations are work to schedule,
not patterns to copy.

The dated [review and refactoring checklist](../../reviews/2026-10-16-admin-architecture-review.md)
records observed gaps and their acceptance criteria. This standard does not
authorize those refactors. Performance tuning and third-party library selection
have separate reviews; neither requires a new UI architecture here.

## Ownership and dependencies

The admin is a React application built by composing functions, hooks and shared
components. Preserve the existing facade and navigation frameworks. Do not add
an entity context, generic base page, new service locator or second routing
system merely to make folders look uniform.

| Location under `admin/src/` | Owns | Boundary |
| --- | --- | --- |
| `main.tsx`, `router*.tsx`, `providers/AppProvider.tsx` | Entry points, route declarations and application composition | Wiring, not domain decisions |
| `i18n/` | Catalogues, locale selection support and formatting | A base available to every layer; no imports from UI layers |
| `lib/` | Named browser/transport adapters and non-React mechanisms | No dependency on UI, facade or provider modules |
| `hooks/` | Reusable React behaviour independent of product providers | May use `lib`; no domain fetch ownership |
| `facades/<domain>/` | Server reads, commands, query keys, cache updates and nonvisual domain logic | No imports from components, layouts or pages |
| `providers/` | Shared context, subscriptions and lifecycle ownership | App-wide capability or bounded ambient state, not one global store per entity |
| `bridges/` | Adapt an external shell or system to existing owners | No duplicate domain state or alternate navigation policy |
| `navigation/` | Surface identity, transitions, Back, retained layers and navigation state | Use the existing framework and its explicit composition seams |
| `components/primitives/` | Reusable presentation and control contracts | Render without product data or identity providers |
| `components/overlays/` | Overlay rendering, ownership and interaction mechanisms | Reuse navigation's Back and focus lifecycle |
| `components/shared/` | UI reused across domains, including identity-aware components | Read facade hooks/providers; do not become a second API facade |
| `components/features/<domain>/` | Product UI and feature controllers reused by surfaces | No imports from pages or shell implementations |
| `layouts/` | Shell composition and frame ownership | Compose shared owners; keep feature decisions in their feature/facade |
| `pages/<page>/` | One routed screen and its private composition | A page directory is not a library for other pages or navigation |

The detailed import policy is in
[frontend architecture §5.4](../../provider-system-and-frontend-architecture.md#54-dependency-direction)
and `scripts/lint-admin-layers.mjs`. It is an allowed-dependency policy, not proof
that the graph is acyclic: provider/facade and provider/navigation edges are
permitted in both directions. Keep a context's contract separate from its
composition when that removes a runtime cycle. Move shared symbols to their
actual owner rather than adding a reverse import or widening an allowlist.

`AppProvider` is an explicit composition-root exception despite its directory.
Navigation prewarming deliberately calls the destination facade's existing
fetcher. Neither exception licenses other modules to import upward. Existing
allowlisted edges carry specific reasons and must disappear when their boundary
is repaired. Type-only imports still express ownership; they are not a general
escape from layer rules.

Use workspace packages through their public exports. An admin module must not
import API, worker or native application source. A genuinely shared concept
belongs in its existing package owner; do not create a package solely to relocate
a single admin component.

## Naming and module shape

Name a module after the responsibility it owns. Use PascalCase for component
files and components, `useX` for React hooks, and the established kebab-case
convention for noncomponent modules and domain directories. Functions and
ordinary values use camelCase; types use PascalCase. Preserve established
constant naming, external route,
protocol and product identifiers, and do not rename unrelated files for style.

A facade normally starts with `hooks.ts` and `keys.ts`. Split a growing facade
by sub-resource or operation, as knowledge files/comments and team invitations
do. Do not split a small resource into mandatory `api.ts`, `queries.ts` and
`mutations.ts` files. Use a pure module beside the facade when a domain decision
needs a non-React test seam.

A page may have private subviews and hooks. A second surface needing that code
requires moving the common responsibility into the owning feature or facade
before reuse. Do not import one page into another or into a reusable component.
Keep code within the 500-line rule through cohesive splits; `helpers`, `extras`,
numeric suffixes and unrelated barrels do not establish ownership.

## Component and hook composition

Use function components and hooks. Extract a component when it owns a coherent
visual contract, and a hook when it owns a coherent React lifecycle or state
transition. Do not mechanically extract every effect or markup fragment.

- A page selects context and composes its feature. A feature controller joins
  facade data and interactions; a view receives the data/actions it renders.
- A shared data-aware component may read its established identity/provider
  hook. Do not thread identity through every caller merely to keep it looking
  pure. A primitive must remain independent of product providers.
- Prefer typed props, composition slots and small collaborators to inheritance,
  mixins, generic CRUD pages and large mode-flag APIs. Add a variant only when it
  represents the same control's real behaviour.
- Type/interface extension may refine a contract. Use a class only where a
  concrete lifecycle or framework contract requires it, such as a React error
  boundary; do not build a component inheritance hierarchy.
- Hooks declare all reactive dependencies, clean up subscriptions and release
  resources they acquire. A deliberate hooks-lint suppression names the reason
  locally. Do not use stale closures to preserve identity accidentally.

Reuse the established controls before creating a look-alike: `IdentityTile`,
`TabBar`, `DataTable`, `RecipientBar`, `ScreenHeader`, shared sidebar menus and
the overlay primitives. Their contracts belong to the
[design system](../design-system.md) and
[UI-design skill](../../../skills/ui-design/SKILL.md). Extend the owner with a
specific need rather than copying its internals into a page.

## Server contracts and domain facades

An ordinary domain operation flows from a surface to its facade, through the
provided API client, to the API's existing public contract. Facades own query
options, mutation effects and cache keys; a page must not create a parallel
fetch-and-state implementation or restate the endpoint's response type.

Follow [API architecture](../api/architecture.md#requests-contracts-and-failures):
a shared runtime schema lives in the existing domain package or a domain file
in `@nessie/schemas`; API-only schemas stay in `api/src/contracts/`. Derive
client types from that authority. Do not import server application source into
the browser, expose database row types as wire types, or hand-copy DTOs in
`@nessie/client-core`, a facade and a component.

The host API adapter configures origin, session renewal, admission recovery and
team-content fencing. Domain facades consume `useApiClient`; they do not
reconstruct that policy. A generic `get<T>` annotation is a compile-time claim,
not runtime validation. Parse untrusted protocol payloads at their owning
boundary, using the shared schema, rather than coercing them with casts.

Project membership reads parse the shared `ProjectMemberRecordSchema`.
Nullable current human labels do not remove historical rows, product grants
or assignments. Member rows and Knowledge access readouts use their existing
translated unnamed fallback;
Clients history and assignment labels use the stable short ID when no live
label is available. An assigned person with a withheld label is still assigned.

Binary uploads, downloads, streams and external protocol handoffs can need a
different transport. Keep that adapter named and bounded, preserve its abort,
scope, response validation and failure contracts, and expose it through the
owning facade. An exception to JSON transport is not an exception to authority
or a reason for every component to call `fetch`.

Use structured error codes and the existing form/error ownership path. Unknown
failures must remain failures, not empty successful data. Present a failed user
action once, through the owning inline surface or shared notification path.
Do not classify failures or user intent by matching message text.

## State and lifetime

Choose the owner from what the state means, not from the nearest component.

| State | Owner | Required behaviour |
| --- | --- | --- |
| Server entities and lists | Domain facade and QueryClient | One key family and mutation/realtime update path |
| Selected route, durable tab/filter/selection | Navigation/URL contracts | Reload, shared links and Back restore the intended view |
| Temporary control state | Nearest component or feature hook | Does not become another server-data store |
| Unsaved work | Existing draft mechanism for that feature | Explicit identity/scope and restore/discard lifetime |
| Account preference | Existing preference facade/provider | Server authority with only documented local startup hints |
| Session and selected-team admission | Auth/session and team-content owners | Old work cannot publish into a new context |
| Native shell representation | Existing bridge contract | Reflect web-owned state; do not rederive policy in the shell |

Query keys live in `facades/<domain>/keys.ts`. Reuse another domain's exported
key family instead of spelling its array again. Keep explicit resource filters
in the key and mutation invalidation rules with the operation. A filter is a
person's selection, not an ambient session-project restriction.

The selected team is the data boundary. Preserve the existing content context,
abort signal, scoped QueryClient/remount and mutation completion fences. Query
key naming alone does not establish isolation. An old request, mutation,
subscription, blob or delayed callback must not repopulate content or show a
success notification after the user changes team or signs out. Follow the
[team model](../team-model.md); verify transitions, not just steady-state reads.
Team-content mutations use the guarded `useMutation` from
`providers/useContentMutation`, preserving both hook-level and per-call
callbacks. A disabled query is not an authority guard for a manual retry.

React context distributes an existing owner. It must not become a second
durable identity or entity store. UOA owns human identity, profile, membership,
invitations and its organisation/team hierarchy. UI projections and bounded
in-memory caches are not authority; never persist duplicate UOA-owned profiles,
membership or hierarchy in browser snapshots or their scope metadata. Do not
introduce local passwords, copied profile
records or local membership fallbacks; stop and plan the API-backed migration
when encountering such a duplicate. The API review owns the existing durable
identity migration; the UI consumes the corrected contract.

Persistent browser read snapshots require the live `/me` response to name the
canonical `providerId: "local"` and `providerType: "local-bootstrap"` pair,
which the API advertises only in local mode. Every other or incomplete
provenance uses live reads without a disk scope. Retiring an authority or
selected-team scope clears all legacy and current read snapshots across saved
scopes; feature-owned drafts remain separately scoped.

Realtime events update or invalidate the same facade keys used by reads and
mutations. Keep event-to-domain policy with its domain owner and transport
subscription lifetime with its provider/bridge. Do not invent a second store
to make a realtime surface work. Client visibility controls explain permitted
actions; the server still enforces admission and resource access.

## Navigation and reachability

Read [navigation](../../navigation/overview.md) before changing routes, overlays
or Back, and [the native contract](../../navigation/native-shell.md) before
changing screen-bar descriptors or bridge actions.

Every capability names one owning surface and an in-context doorway. Register
new routes in the declared route modules and the navigation surface registry,
then use the existing navigation actions. Keep route identity, parent/root,
section and entitlement decisions in their established owners. Do not add
pathname-prefix tables or direct history manipulation as another router.

Use `useTabParam` for durable tabs. Use the existing nested-stage and overlay
contracts for content that is not a route; they still participate in Back,
focus, dismissal and retained-layer ownership. An overlay's close is not an
arbitrary page navigation. Preserve deep links, cold starts and section reselect
as well as clicks from the normal entry point.

`ScreenHeader` owns route/panel headers and publishes the shared
`@nessie/screen-bar` descriptor. Compose typed actions through that owner, with
the established overflow policy. Keep control handlers in the web owner and
validate native action identities; the native renderer does not gain its own
mutation or navigation policy.

## Verification and enforcement

Select checks from the task diff using [testing](../testing.md) and the
[focused gates](../../testing/focused-gates.md). A documentation audit does not
require unchanged UI builds, screenshots or native installers.

For an implementation refactor:

1. Name the owner being moved, its callers and the public behaviour preserved.
2. Extend the existing layer/key/navigation gate for a mechanically enforceable
   boundary. An allowlist must name exact existing debt and reject stale entries.
3. Test domain decisions through pure or typed seams and contract fixtures.
   Source checks prove source structure; they do not prove rendered behaviour,
   runtime isolation or the outcome of a user action.
4. Run package tests through Turbo with `DATABASE_URL` exported for the run.
   Use the existing focused task and dependency graph, not direct package test
   commands that silently miss built dependencies or database coverage.
5. Keep component-rendering and browser suites out of CI. For changed UI, run
   the relevant local headless journeys and visually inspect affected states,
   including the narrow viewport and failure/empty states the change touches.
   Native changes require their own affected-platform verification.
6. Translate new visible strings into all supported locales and pass
   `pnpm lint:translations`. Update the owning standard and focused gate when
   the contract or verification path changes.

Before delivery, check that every reused view still has one implementation,
every capability has a reachable doorway, and each reported test establishes
what the claim says it establishes. Do not treat a green import gate as proof
that the UI has one semantic owner.

## Architecture audit implementation

The team directory uses `TeamDirectoryRecordSchema`, including deployment call
availability and explicit external management. Creation reads the new team’s
actual member count, including organisation-wide membership, for the same
directory response. `api/src/routes/team-directory.ts` owns these HTTP routes;
`teams.ts` composes it with the other team operations. Attachment fetch, progress
upload and JSON reads use the shared `AttachmentRecordSchema`; multipart
transport keeps its specialized progress/abort lifecycle.

Read snapshots use version 2 and explicit shared product projections. Human
profiles, UOA organisation/team hierarchy, memberships and permissions stay
live; unknown fields are stripped recursively. Fresh session admission precedes
restoration. A SHA256 digest of stable origin/user/organization/project/team
IDs addresses the storage scope; it does not encode live admission. Positive
local-bootstrap provenance gates persistence, while the in-memory
`sessionEntitlementKey` separately fences live entitlement changes. The scope
is a display fence, never permission authority. Canonical refusals synchronously
retire affected projections; withheld session admission retires all selected
content. Drafts, preferences and server-owned grants keep their existing owners.
Startup deletes all version-1 snapshot keys across account/team slots.
`sessionEntitlementKey` remains in memory and independently retires reads when
live `/me` entitlements change. See [saved menu reads](../../testing/menu-saved-reads.md)
for the allowlist, denial propagation and local cold-reload journey.

`PhoneNavigationContext` owns the consumer contract; shell composition owns the
provider and native bridge. `useOpenRoute` dispatches person actions through
the controller (or the unauthenticated router adapter), preserves caller state
and replacement semantics, retains the caller's route-relative router binding,
and waits through an active transition.
Queued actions cannot outlive their location/team, and the latest choice wins.
Contextual menu selections use that same dispatcher for their menu-root and
detail history writes, preserving one browser Back doorway.
Automatic redirects retain `useRedirect` and its existing contract. The only
raw-router owners are navigation modules and the named shell controller adapter;
declarative links remain supported. Domain-aware DM/team-switch orchestration
lives in provider hooks, with domain reads still in their facades.

Ops health, access-policy commands, billing documents and system tool feedback
have facade-owned queries/commands, keys, response contracts and invalidation.
Policy directory responses expose public `import`/`export` actions rather than
Prisma enum implementation names.
Data-aware ProjectAvatar and TeamAvatar live in shared UI and render the
existing IdentityTile; authenticated file and avatar React lifecycles live in
hooks. Pure team-avatar request policy remains in `lib/team-avatar.ts`,
without a React or network dependency. The reused local-inference sections have one feature owner. Connection
tabs and scope entitlements belong to their facade domains.

Knowledge's explicit state-owner matrix is in
[Knowledge selection](knowledge-selection.md). The route inventory follows
actual router composition against its explicit module manifest and rejects
unsupported declarations rather than omitting them.

Finder context-menu anchoring, focus and dialog selection stay in
`useFinderMenus`. `FinderMenuDialogs` renders that selection through the existing
Info, Share, Access and Confirm dialog owners; it uses the same navigation
actions and facade mutations. Channels menu model tests separate hierarchy
from direct-message scenarios and share their menu-input fixture.
