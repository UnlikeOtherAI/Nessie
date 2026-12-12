# Agent To-dos: one list and individual administration

Implemented 2026-10-02. The browser flow and its fixture boundary are documented
in [the evaluation guide](../testing/personal-todos-e2e.md).

The owning surface is Agent → To-dos. Its table is the doorway to each
to-do and template; an individual to-do also offers Make template.

## List

Render one table, with no expanded checklists or separate template section.
Each row shows its name, a Template pill when applicable, status, completed
steps versus total (or template step count), updated date, and a trailing
chevron. The name and row doorway open the individual record. Use the shared
admin table viewport without fullscreen expansion, and `PaginationFooter`
with its page position, result range and 10/25/50/100 page-size selector.

The combined inventory is server-paginated with the shared cursor contract
and an entitlement-scoped total. Page state belongs in the URL through
`usePagedList`; detail Back restores the list and its page. Both kinds share
a deterministic creation-date order. Personal and built-in agents retain
their requesting person's private scope; ordinary agents retain their
existing authorized inventory. Counts must obey those same predicates.

## Individual records

Open one record through the navigation framework, with a named Back doorway
to the agent's To-dos tab. To-do details retain step status updates, Run now,
channel selection, cancellation and the conversation link. Template details
retain editing, archiving, proposal status and authorized scheduling. No
operational controls appear as repeated controls in the inventory.

## Shared creation dialog

One New to-do action opens the shared Dialog. The form has a name, ordered
steps and a Save as template switch. Off creates a standalone to-do; on
creates a reusable template. Template-only description is presented when
applicable. An existing active template can supply the steps for a new
instance without requiring a template to create a standalone to-do.

Make template opens the same form with template mode and the to-do's title
and ordered step instructions prefilled. Saving creates a separate template.
Progress, notes, execution/thread references and completion metadata are
not template content; the original to-do retains its identity and state.
Existing authorization and optimistic template-version checks still apply.

## Verification and delivery

Two Luna implementation tranches own the API contract and the UI respectively;
a third Luna tranche owns headless rendered-flow evaluation. Each works in a
dedicated worktree and pushes its scoped commits. Integration audits the
complete brief, all seven locale catalogs, shared navigation and pagination,
authorization, relevant package checks and desktop/phone browser evidence.
One integrated PR is merged only after required checks pass.

All surfaces must work in responsive iPhone layouts. Verify 320, 390 and
430px widths as well as desktop: names, Template pills, statuses and row
doorways remain readable; pagination wraps; detail instructions are readable
without hover; the dialog scrolls within the viewport and its actions stay
reachable. Evidence is saved outside the disposable worktrees.
