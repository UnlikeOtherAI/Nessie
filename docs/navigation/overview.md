# Navigation — how it is done

Empty-team recovery uses the existing tenant sign-in doorway with
`intent=choose-team`; [team hosts](../standards/team-hosts.md) defines its exact
organisation binding and suppression of old-team restoration. UOA owns creation
permission and the chooser; this navigation hint grants no session or membership.

This is the standing rulebook for anything that moves a person between
screens, opens an overlay, or handles Back, in the admin (`admin/`), the
native shells (`mobile/`, `desktop/`) and the tests that pin them. It was built
in the order laid out in
[`done/2026-09-01-navigation-motion-system/overview.md`](../done/2026-09-01-navigation-motion-system/overview.md);
each section says what is **built** and what is still **planned**, so this
rulebook is never ahead of the code.

**The rule:** there is one navigation framework. Adding a second way to push
a screen, slide a layer, open an overlay, decide Back, or classify a route is
the defect Rule zero names. If what you need is not here, extend the
framework; do not go around it.

The shell owns one billing reminder and its dismissal state. When mobile web
hides the shell top bar, the current `ScreenHeader` receives the reminder below
its bar through `ShellNoticeAnchor`; the existing screen-bar layer and publisher
decide which retained screen owns that slot. Desktop and native shells keep the
reminder below their shell chrome. While access is held the shell renders the
hold page in place of every route except Credits and billing, with the way to
billing and Sign out on it. See [payment admission](../standards/payment-admission.md).

The admin's declared routes compose `router.tsx`, the owning Clients, Finance
and Dev route modules (`router-clients-routes.tsx`, `router-finance-routes.tsx`,
`router-dev-routes.tsx`) and the shell-independent entry points in
`router-public-routes.tsx`. The navigation totality and route code-splitting gates
share the explicit module list in `scripts/lint-navigation-surfaces.mjs`; both
check those declarations against the same surface and lazy-page registries. The gate follows actual composition, rejects omitted/stale modules and unsupported
path/composition syntax, and keeps the manifest explicit. Splitting a route family
must update it; unrelated page files are never scanned for routes.

## Table of Contents

The [mobile navigation review](mobile-navigation-review.md) records the Ionic
gesture-engine choice, framework alternatives, licensing and the shared iOS /
Android transition corrections.

Section numbers are stable: a reference to "§7" in a comment or a lint message
means section 7, wherever it now lives.

- [Page types, containers and motion](page-types-and-motion.md) — §1 Page
  types, §2 Stack containers never scroll, §3 Motion.
- [Registry, Back, layout and nested stages](stacks-and-layout.md) — §4
  Registry, controller and Back, §5 Layout, §6 Nested stages.
- [Overlays](overlays.md) — §7 Overlays.
- [Deep links, cold starts and screen headers](deep-links-and-headers.md) — §8
  Deep links and cold starts, §9 Screen headers.
- [The native shell contract](native-shell.md) — §10 Native shell contract.
- [The native stack](native-stack.md) — the iPhone's and iPad's system navigation
  stack, where a web page is a pushed screen.
- [Verification, the settle, and interruption](verification-and-settle.md) —
  §11 Verification, §12 Focus, announcement and scroll, §13 Interruption and
  visibility.
- [Arriving with content, and drafts](content-and-drafts.md) — §14 Arriving
  with content, §15 Drafts.

The Navigation Transitions suite includes a desktop durable-attention journey:
it seeds a worker-classified trigger failure, opens it from the shared bell,
and proves the durable trigger selection opens that exact schedule's health
and Reauthorize controls after a reload. It also selects that real schedule
from the list, takes its detail Back, then browser Back, proving durable
selection does not create a stale history entry that reopens the detail. The
worker and alert-dispatch suites retain ownership of the failure transition and
delivery; this browser case owns the doorway.

## 16. Still planned

Everything the plan
([`done/2026-09-01-navigation-motion-system/overview.md`](../done/2026-09-01-navigation-motion-system/overview.md))
names is built and described in the chapters above, except these, each noted
where it belongs and listed here so nothing hides:

- The centred-panel rendering of a Flow on `split` (§7).
- Per-layer `useScrollMemory` on `split` and the second-scroller lint (§11).
- Further navigation changes remain subject to the route-action gate (§11).
- The remaining `NAVIGATION_KEYFRAME_ALLOWLIST` / `BESPOKE_DIALOG_ALLOWLIST`
  entries in `admin/test/navigation-gates.test.ts`: each is one conversion
  away from deletion, and the gate refuses new entries.

## Search in the sidebar

The rail omits its Search section when the web top bar or the native tablet
toolbar already gives direct access to search. If neither is visible, the
Search entry remains. The shared `/search` results page and phone navigation
remain available; the top search field still opens full results.

## Clients configuration in Admin

Channels (`/comms/accounts`, including details and the connect flow), Saved
replies (`/comms/saved-replies`) and Customer records (`/comms/crm-settings`)
belong to Admin's Client tools group. Existing URLs remain valid; their registry
rows use the Admin root and section, so cold links and reloads seed Admin,
top-level Back returns to Admin, and rail/native tab selection follows Admin.
Businesses, Locations, contact lists and merge suggestions remain Clients.
The settings sidebar and rail derive this ownership from the same registry.

The Admin sidebar starts directly with Agents, without a static Admin heading;
its navigation landmark retains the accessible name Admin.

Admin uses flat, direct content homes: Agents, Workflows, Computers, Usage + Billing,
Security, Apps and connections, Preferences, Appearance, People,
AI models, Client tools, Phone numbers and Email addresses (owners and admins), Advanced and Super users. Each home has one stable shared-library
icon. Its other destinations are vertical sections in the owning home body,
with headings, short descriptions, and actions; they do not become a second
route-tab strip. Advanced owns the tool registry and its separate Danger tab, whose label stays red
in the strip and the narrow-screen dropdown, selected or unselected. Super users is a separate
Admin menu entry immediately below Advanced, retaining `/admin/advanced/super-users`.
Its Back destination is Admin. Super users owns the other former lower-list controls;
its entire route family, including existing nested addresses, requires the live
app-wide super-user flag. Organisation ownership or administration never grants
that access. The registry and archive action keep their organisation permissions.
Super users also owns Models and levels (`/admin/advanced/models`, with its
place tab, search and page in the URL) and Model profiles
(`/admin/advanced/model-profiles`); Admin › AI models (`/admin/models`) keeps
where models run, for the organisation and for one team, in Models. Its
**Voice and audio** tab (`?tab=audio`, through `useTabParam`) owns this device's
local dictation download, enable switch and optional desktop sharing. It does
not depend on organisation/team settings. The microphone setup links to it.
Danger uses `/admin/advanced/tools?source=danger`; the old standalone route is removed.
Only admins of the selected team or organisation see its tab.
Selecting Danger hides the registry controls and makes no registry request.
Agents has shared route-backed Agents, Site agents (owners and
admins only) and Agent Store tabs. Their existing URLs remain valid; switching
tabs replaces the current entry, and each tab returns to Admin rather than
another tab. Mine, Shared and Built-in remain URL-backed list filters inside Agents.
Every agent row opens its page on About, which holds its settings; the list has no Message action.
An agent page's strip is About · Skills · To-dos · Sub-agents · Triggers · Advanced. Advanced's rows
open Documents, Memories, Access and Activity as tab values of their own (`?tab=memories`), so each is
linkable and survives a reload; opening one replaces the entry as any tab change does, and Back returns
to Advanced before it leaves the agent. Documents keeps
its own workspace without a Documents/Memories switch. The Agents header keeps
New agent as its creation action. Creation replaces the flow with the new
agent's conversation. A failed conversation open stays in the flow and retries
with the saved agent; it never redirects to the agent's detail page.
Workflows sits between Agents and Computers
in the Admin menu, opens `/admin/automations?tab=workflows`, and carries the
failed-workflow count. Schedules and triggers and Batch jobs remain available
on that existing Automations surface. Security is one page for everybody (`/admin/security`), with no selector between a personal and an organisation copy. Its first tab
is Access keys and its second is Nessie MCP, then a person's sessions; the
organisation's administrators also get SSO and, last, the audit log, and see
everybody's programs under their own on Nessie MCP. Existing key URLs and
`/admin/personal/security` redirect to it, preserving status filters.
Audit-entry links select `tab=audit` with their actor or action filter. Cold
Back targets from audit entries and MCP credentials select their owning tab.
Usage, customer billing and operational telemetry keep their existing
separate routes, data and entitlement gates under the combined home.
Computers is one shared Admin doorway because Admin and Your settings show the
same set of computers the reader can use; the existing
`/admin/personal/computers` route remains available and activates that shared
Computers home. The AI models home is one page for the organisation and the working team, while
Skills, Agent Store review and System tool feedback remain super-admin-only Advanced
destinations; Safeguarding (`/admin/advanced/safeguarding`, a case one level in) also
needs the safeguarding flag ([safeguarding review](../standards/safeguarding-review.md#the-reviewers-page)).
A supervised member's conversations open as a page at `/admin/people/:userId/conversations`
(`?conversation=` names one), one level in from People. Skills owns `/admin/advanced/skills`: category and pagination are URL state,
with nested skill bundles and document routes. Its Markdown editor is a nested
stage; history uses a dialog and a scoped cursor trail. Folder, category and
document navigation use the shared Back resolver, including linked references.
Tool feedback opens from the Super users home and uses one nested
report route; the list's query, tool, indexing state, sort, pagination and
similarity anchor are URL state, so reload and the navigation ledger's Back
restore the selected view. Retired HubSpot settings addresses redirect to
Apps; HubSpot has no dedicated sync or CRM-storage surface. The menu
retains existing routes and entitlement gates, so reorganization does not
grant access or change what a page displays.

Modal-owned phone action sheets read the enclosing overlay owner just as popovers do. They keep sheet motion and a focus trap, and use the modal-owned menu layer and Back precedence so the dialog underneath cannot intercept a menu choice.

Person-requested route changes use `navigation/useOpenRoute`; the shared
controller preserves state, replacement, relative paths and ledger origins.
Queued actions wait for transitions and expire when their location/team changes.
The consumer contract is `navigation/PhoneNavigationContext`, independent of
shell composition. Automatic redirects use the existing `useRedirect` owner.
Navigation browser runs exit 0 only after selected cases execute successfully,
1 for a failed case, and 2 for blocked prerequisites or an empty selection.
A blocked result must never be recorded as a passing journey.

## Computer monitoring

The shared session source filter and the monitor's `?view=sessions` doorway
follow [session source catalog](../testing/session-source-catalog.md). The
catalog replaces status shelves with source sections; native detail addresses
stay unchanged and carry `?source=`. T3 unavailability is explicit until the
original admitted catalog is bound. This source tranche has not passed its
rendered navigation journey.

The rail entry formerly labelled Dev is Computers (the stable root remains
`/dev`). Its large Computers heading folds the whole menu. COMPUTERS and
SESSIONS fold independently; live sessions have no additional status headings,
and IDLE and FINISHED remain folded shelves. There is no truncation footer.
Computer rows open `/dev/computers/:executorId`, owned by the Computers
section, rather than the Admin configuration page. On split layouts, the dashboard menu opens `/dev` itself; dashboard, Failing CI
and computer monitors are peer destinations and request no page Back beside the
pinned menu. Single-column layouts retain the shared Back to the Computers menu.
Switching computers replaces
the selected monitor and its readings; session addresses remain unchanged.
Failing CI opens `/dev/failing-ci` from its own Computers menu row on every
viewport. It has the same section gate and Back parent as the dashboard, and
reads the selected team’s GitHub app separately from fleet and computer readings;
[GitHub CI](../testing/github-ci.md) describes its connection doorway and device-local repository choices.
DeepTest opens `/dev/deeptest` from its own Computers menu row, with the same
section gate and Back parent. Its agreement (`/dev/deeptest/agreement`) and
example report (`/dev/deeptest/example`, a finding one level further in) return
to it. A security project opens `/projects/security/:projectId` from its row in
the Projects menu, a finding one level in; both belong to the Projects section.
The pages run on example data: see [DeepTest screens](../testing/deep-test-screens.md).
The computer icon carries green presence for online/draining and red for other
states, both in the menu and monitor header. The existing status text remains.
Known computer names and last-known presence restore from the team's scoped
device cache before the live inventory response. Successful reads replace the
list, including additions, removals and an empty inventory; saved labels never
grant access. See [saved reads](content-and-drafts.md#saved-reads-and-freshness).

The monitor follows SysMon's CPU/GPU history, memory, disk, uptime and top
process readings from signed executor reports. Distinct per-machine samples
are collected locally over the last minute and uploaded only while an entitled
person views that computer. The first requested upload includes that history;
updates follow every five seconds. Hidden tabs and covered retained screens stop
renewing the 15-second request, so abandoned views expire without a stop message.
The normal heartbeat omits readings while idle. Synthetic samples
exist only in the opt-in Dev fixture. Normal product pages show an explicit
unavailable state when no readings exist, and retained readings are marked stale.
Admin retains its
existing machine-configuration routes.

<a id="superuser-section-rollout"></a>

## Work team section visibility

Personal section order and project shortcuts come from Appearance → Sections,
with one per-user order for each selected team. The shared resolved list drives
the desktop rail, browser/native tabs and overflow; entitlement gates still apply.
See [Appearance navigation](../testing/appearance-navigation.md).

Team admins set work section defaults in Admin → People → Team section defaults.
All eight sections start enabled. Channels and Docs stay enabled. In an active
member’s details, choose Team default, Allow or Deny for each other section.
An explicit choice lasts until it is changed back to Team default. A default
change applies to everyone inheriting it, including people who join later.
Nessie stores only selected-team rules and stable subjects. The People screen
is linked from Team settings. A team administrator whose Admin section is closed
can also open People from Your settings → Appearance → Sections. Project and
client updates on open activity streams use the reader’s current section policy.

With the default policy, every signed-in work team member can open Finance (`/finance`) and Dev (`/dev`)
from the main navigation or a direct link. On phones, the section order
determines which destinations appear under More. Older native shells also offer
Finance from Clients. The Finance demo is available to work team members. Live
Finance reads require current team membership and the relevant grants. Its
sidebar shows Clients when the selected team's reader has access to customer
records or can configure their source, and shows Finance settings when a
settings section is available. A team administrator with delegated cash-book
permissions can assign roles in Finance settings › Access. Settings reached
from a payroll setup doorway returns to that payroll screen, while the direct
Admin address retains Admin as its cold-start parent. Dev shows the computers
and sessions the person may access.

Customer Credits and billing has one organisation home at `/admin/billing`, entered through current UOA manager capability or the in-context manager credit-shortage recovery. Personal Usage is no longer a member billing menu; retained deep links reach the same manager gate. Cycles and invoices are detail doorways and carry an explicit read-only mode when selected. Ordinary members use the nonfinancial Ask control in their work. See [organisation billing](../standards/organisation-billing.md).

## Channels Inbox and Connected Mail

`Channels › Inbox` groups live mailboxes and channel triage under `/channels/inbox` (`channels` section):

- **Overview and scoped triage.** `/channels/inbox` (depth 1, parent `/channels`) renders connected accounts alongside unread channels; `/channels/inbox/unread` (with `?section=` and `?channelId=` drill-down), `/channels/inbox/threads`, `/channels/inbox/direct`, `/channels/inbox/shared`, and `/channels/inbox/projects/:projectId` (depth 2, parent `/channels/inbox`) scope the unread feed cleanly without cross-highlighting unrelated sections.
- **Connected mailboxes.** `/channels/inbox/all` (depth 2) merges readable accounts, `/channels/inbox/mail/:source/:accountId` (depth 2, `folder`/`filter` intent) opens one account, `/channels/inbox/mail/:source/:accountId/threads/:threadId` (depth 3, `splitInline`) opens a conversation, and `/channels/inbox/mail/compose` plus `/channels/inbox/mail/:source/:accountId/compose` (origin-parented Flow) compose replies, forwards, and new messages. Legacy `/mail/...`, `/threads`, and `/unread-messages` addresses redirect into `/channels/inbox/...`.
- **Settings and native fallbacks.** "Connect email" targets `/settings/accounts`; per-account reconnect and mailbox settings open `/admin/connections/mailbox:<id>` for shared mailboxes and `/settings/accounts/(mailbox|comms):<id>` for personal mailboxes. Routes carrying `?agentCard=` or `/channels/inbox/unread?channelId=` bypass native Inbox presentation and fall back to the web stack.

## Family shell

A team whose interface is `family` (`useTeamInterface()`, `data-shell="family"`;
see the [family build contract](../plans/2026-11-17-family-teams/as-built.md))
gets the family frame and none of the work chrome. It is the same framework,
given a different section list and frame:

- **Sections.** Home, Chat, Lists, Calendar, Notes, Helpers, Safe and Parents,
  then Me (reached from the person's picture) and Setup (no entry). They are
  declared once, in order, in `admin/src/navigation/family-sections.json` and
  `family-sections.ts`, with who may open each. Every address starts with
  `/family` (Home is `/family`, the others `/family/<section>`), which no work
  route uses. Their surface sections are `family-<section>`, each a tab root.
- **One folder per section.** `admin/src/family/<section>/` holds the section's
  `routes.tsx` (its route factory, its pages declared with `lazy()` from the
  folder's own `index`), `surfaces.ts` (its registry rows) and its pages.
  `family/shell/routes.tsx` composes the route factories and
  `navigation/family-surfaces.ts` gathers the rows; the totality, code-splitting
  and layer gates find each section's files from the JSON list. A section adds
  a screen by adding a route and a row in its own folder, nothing else.
- **The frame.** `AdminShellLayout` keeps its session gate, section gate and
  navigation providers, and for a family renders only the pathless
  `FamilyShellLayout` route (`family/shell`): the rail beside the screen wider
  than a phone, the bottom tab bar (four sections and More) on a phone, and the
  shared `PhoneNavigationViewport` for the screens, so push, Back and cold-start
  seeding behave as in the work shell. Tabs, rail entries, More rows and the
  picture select their section through the tab ledger (`selectTab`), falling
  back to `useOpenRoute`. Screens draw the one `ScreenHeader` (through the
  family `FamilyPage`); its `PhoneNavigationButton` shows Back wherever the
  resolver has one, and the section-menu button only in a shell with a drawer,
  so a family's nested screens get Back and its roots no menu button. The
  family frame has no Help rail.
- **The gate.** `SectionFeatureGate` asks `useSectionFeatures()`, which answers
  for the selected team's interface: in a family only the family sections the
  person may open (Safe and Parents are for the team's admins), with family Home
  as `home`; in a work team the sections allowed for that member, with
  `/channels` as `home`. A route outside the list is replaced by `home` before
  any of its pages mounts, so a work address in a family lands on family Home
  and a family address in a work team on the work home. Before Home, the gate
  asks `familyAddressOf` (`navigation/family-addresses.ts`) for the family
  screen a work address names, through `useSectionFeatures().landingFor`:
  alerts, push, links in messages and the consent return are written for every
  team, so a conversation (`/channels/…`, its reply threads, `?messageId=`
  kept) opens in Chat, a supervisor alert (`/admin/people/:id/conversations`)
  opens the child's chat in Parents, Settings › Accounts or Profile opens Me,
  a board or a project's document opens Lists or Notes, and an agent opens
  Helpers. A mapped screen the person may not open is caught by the same gate
  and lands on Home. A supervised member
  will be hidden from a section by setting `supervised` in `familyViewer`; each
  section already declares whether a supervised member sees it.
- **Native tabs.** `NativeNavigationTabsBridge` publishes the same items, so a
  family's message is `{ type: 'nessie:navigation-tabs', tabs: [{ id:
  'family-home', path: '/family', title: 'Home' }, …] }`, in order and in the
  reader's language, ending with Me. The mobile shell's `parseNavigationTabs`
  accepts only its built-in work ids and requires `channels`, so current native
  apps refuse the family list and keep their work tabs until that parser
  learns the family ids and icons. Their More button opens the family's More
  sheet through `__nessieToggleTabMenu`.

The headless journey is `pnpm --filter @nessie/admin test:e2e:family-shell`;
the focused checks are in [the family shell gates](../testing/focused-gates/family-shell.md).
