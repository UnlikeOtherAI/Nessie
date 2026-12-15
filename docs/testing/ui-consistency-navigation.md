# UI consistency: navigation and forms

## Implemented surfaces

- Ordinary visible ScreenHeader Back uses the shared route resolver at every
  viewport. Explicit flow and panel owners preserve their local actions.
- Mail compose preserves chat/thread origins; cold links use the account
  fallback. Phone mail accounts display the message list, with reading on the
  thread route; split layouts retain the workspace reader.
- Access rules use a shared table with create Dialog and SettingsPanel footer.
- Operator News uses a shared table, create/edit Dialog and exact client paging
  over the complete authoritative catalogue. This small configuration index
  deliberately reads every article; operational histories remain server paged.
  Image staging, publication, deletion and error state remain in the editor.
- Backlog iteration creation uses the shared Dialog. Saved replies use the
  selected team's space, shared table and document editor doorway. Their search
  contract has a continuation cursor without totals or filtered page counts,
  so its bottom action honestly loads more documents.
- Organization headings and touched executor-session controls have all seven
  translations. Tool details use the available page width.

## Durable checks

`test:e2e:connected-mail` includes phone, tablet and desktop account Back and
Forward, filter/private-search retention, cold reply compose, and chat-origin
reply flows. It exercises the real shell with intercepted provider boundaries;
no real email is read or sent. Fixtures explicitly include the Clients menu's
counts and lifecycle APIs and fail on unhandled API requests.

`navigation-layout.test.ts` covers cold compose and nested Clients fallback
chains. `phone-navigation-stack.test.ts` covers same-depth thread/compose origin
retention and reverse transition payloads. The announcements database runner
uses the new Dialog entry points.

## Footer ownership

Contacts, CRM records and Suggestions each own a scroll body and PageFooter;
the filter toolbar is content inside that body. Agent to-dos owns the same
frame in both agent and channel tabs. Workflow installation history uses the
column footer, with its paging hook in the column's owning page.

Personal Security uses Devices and Programs tabs, each with one bottom pager.
A local account opens Change password from the header Dialog. SSO accounts keep
the identity-provider explanation. The device table identifies the current
device; session identifiers, issue timestamps and redirect flags were removed
because they do not support a security decision. Pairing code links select
Programs and keep the existing consumed-intent review. Personal mirrored routes
continue through usePersonalSettingsPath.

## Verification status

Admin TypeScript, touched-file ESLint and seven-locale translation lint pass.
Connected-mail screenshots cover phone/tablet/desktop real-shell journeys.
`test:e2e:navigation-forms` verifies Policy, News and personal Security bottom
geometry and paging at 390, 820 and 1440 pixels, plus Dialog error retention and
successful fixture writes. Saved replies checks deliberately list a foreign
team first, assert only the selected team's space is searched and prove honest
incremental loading. The focused `node e2e/navigation-forms/saved-reply.mjs`
headless check creates an owner-written reply and verifies that publication pins
exactly the returned version; it never rereads a newer version at click time.
Screenshots are inspected from
`admin/e2e/screenshots/navigation-forms`.
`test:e2e:cold-clients` exercises an unavailable-provider nested CRM record
cold link in the real shell at the same widths and verifies the declared
Records fallback, including its next Businesses doorway.

The announcements database runner has been updated but has not been executed
against a dedicated database in this tranche. Native physical-device gestures
and real provider writes are not claimed. Executor-session children are
verified by the full headless executor-coding-sessions suite, including terminal
updates, viewer add/remove, revoked access, external native session overview and
Back/Forward. The expanded suite reaches session 203 and returns to page two
at 390, 820 and 1280 pixels. Screenshots live in
`e2e/screenshots/executor-coding-sessions` and the phone table was inspected for
visible chevrons, inline status and bottom paging.

The executor-manage database Turbo run passes all 169 tests with zero skips.
Its new pagination regression verifies tied reported timestamps, all 203 rows,
exact reverse traversal, both machine scopes and the existing reader boundary.
Executor-manage builds; admin and API TypeScript checks pass. The paged
session facade preserves its prior zero retention after unmount through the
existing paged-list query options.

The actual-shell index runner also covers the Research route: its loaded empty
state retains a bottom pager and a screen heading, and Back reaches Knowledge
at phone, tablet and desktop widths. Other Knowledge panes keep their existing
stage-owned Back actions; standalone product document views publish the route
header through the same shared component.

The navigation forms fixture also renders the Backlog sprint Dialog at 390,
820, and 1440 pixels. It verifies that a failed create retains the sprint name
and that retry closes the Dialog and inserts the saved sprint into the
planning list. Screenshots:
`admin/e2e/screenshots/navigation-forms/backlog-dialog-*.png`.

## Nested list and tab footers

Run `pnpm --filter @nessie/admin test:e2e:navigation-footers` with the worktree's assigned port pair. The isolated API fixture renders the actual Contacts page (Contacts, CRM Records, and Suggestions), AgentTodosTab, and WorkflowInstallationDetail in its owning ColumnBrowserColumn footer. At 390, 820, and 1440 pixels, each has 63 rows: Next reaches rows 26 and 51, Previous restores rows 26 and 1, the footer remains outside row scrolling at the viewport bottom, and a row opens its existing destination. Screenshots live in `admin/e2e/screenshots/navigation-footers/`.

Security owns capture of the pairing-link intent and passes the captured code to Programs. Its tab selection waits for the framework's replacing intent strip to settle; a consumed arrival selects Programs only once, so the reader can subsequently return to Active sessions. The rendered check verifies the original code reaches the pending-request read, is stripped from the URL, and opens the pairing decision. The owner acknowledges the capture when Programs first offers it: closing the decision, selecting Active sessions, and remounting Programs does not replay that code. A fresh explicit pairing-link arrival still opens its new decision.


## Integrated verification

The actual-shell index runner covers Feedback, pricing, Teams, Statuses,
Agents, Triggers, Computers, Projects and Research at 390, 820 and 1440 pixels.
It checks forward and reverse paging, page-size changes, fixed footer geometry,
loaded empty states, and absence of page overflow. Its typed fixtures validate
the new index response contracts. Screenshot inspection includes the narrowed
tablet content beside the sidebar, and independently configured cached-input
and cache-read prices. Connected-mail was rerun on the integrated branch.

The integrated admin Turbo suite passes 2,988 tests without skips; full
repository lint passes all 44 tasks. The index database tests and executor
management suite use an isolated disposable database; their full results and
the completed brief audit are in
[the completion record](../done/2026-10-02-ui-consistency.md).
