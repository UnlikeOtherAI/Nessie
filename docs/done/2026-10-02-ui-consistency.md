# UI consistency and navigation simplification

## Goal

Make Nessie's existing screens predictable: indexes lead to details, ordinary
creation and editing open the shared dialog, paged indexes have one closing row
at the bottom of their surface, and Back returns to the place the reader left.
Keep every capability and authorization boundary. Documents retain their own
editing model; conversations, boards and the agent design conversation retain
the layouts their work needs.

The audit starts at `1fc02e1ba` and covers the router, navigation registry,
Admin/Your settings/Clients menus, settings hosts, shared table/row/form
primitives, all pagination call sites and growable collections. Two Luna
auditors inspected pagination/layout and navigation/reachability separately.
Static findings below must be checked against rendered pages and regression
journeys before delivery.

## Findings to fix

1. Connected Mail's thread and compose headers navigate to their account as a
   new history entry. Several other detail pages supply a similar custom Back
   despite having a declared parent. This can reopen the abandoned detail on
   the next Back and lose a cross-section origin.
2. Task sets, alerts, audit, policy, feedback and several nested list surfaces
   place their pager inside the scrolling content. Agents, Tools, Triggers,
   Computers and some settings already pin it below the scroll area. The
   geometry and gutters should come from one shared closing row.
3. Model pricing renders its full published catalogue without pagination.
   Feedback loads all history from the API and slices it in the browser.
   Other index families need a current audit of growth, hard caps, filtering,
   and reachability of later results; feeds and bounded selectors are distinct.
4. Access rules keeps its creation form above its index. Feedback places its
   submission form beside history. Announcements' News tab puts an editor
   beside its list. Backlog iteration creation is another inline form to
   assess. Ordinary CRUD should open the shared dialog from a clear action.
5. Teams has a text Open action instead of the common detail chevron. Statuses
   draws its own table inside the shared viewport. Saved replies caps the page
   width and uses a separate list/load-more treatment. More seriously, it
   defaults to the first returned team, so its picker and draft state must be
   replaced with the authenticated selected team. Several detail forms also
   cap the whole body.
6. Organisation and Security tab hosts contain hardcoded English. Computers'
   index, table, detail/session surfaces and their dialogs have further raw
   copy; the raw-string checker exempts the entire executor directory. Localize
   every changed surface and narrow that broad exemption so converted files
   cannot regress. All changed visible strings must be accurate in all seven
   supported locales.

## What the audit already confirms

- Admin and personal settings have registry-driven menus and explicit gates.
  Team General/Overrides already links to the owning scoped settings pages;
  expose no second editor and bypass no gate to improve reachability.
- There is one current agent creation route. Create/Configure shares one draft
  and existing agent settings reuse the same controls. Do not invent a second
  compact agent editor or remove its conversational design workflow.
- Most Clients and settings CRUD already uses the shared Dialog. Keep it.
- Most indexed entities already have shared pagination or a detail chevron.
  Extend adoption rather than replacing the design system.

## Implementation tranches

### Sol: indexes, pagination and list presentation

Own the shared page/footer layout and pagination adoption. Audit every current
pager and place it at the bottom of its owning page, column or dialog outside
the rows' vertical scroller. Preserve mobile/native dock clearance, horizontal
table scrolling, loading/error states and keyboard access. A short or empty
index must not pull the closing row into the middle of the page.

Add pagination for growable plain indexes that lack it, starting with Model
pricing, and fix any truncation that makes later records unreachable. Move
feedback history to the existing server pagination/facade contract, make the
page an index with a submission dialog, and retain attachments and issue links.
Review other all-row API lists against their actual use; implement bounded
server paging where population can grow rather than merely hiding rows in the
browser. Keep authorization ahead of both count and page selection. Shared
catalogues needed in full by pickers must retain complete, correct behavior.

Align Teams and Statuses with the shared table/detail affordance, remove body
width caps where inappropriate, and retain only columns that help a person act.
Own feedback, pagination, Teams/Statuses, pricing, and list-only presentation;
coordinate Policy/Announcements and mail with the other Sol.

### Sol: navigation, forms and legacy-page simplification

Audit every custom page Back handler. Use the existing route/local Back
framework on desktop, tablet and phone; preserve explicit local editor/flow
owners and cancellation protection. Fix Connected Mail thread/compose routes,
cross-section origins, cold links, account/folder/search context and browser
Back/Forward. Verify Clients Inbox/contact/email relationships with the actual
router, not just helper tests.

Move Access rules creation and Announcements News creation/editing into shared
dialogs; inspect backlog and remaining index-plus-form pages for the same
pattern. Use header actions, shared form/error controls and mutation pending
states. Do not hide errors when a dialog fails or close it before a successful
write. An index opens its detail through the shared chevron; a simple edit
action opens the same dialog wherever reached.

Keep Admin and team settings discoverable through their existing homes. Remove
actual duplicate or dead implementation only when its callers and capability
are accounted for. Localize Organisation/Security hosts and fix related page
spacing outliers. No new sidebar framework, settings cascade or permissions.

## Verification and delivery

- Each Sol uses a dedicated worktree, commits scoped changes and immediately
  pushes every commit. The integration worktree receives every completed
  branch. One final PR is created only after integration and verification.
- Read the testing, navigation and affected subsystem standards before tests
  or changes. Use Turbo for package tests with DATABASE_URL exported. Keep
  heavy local tasks bounded and coordinate resource use through ChatterBox.
- Add durable headless Playwright journeys on the actual route components at
  phone, tablet and desktop sizes. Cover a short index, multiple pages,
  filtering/page-size change, empty/error states, mobile footer clearance,
  open/close/save/error dialogs, and detail Back followed by browser Back and
  Forward. Include cold mail links and opening mail from another section.
- Inspect screenshots for the changed surfaces; no horizontal page overflow,
  clipped controls, duplicate scroll owners or inaccessible closing controls.
  Fixture-based browser tests prove UI behavior, not live provider writes.
- Run the translation gate and relevant lint/typecheck/tests. Audit every
  finding against the final diff, record fixes and justified exceptions here,
  then create the single PR, wait for all required checks, fix failures, merge
  green, update main and remove this run's worktrees/branches safely.

## Status

Implementation, Luna review, and local verification are complete. All delegated
branches are integrated into one delivery branch.
Kimix's independent plan review confirmed the findings and requested the two
corrections now in findings 5 and 6: selected-team Saved replies and complete
localization of changed Computers surfaces with a narrower lint exemption.
Both corrections are implemented. No duplicate agent editor was found.

The second Luna pass also found the Projects directory fetches every project
and its member list; include bounded paging while preserving the existing
visibility-shaped records. The Teams index likewise needs paging as it grows.

Feedback has no team foreign key: its existing organization/person history is
preserved. Add pagination to that exact private predicate, without a migration
or hiding earlier feedback. Saved replies uses keyword Document search, whose
API intentionally has no total; retain honest incremental document results
at the closing row unless a complete counted contract is available.

Baseline connected-mail browser evaluation found missing fixtures for the
newer Clients counts/lifecycle endpoints. Repair those fixtures with the
navigation regressions; do not suppress unhandled requests globally.

The final Luna pass identified four remaining owning surfaces for the second
layout tranche: Contacts and its Records/Suggestions views, the agent To-dos
tab, workflow installation run history, and personal Security. Security holds
two independently paged lists; use the shared tab bar on that same page so the
active list has one bottom pager. Keep pairing links, the current-device marker
and the local-install password action reachable. Document selectors, related
records inside a detail, Search's Tickets section and the folded technical
message log retain controls at the bottom of their own subsection.

Follow the first integrated tranche with bounded reads for the Projects
directory and Agents/Triggers/Computers indexes. Existing complete catalogues
used by selectors keep their complete semantics. News and Teams are small
configuration catalogues that currently return a complete set; their visible
indexes can use the shared client pager without silently truncating the read.

The original base's full build fails in `team-admin/agent-todo-list.ts` after
the concurrent team-boundary merge. Main's already-reviewed fix, PR #1080 at
`4077c8c27`, is now included in the integration branch; this task does not
duplicate that fix. Dependent implementation and database checks use that
updated base.

The full-shell Playwright pass caught a phone-only scroll ownership defect that
isolated page fixtures missed: full-height list routes did not declare
`fillsViewport`, letting their inner body grow past the phone shell and pushing
pagination off-screen. Admin, personal settings, Clients and connected-mail
full-height pages now declare their existing inner-scroll ownership. The
Projects directory does too. Pull-to-refresh respects inner body scroll
position. The durable `test:e2e:index-consistency-routed` walks Feedback,
pricing, Teams and Statuses through the actual router at 390, 820 and 1440 px,
checks fixed footer geometry and page changes, and saves screenshots.

Scope clarification from the user: a concurrent Claude Fable session owns
team-boundary and security fixes. This run preserves existing authorization
predicates when adding bounded reads. The Triggers, agent-definition and
executor-catalogue scope findings were posted to the Windows General message
board and handed directly to its registered team-boundary agent. Saved replies
only follows the existing selected-team UI context and entitled space hooks;
no API or grant change is included. Personal Security work is presentation only.

The routed check also covers the Research list, including its loaded empty
state. It exposed the same missing full-height declaration on Knowledge routes;
those routes now bound their shared Finder/Knowledge pane, and Research keeps
its closing row at the bottom on phone, tablet and desktop. The document
editing model is unchanged.

## Completion audit

| Area | Result |
| --- | --- |
| Indexes and forms | Shared tables and detail chevrons for Agents, Triggers, Computers, Teams, Statuses and Projects; ordinary Policy, News, Feedback and Backlog creation opens Dialog. Limited project records retain their information without an unavailable detail action. |
| Growing lists | Feedback, pricing, Projects, Agents, Triggers, Computers and computer-session history use bounded server reads. Full selector catalogues keep their existing contracts. Session checks walk all 203 records in both machine scopes. |
| Footer placement | A shared PageFooter closes each owning page, tab, column or dialog outside its rows scroller. Nested Contacts, Records, Suggestions, To-dos and workflow history reach the third page and return. Phone full-height routes explicitly own their inner scroller. |
| Navigation | Shared Back resolution covers Clients/Mail origins, cold links and browser Back/Forward. Standalone Research has a screen heading and Knowledge doorway. Pairing links select their owning tab once and remain dismissed across tab changes. |
| Readability | Tablet sidebars no longer squeeze table names into single-character columns. Identity details remain visible inline. Pricing displays independent cached-input, cached-output, cache-read and cache-write rates. |
| Reachability and duplication | Admin/team menus and agent setup retain their owning surfaces. The audit found one active agent creation system; no capability was removed to simplify an index. |
| Localization | All changed copy is present in the seven supported locales. Converted computer pages and dialogs no longer bypass the raw-copy gate. |

### Verification

- Full admin Turbo suite: 2,988 tests passed, zero skipped.
- Full repository lint: 44 tasks passed, including translation and UI architecture gates.
- Focused API index pagination: three database tests passed. Executor management:
  169 tests passed, zero skipped, with database coverage enabled. Both use the
  dedicated disposable database.
- Actual-shell index checks: nine routes at 390, 820 and 1440 pixels, with page-size
  changes, forward/reverse paging, stable footer geometry and screenshot inspection.
- Headless isolated index, form, nested-footer, cold-Clients, connected-mail and
  executor-session suites passed. Changed package TypeScript checks passed.
- The final pull request still requires all repository CI checks before merge.

### Deliberate boundaries

Documents keep their existing editing model. Conversations, boards, the agent
creation conversation and scoped related-record sections retain layouts suited
to their work. News and Teams page complete configuration catalogues locally;
Saved replies has an honest bottom Load more action because document search
returns a continuation cursor without a total. Existing authorization predicates
were preserved and scope findings were handed to the concurrent team-boundary
session through ChatterBox.

Browser fixtures verify rendered UI and boundary behavior. This run does not
claim physical-device gestures, real-provider writes or the live News image
upload/publish database journey. Its ordinary editor save, error retention,
list paging and dialog rendering were verified with durable browser fixtures.
