# Admin UI family coverage review

Audit baseline: `9f9e25f798b0694c87484664c2351924b73e2168`; the reviewed `admin/src` tree is `5824a508b5d558d3ee01c83061d74b94058d7df2`. This report checks whether the component and loading reviews cover the admin's product surfaces. It is an inventory audit, not a claim that each product feature has been inspected component by component.

## Coverage map

| UI family or surface | Existing review coverage | Coverage judgment |
| --- | --- | --- |
| Shared controls, identity, icons, tabs, headers and sidebars | `foundations.md` | Strong coverage of common owners and their boundaries. Direct icon-library imports are an adoption inventory, not a bundle-savings estimate. |
| Dialogs, sheets, popovers, menus, pickers, tooltips and transient notices | `popups.md` | Strong coverage of shared overlay contracts. `NativeSearchOverlay` is a concrete navigation-gate exception; converting it is a behavior-consistency recommendation, not a demonstrated size win. |
| Conversation writing and reading, rich text/Markdown, attachments, spreadsheet, board/canvas, dashboard, diagrams, browser and voice | `rich-content.md` | Broad but selective. It covers content and rendering seams, not the whole channels, comms, knowledge, projects, or browser-cloud product areas. |
| Data presentation and feedback states | `data-feedback.md` | Strong map of tables, record rows, query/empty states, pagination and notices, plus several specific migration candidates. It covers adoption seams, not whole product families. |
| Entry chunks, route chunks and shipped assets | `bundle-loading.md` when integrated | Source graph and production snapshot address loading evidence. Keep source reachability, emitted chunk composition and exact deployed SHA distinct. |

The source has 43 top-level `components/features` domains and 113 lazy page exports. The biggest feature directories are `comms` (200 files), `channels` (176), `knowledge` (150), `agents` (102), and `projects` (72). Their size makes a short list of shared primitives insufficient to substantiate “every UI family” coverage. Rich-content and data-feedback reviews touch the first, second, third and fifth only through selected subfamilies; for example, `data-feedback.md` identifies one dashboard data table and one agent failure panel, not whole dashboard or agent coverage.

Product areas still without a focused reuse-owner map include agent and agent-store experiences; executor/computer setup and sessions; workflow designer, workflows, triggers and task sets; organisation, member, people and security administration; integrations and connected services (apps, Google, HubSpot, SMS, email, connected mail); billing, usage and audit; account/settings; and standalone search, announcements, feedback and tool-feedback surfaces. These are coverage gaps, not assertions that those areas contain duplicates. The final overview should label them as unreviewed or add a focused owner map before claiming exhaustive coverage.

## Cross-package UI boundary

The inventory must include first-party packages imported by the admin, not only `admin/src`:

- `packages/sign-in-surface` owns the shared login doorway (`SignInSurface`, downloads and the optional showcase) used by the admin and public web. `admin/src/pages/LoginPage.tsx` imports its package entry point, while `admin/src/main.tsx:13-14` imports both `@nessie/sign-in-surface/styles.css` and `@nessie/sign-in-surface/story.css` at the app entry. The story scenes are a product showcase, distinct from signed-in admin features. The bundle report maps several high-confidence shell paths but does not call out these entry-level CSS imports; the globally imported story stylesheet is a concrete startup-asset question. Its byte cost and whether moving it behind the login route helps require emitted CSS/chunk evidence.
- `packages/screen-bar` owns the typed screen-bar contract and icon mapping used by web publishers and native shell rendering. It is cross-app UI infrastructure, not a competing set of visual components. `AdminShellLayout`, `NativePhoneNavigationBridge`, `navigation/screen-bar.ts`, page-header action types and feature action models consume it. Keep the visual owner in the admin/native renderers and the data contract in this package.

This closes an `admin/src`-only inventory blind spot without widening the reuse scope into a speculative shared component library. `packages/client-core` has two provider components, but no evidence from this pass establishes them as a missing visual-family owner; they should be included only if the bundle or reuse review finds a concrete shared rendering concern.

## Recommendation challenge

- The icon migration target is sensible for plain action/navigation marks where the semantic registry fits. The 40 Lucide and 65 Font Awesome file counts overlap in two files (103 unique files), and do not imply that all 103 are in the entry chunk or that migration shrinks it. Preserve provider, brand, file-type and editorial marks; use built output before prioritizing on shipped bytes.
- The form-wrapper and binary-setting recommendations are candidate-level adoption audits. A raw native element is not a defect by itself; migration is worthwhile when the shared field/switch semantics match and the caller currently repeats their accessibility wiring.
- Converting `NativeSearchOverlay` to shared dialog mechanics is supported by the navigation gate. Keep native event delivery, route dismissal and platform placement under review; do not market it as bundle optimization.
- Reviewing `HelpRail`'s mobile drawer against `Sheet` is appropriate as a behavior comparison, not a predetermined migration. A docked/push rail and a modal sheet have different focus, Back and layout contracts.
- `RailTooltip` and `HoverHint` should remain separate unless an adopter has the same trigger and accessibility contract. `HoverHint` is an interactive button supporting touch and keyboard; a hover-only rail hint does a different job.
- Route-level `React.lazy` does not prove that all descendants are absent from initial output: eager routes, shared shell imports and statically imported CSS can pull substantial modules or assets into startup. Conversely, a large feature behind a lazy page is not automatically a high-priority split. Judge candidates from the exact built manifest and route request set.
- The shell-to-editor and channel-to-dashboard chains in `bundle-loading.md` are valid paths, but a cut at only `SidebarDialogs` or `DashboardWorkspacePanel` does not exclude those modules if another static path remains. The channel message tree also reaches `TaskDialog` through `TaskPresentation` and `TicketDialogOverChat`, and reaches `DashboardGrid` through `DashboardPresentation` and `ScaledDashboard`. Preserve these visible in-chat ticket and dashboard embeds; a future split must cover every startup path while retaining their behavior. Validate the full import graph and resulting interaction, not just the first doorway named in the finding.

## Evidence limits

The inventory counts source files and page exports at the stated tree. It does not mean 43 independently audited families or 113 distinct user journeys. The reports should carry one audited baseline and distinguish it from the last commit touching `admin/src`, documentation integration commits, and the unknown SHA behind the public production snapshot. The production main-file byte count is useful as a snapshot only; without a matching source SHA and manifest, no report can attribute those bytes to a family or recommend a specific byte-saving refactor.

This review changed no product code and ran no build, tests or browser journey. It did not inspect every listed product domain deeply enough to recommend new shared components.
