# Admin architecture review: structure and ownership

Reviewed commit: `95fa0a3860ed4042a13acb3bb8db8541eb920fee`

Scope: admin folder and naming boundaries, dependency ownership, React composition, reusable primitives and page boundaries. Performance and third-party library choices were excluded.

## Findings

### P2 — Page folders own UI and data used by other surfaces

The page boundary is crossed in both directions. Connection setup sections live in `admin/src/pages/settings/connections/`, but the settings route and other routes consume them: `ConnectionsPage.tsx:30-33,218-219` renders `LocalOllamaSection` and `PersonalChatgptSection`; `admin/integrations/IntegrationConnect.tsx:13,133` also renders `LocalOllamaSection`; and `ComputerDetailPage.tsx:18,159` renders `PersonalChatgptSection`. These are feature UI, not page-only composition: `LocalOllamaSection.tsx:5-13,17-27` owns local-host enrollment, mutation state and errors, while `PersonalChatgptSection.tsx:8-17` composes the local-inference status and setup flow.

Pure and policy modules under page directories cross the boundary too. `connection-tabs.ts` is imported by both `AccountPage.tsx:27` and `ConnectionsPage.tsx:30`, as well as connection subviews. `pages/admin/scope-entitlements.ts` is consumed by several admin routes and by `settings/team/TeamOverridesPage.tsx:38`. Separately, route components still own API data contracts and fetch/write logic: `OpsHealthPage.tsx:16,81-87` declares `OpsHealth` and its query, and `PolicyPage.tsx:24,77-106` declares `PolicyRule` and performs reads and mutations.

This makes the `pages/` tree serve as a library for other routes and leaves domain data ownership in screen shells. That blurs where to change a feature and makes the documented single-consumer page boundary difficult to apply consistently. Move reused connection UI under its owning feature (`components/features/local-inference/` already owns the related status UI); move scope and tab contracts to a domain-owned feature or facade; and put Ops Health and policy DTO/query/mutation code in their domain facades, leaving the pages to compose the UI. Keep page-local state that only controls the current screen in the page.

Evidence and rule: `docs/provider-system-and-frontend-architecture.md:219-247` says feature components own a product domain and page directories contain single-consumer composition. Confidence is high for the cited imports and declarations. The consequence is maintainability and ownership ambiguity; this review found no user-visible failure caused by it.

### P2 — Entity avatar loaders live in the primitives layer

`components/primitives/ProjectAvatar.tsx:1-2,31-46` imports `useAuthedObjectUrl`, accepts an auth token as a prop and loads authenticated attachment bytes before passing the result to `IdentityTile`. `components/primitives/TeamAvatar.tsx:1-4,35-51` similarly calls `useTeamAvatarUrl`. Both components therefore combine entity data loading with the rendering primitive layer. By contrast, `IdentityTile.tsx` is the provider-free renderer intended to be composed by avatar variants.

The primitive layer is no longer data-independent: it requires callers to know about attachment loading and token plumbing, and it cannot be rendered as a simple visual control without that data path. Keep `IdentityTile` and `Avatar` as pure primitives; place the project and team data-aware wrappers in `components/shared/` or their owning feature, where their callers can supply entity identity without making the primitive layer responsible for authentication and storage reads.

Evidence and rule: `docs/provider-system-and-frontend-architecture.md:225-247,257-274` says primitives have no data dependencies and provider-dependent entity components belong above them. Confidence is high for the implementation and layering mismatch. The audit did not assess avatar loading performance or propose a visual change.

### P2 — `lib/` contains React hooks alongside pure modules

The frontend architecture assigns pure modules to `lib/` and generic React hooks to `hooks/` (`docs/provider-system-and-frontend-architecture.md:230-241,257-274`). The current tree mixes them: `lib/native-shell-avatar.ts:1,21` exports `useDataUrl`; `lib/popover-placement-hook.ts:1,123` exports `usePopoverPlacement` beside placement logic; `lib/team-avatar.ts:2,19-23` exports `useTeamAvatarUrl`; and `lib/uploads.ts:2,144-152,236-278` exports several hooks alongside upload and download functions. These hooks have direct consumers in shell, feature and shared components, so this is an active placement pattern rather than unused code.

The mixed ownership makes `lib/` both a non-React base and a React lifecycle owner. Move generic lifecycle hooks into `hooks/`, and keep entity-specific loading with its facade or data-aware shared component. Retain non-React geometry and upload/download adapters in `lib/`; transport functions need not be pure. Keep the primitive dependency rule intact when relocating hooks: data-aware avatar wrappers still belong above primitives. Classify each responsibility before moving it, rather than placing every `use*` export in the generic hooks layer.

Confidence is high that the files export React hooks and that the stated folders have different responsibilities. The move should preserve the current behavior and public call semantics; no behavior defect was verified.

### P2 — Phone navigation has a real provider/bridge import cycle

`layouts/admin-shell/PhoneNavigationProvider.tsx:22` imports `NativePhoneNavigationBridge`, then renders it inside `PhoneNavigationContext.Provider` at `:265-272`. The bridge imports `usePhoneNavigation` from the provider at `NativePhoneNavigationBridge.tsx:22` and calls it at `:42-44`. This is a value-import cycle between the context owner and a child that consumes that context.

The cycle makes the shell controller and its native bridge a single module knot, complicating isolated testing and future relocation of either responsibility. Move the context contract, API type and consumer hook into a small shared module; have the provider and bridge import that contract. Keep the provider as the context owner and the bridge as its render-nothing native adapter.

Confidence is high: both value-import directions and the provider-child relationship are explicit in the source. This review does not claim an initialization crash or a current user-facing failure. The September architecture audit also recorded this cycle; it remains a concrete structural item, while the broader import-direction problem from that audit has since been gated.

## Recheck of earlier audits

- The 13 August audit's item 14 (`docs/plans/2026-08-13-architecture-audit.md:327-338`) described duplicate `AgentDetailColumn` and `AgentDetailDrawer` views. `AgentDetailColumn` is absent from the current tree; the remaining drawer is the quick-look surface. That duplicate-view finding is resolved and is not repeated here.
- The same item counted five `formatRelativeTime` definitions. The current count is three: the shared i18n formatter and separate workflow and trigger presenters. The trigger presenter has its own `soon`/`now` semantics, while the workflow presenter uses `Intl.RelativeTimeFormat`; this review does not treat them as interchangeable duplicate algorithms.
- The old Ops Health and policy facade-bypass concern is only partly resolved. `OpsHealthPage` still owns its DTO and query. `PolicyPage` now uses the shared `policyKeys` factory (`:19,73-77`), so the old raw-key concern is fixed, but it still declares `PolicyRule` and owns API reads and writes (`:24,77-106`). The finding above is limited to that remaining data ownership.
- The September admin audit's broad layer drift finding (`docs/plans/2026-09-05-admin-architecture-review/audit/08-navigation-dependency-rules.md:202-214`) is resolved by `scripts/lint-admin-layers.mjs`, which now enforces the documented import graph. This review reports only the explicit provider/bridge value cycle and concrete ownership placements above; it does not count the deliberate permitted edges or named exceptions as defects.

## Strengths

- `IdentityTile` is the shared visual seam for avatar rendering, and `TabBar`, `SidebarMenu` and `Icon` have named shared owners in `docs/standards/design-system.md:131-185,320-361`.
- `scripts/lint-admin-layers.mjs` enforces its configured allowed-import graph, names its exceptions and checks that the shrinking allowlist entries still exist (`:79-107,179-189`). The policy is a permitted-edge graph; its documented provider/facade and provider/navigation edges are not treated here as a DAG violation.
- `AppProvider` is a clear composition root: app-wide providers wrap the desktop frame and router (`admin/src/providers/AppProvider.tsx:12-44`).
- The admin uses function components and composition; no class-component inheritance was found under `admin/src` in this review.

## Follow-up checklist

- [ ] **Move reused connection sections and page-owned shared contracts.** Acceptance: `LocalOllamaSection` and `PersonalChatgptSection` live under their local-inference feature owner; shared connection tabs and scope-entitlement decisions live in a domain-owned module outside `pages/`. Verification: all listed routes import through the new owner, and no shared module is imported from a sibling or unrelated page directory.
- [ ] **Move domain reads and writes out of route shells.** Acceptance: Ops Health and policy API calls, query hooks and response types are owned by domain facades; pages retain rendering and screen-local form state. Verification: facade modules own cache keys and mutation invalidation, and page files no longer declare those DTOs or request functions.
- [ ] **Keep authenticated entity loading above primitives.** Acceptance: `ProjectAvatar` and `TeamAvatar` wrappers live in shared or feature components, while `IdentityTile` and `Avatar` remain data-independent. Verification: no file under `components/primitives/` imports authenticated object-URL or entity-loading hooks.
- [ ] **Separate React lifecycle from non-React adapters.** Acceptance: generic lifecycle hooks have a `hooks/` owner, entity-aware loading stays with its facade/shared owner, and `lib/` retains non-React transport and placement functions. Verification: no React import remains in the affected `lib/` files; the layer check passes without broadening primitive access to data hooks.
- [ ] **Break the phone navigation module cycle.** Acceptance: provider and bridge depend on a separate context/API contract, with no reciprocal value imports. Verification: a static import-cycle scan finds no `PhoneNavigationProvider` ↔ `NativePhoneNavigationBridge` cycle, and the focused phone-navigation checks pass.
