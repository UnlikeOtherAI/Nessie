# Admin UI architecture

Standard for new/changed `admin/` code ([architecture guardrails](../../architecture.md); checklist: [2026-10-16 review](../../reviews/2026-10-16-admin-architecture-review.md)). Compose functions, hooks, shared components; no entity context, generic base page, service locator, or second router.

## Ownership and dependencies

| `admin/src/` | Owns | Boundary |
| --- | --- | --- |
| `main.tsx`, `router*.tsx`, `providers/AppProvider.tsx` | Entry, routes, composition root | Wiring only |
| `i18n/` | Catalogues, locale, formatting | Base; no UI imports |
| `lib/` | Browser/transport adapters, non-React | No UI/facade/provider imports |
| `hooks/` | Provider-free React hooks | May use `lib`; no domain fetches |
| `facades/<domain>/` | Reads, commands, keys, cache, nonvisual logic | No component/layout/page imports |
| `providers/` | App-wide/bounded context, subscriptions, lifecycle | Not 1 store/entity |
| `bridges/` | External shell/system adapters | No duplicate state/nav policy |
| `navigation/` | Surface identity, transitions, Back, retained layers | Existing framework + seams |
| `components/primitives/` | Reusable presentation/controls | No product data/identity providers |
| `components/overlays/` | Overlay rendering/ownership/focus | Reuse nav Back/focus |
| `components/shared/` | Cross-domain UI (incl. identity-aware) | Read facades/providers; not 2nd facade |
| `components/features/<domain>/` | Reusable product UI + controllers | No page/shell imports |
| `layouts/` | Shell composition/frame | Decisions stay in feature/facade |
| `pages/<page>/` | One routed screen + private parts | Never a library for other pages/nav |

Policy: [frontend §5.4](../../provider-system-and-frontend-architecture.md#54-dependency-direction) + `scripts/lint-admin-layers.mjs` (provider↔facade & provider↔nav allowed; split context contract from composition to break cycles). Exceptions: `AppProvider` composition root; nav prewarming calling destination facade fetcher. Type-only imports denote ownership. Workspace packages via public exports only; no API/worker/native source imports.

## Naming and module shape

PascalCase components/files, `useX` hooks, kebab-case non-components/domain dirs, camelCase values/fns, PascalCase types; keep established constants/routes/IDs. Facades start w/ `hooks.ts` + `keys.ts`; split large domains by sub-resource/op (don't force `api.ts`/`queries.ts`/`mutations.ts`); pure sibling for non-React tests. No cross-page or component→page imports (promote first). 500-line cap via cohesive splits (no `helpers`/`extras`/numeric suffixes/unrelated barrels).

## Component and hook composition

Function components + hooks (class only for lifecycle contract, e.g. error boundary). Page composes feature; controller joins facade + interactions; view renders props; shared data-aware components read identity/provider hooks; primitives stay provider-free. Typed props/slots/variants over inheritance/mixins/CRUD bases/mode flags. Hooks declare all deps, clean up subscriptions, annotate suppressions, avoid stale closures. Reuse `IdentityTile`, `TabBar`, `DataTable`, `RecipientBar`, `ScreenHeader`, shared sidebar menus, overlay primitives ([design system](../design-system.md), [UI-design skill](../../../skills/ui-design/SKILL.md)).

## Server contracts and domain facades

Surface → facade → `useApiClient` → API (no parallel fetch/state or restated DTOs). Shared runtime schemas in domain package or `@nessie/schemas`; API-only in `api/src/contracts/` ([API architecture](../api/architecture.md#requests-contracts-and-failures)). No server imports, DB row wire types, or copied DTOs in `@nessie/client-core`/facades/components. `get<T>` is compile-time only; parse untrusted payloads w/ schema at boundary. Bounded named adapters for binary/stream/external handoffs live behind facade (abort/scope/validation/failure intact). Structured error codes only; unknown stays failure; report once; no message-text matching.

## State and lifetime

| State | Owner | Contract |
| --- | --- | --- |
| Server entities/lists | Facade + QueryClient | 1 key family + mutation/realtime path |
| Route, tab/filter/selection | Navigation/URL | Reload, links, Back restore |
| Temp control state | Nearest component/feature hook | Not a 2nd server store |
| Unsaved work | Feature draft | Explicit identity/scope, restore/discard |
| Account preference | Preference facade/provider | Server authority (+ startup hints) |
| Session/team admission | Auth/session + team-content owners | Old work blocked across context switch |
| Native shell state | Bridge contract | Mirrors web; no rederived policy |

Keys in `facades/<domain>/keys.ts`; reuse exported families; explicit resource filters (not ambient session project). Selected team = data boundary: preserve content context, abort signal, scoped QueryClient/remount, completion fences ([team model](../team-model.md)). Team mutations use guarded `useMutation` (`providers/useContentMutation`, keeps hook + per-call callbacks). Disabled query ≠ auth guard for manual retry. Context distributes owners (not 2nd store). UOA owns identity/profile/membership/invites/hierarchy — never persist duplicates in browser snapshots/metadata or add local passwords/fallbacks. Realtime updates/invalidates same facade keys; server enforces access.

## Navigation and reachability

See [navigation](../../navigation/overview.md) and [native contract](../../navigation/native-shell.md). One owning surface + in-context doorway; register routes in route modules + nav surface registry (no pathname-prefix tables or direct history edits). `useTabParam` for durable tabs; nested-stage/overlay contracts for non-routes (Back/focus/dismissal/retained layers). Preserve deep links, cold starts, section reselect. `ScreenHeader` publishes `@nessie/screen-bar` descriptor (typed actions, overflow policy); web owns handlers + validates native action IDs.

## Verification and enforcement

Pick checks via [testing](../testing.md) & [focused gates](../../testing/focused-gates.md). Refactor checklist: (1) name owner, callers, preserved behavior; (2) extend layer/key/nav gate (exact debt allowlist rejecting stale entries); (3) test pure/typed seams + fixtures (source checks ≠ runtime proof); (4) Turbo package tests w/ `DATABASE_URL`; (5) component/browser suites out of CI — local headless journeys, narrow viewport, failure/empty states (+ native if touched); (6) translate strings (`pnpm lint:translations`) + update standard/gate.

## Architecture audit implementation

- **Contracts:** `TeamDirectoryRecordSchema` (call availability, external mgmt); create returns real member count incl. org-wide (`api/src/routes/team-directory.ts`, composed by `teams.ts`). `AttachmentRecordSchema` (multipart keeps progress/abort).
- **Read snapshots v2:** explicit product projections; UOA profiles/hierarchy/memberships/perms live; unknown fields stripped recursively. Fresh session admission precedes restore; SHA256 digest fences display (never auth). Canonical refusals retire affected projections synchronously; withheld admission retires all selected content. Drafts/prefs/server grants unchanged. Startup deletes all v1 keys. `sessionEntitlementKey` stays in memory, retires reads on `/me` entitlement change ([saved menu reads](../../testing/menu-saved-reads.md)).
- **Navigation:** `PhoneNavigationContext` (consumer contract); shell owns provider + native bridge. `useOpenRoute` dispatches via controller (or unauth router adapter), keeps state/replace/route-relative binding, waits through active transition, drops queued actions across location/team change (latest wins); contextual menu root+detail share 1 Back doorway. Auto redirects use `useRedirect`. Raw router only in nav modules + named shell adapter (+ declarative links). DM/team-switch orchestration in provider hooks; reads in facades.
- **Owners:** facade-owned ops health, access-policy commands (`import`/`export`, not Prisma enums), billing docs, system tool feedback. `ProjectAvatar`/`TeamAvatar` render `IdentityTile` in shared UI; auth file/avatar lifecycles in hooks; pure `lib/team-avatar.ts`; single feature owner for local-inference sections; connection tabs & scope entitlements in facades. Knowledge matrix: [Knowledge selection](knowledge-selection.md). Route inventory derives from actual router composition vs manifest.
