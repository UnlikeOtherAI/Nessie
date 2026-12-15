# Help/Chat and WebMCP audit — agents and admin tools

This note records the Agents, Site agents, Agent Store, Automations, Apps and
connections, Computers, Skills, tool-feedback, and executor-session surfaces
reviewed for the full-app Help/Chat and current-page WebMCP audit. It separates
live read-only observations from fixture and source coverage; none of these
evidence tiers stands in for another.

## Live read-only pass

On 21 October 2026, the signed-in production Chrome profile showed the selected
team as UnlikeOtherAI and the viewer as its administrator. The isolated audit
tab opened `/admin/agents`, `/admin/site-agents`, `/admin/automations`, an
existing trigger detail, and `/admin/apps`. The pass opened Website Support's
agent settings, read a stopped schedule's health and delivery history, opened
the blank Site agent setup form, and cancelled it. It did not send messages,
save forms, change a team or role, run an automation, connect an account, pair a
computer, publish, delete, or alter credentials.

Observed:

- The Agents list exposes Agent Store, Automations, and New agent in its
  header. The selected Shared list opened agent settings through a labelled
  row action. The agent settings page showed Identity, Model, Access,
  Ownership, and delete controls. The model choices briefly rendered as
  “Loading the choices…” during this visit; this was not retried or treated as
  a confirmed failure.
- `/admin/site-agents` loaded the team's existing “Nessie Help” setup. Its
  Add site agent action opened a blank form with product name, site address,
  setup notes, Cancel, and Save setup. Cancel returned to the list with no
  write. The Admin sidebar had no Site agents entry, and the Agents header had
  no Site agents action; this visit reached the page by its known URL.
- The Help drawer on Agents and Site agents displayed: “This page has no
  written help yet. Choose Chat to ask for help.”
- Automations exposed Schedules and triggers, Batch jobs, and Workflows, plus
  status/type/agent/project filters. A stopped schedule displayed the identity
  reauthorization reason, a Reauthorise action, its target and cadence, and
  recent deliveries. No recovery action was taken.
- Apps exposed Verified by Nessie and Public store, with integration links and
  account/company-connection entry points.

The browser's native screenshot path timed out while capturing the live Site
agents screen (`Page.captureScreenshot`, five-second wait). The shared tab
screenshot API later saved a 1920×889 production Agents view to the external
evidence directory. This is a live-before reference, not a viewport-matched
base screenshot; the integration run owns matched base/final captures. The
local Site agents fixture also has an external screenshot runner described
below.

## Reachability fix

The Site agents surface owns setup at `/admin/site-agents`, and its own list
opens each installation. The production Admin sidebar and Agents header had no
in-context doorway. The Agents header now links to Site agents beside its
existing Agent Store and Automations links, using the existing translated
`shell.adminNav.adminNavigation.items.siteAgents` label. The rendered
`agent-setup` fixture now follows that action to the actual `SiteAgentsPage`,
checks the page heading and Add site agent action, and returns to the selected
Agents list. It exercises the header's overflow menu when the action is not
visible on the bar. The fixture takes a doorway screenshot at desktop and phone
widths; set `AGENT_SETUP_SCREENSHOTS` to an absolute directory outside the
worktree to retain it.

The production observation above predates this code change. Matching Before
and After screenshots and executed outcomes are recorded in the
[21 October verification report](../reviews/2026-10-21-site-agent-app.md).
The public product page remains a secondary doorway.

Help also has no authored page-specific content on the two live pages observed.
The global Help/Chat owner is shared with the other audited surfaces; page
content or capability-index changes belong with that shared owner. This note
does not create duplicate page-specific help implementations.

## WebMCP action inventory

The production pass established manual reachability only. It did not inspect a
WebMCP catalog or dispatch a catalog reference, so none of its clicks count as
WebMCP proof. The generic DOM tools count only when the shared evaluator confirms
the visible element is in the current catalog and dispatches the ordinary page
action. The audit integrator owns that reusable assertion.

| Rendered owner | Enabled action controls to include in catalog/ref proof | Evidence so far |
| --- | --- | --- |
| Agents list header | Agent Store, Automations, Site agents, New agent; responsive More page actions menu | The fixture now inspects its rendered control inventory against observed refs and required operations, then uses `page_click` to open Site agents on desktop and through the phone More menu. The root integration run will record the result. |
| Agents list rows and tabs | Mine, Shared, Built-in; open each permitted agent; delete and its confirmation | Existing `agent-setup` fixture covers tab and open navigation. Production source exposes Delete only when permitted. Do not treat this audit's row opening as a catalog pass. |
| Agent detail | Identity fields, section navigation, open conversation, to-dos switch, ownership transfer, delete confirmation; tabs for instructions, knowledge, tools, email, communications and to-dos where available | Existing focused journeys cover individual owners; comprehensive current-page catalog/ref proof not observed. Destructive and access-changing actions need their normal confirmation/authorization boundary. |
| Agent Store and publish flows | Search/view selection, listing/detail navigation, install configuration, publish/review/withdraw/remove actions | Existing store fixture journeys cover rendered behavior. No catalog/ref receipt from this pass. |
| Automations | Tabs, status/type/agent/project filters, trigger open, new trigger, detail edit, delete, reauthorization; batch-job and workflow actions | Live pass manually read the list and detail only. It did not activate run, edit, delete, or reauthorize. Catalog/ref proof pending. |
| Apps and connections | Store tab, catalogue/detail links, add app, account and company connection entry points, connection recovery actions | Live pass read catalogue links only. It did not connect or change credentials. Catalog/ref proof pending. |
| Computers and executor sessions | Connect/new, row/detail navigation, session actions, access and pairing controls | Not exercised live; use existing focused fixture journeys. Never prove security/access actions by dispatching them in production. |
| Skills and tool feedback | Skill category/document navigation, editor and history controls, feedback filters/sort/pagination/detail actions | Not exercised live; use existing focused fixture journeys and the shared current-page evaluator. |
| Site agents | Add, row open, save setup, cancel, delete confirmation | Production list, blank form and Cancel were manually observed. Existing local journey exercises create/update/delete on synthetic data. Catalog/ref proof pending. |

This inventory is a verification checklist, not a second per-page capability
catalog. Apply the shared rendered-owner assertion to each visible control;
do not count a hidden control, an available route, or a manual click as proof.

## Coverage and focused local gates

Existing coverage already supplies durable rendered journeys for the assigned
surfaces. Use the focused-gates and browser-suites catalogs for prerequisites
and exact commands; browser suites run locally, never in CI.

| Surface | Existing focused coverage |
| --- | --- |
| Agent list, new flow, and settings | `test:e2e:agent-setup`, `agents-list-state.test.ts`, `agents-nav-designer.test.ts`, `agent-setup-*` tests |
| Agent Store, listing, publish, and install | `test:e2e:agent-store`, `test:e2e:agent-store:apps`, `test:e2e:agent-store-real`, focused `test:agent-store` server gate |
| Agent communication, mailbox, and to-dos | `test:e2e:agent-communications`, `test:e2e:agent-email`, focused mail journeys, and [agent todo lifecycle](agent-todo-lifecycle.md) |
| Triggers and durable alert doorway | `test:e2e:agent-triggers`, focused trigger tests, and the Navigation Transitions desktop trigger-health journey |
| Batch jobs and workflows | `test:e2e:task-sets`, `test:e2e:workflow-designer`, `test:e2e:workflow-classifier`, workflow delivery/recovery focused gates |
| Apps, integrations, and connections | `test:e2e:agent-store:apps`, `test:e2e:app-connection-recovery`, connection and account focused gates |
| Computers and sessions | `test:e2e:computers-home`, `test:e2e:computer-access`, focused `test:executor-sessions` gate |
| Platform Skills and tool feedback | `test:e2e:platform-skills`, `test:e2e:agent-skills`, `test:e2e:tool-feedback`, `test:platform-skills` server gate |
| Site agents | `test:e2e:site-agents`, `test:site-agents`, and `test:e2e:site-agent-pilot` |

The Site agents browser journey uses the actual pages, facades, shared DataTable,
and navigation controller. It covers empty, returning, create, detail, denied,
and no-team states, the setup script, save feedback, the delete confirmation,
and return to the updated list. Its API is stubbed. The local save path is
`SITE_AGENTS_SCREENSHOTS` outside the worktree; the production browser pass above
did not write or persist any fixture data.

## Boundaries for future reruns

For every list, confirm the selected team is the query boundary and inspect
whether rows expose only permitted actions. Follow a row to its detail, inspect
tabs, menus, dialogs, and nested routes, then use the visible Cancel or Back
control. Do not submit production forms or activate actions that send,
re-authorize, run, pair, publish, delete, or change access. For WebMCP, verify
the shared rendered owner and its ordinary state/action callback; route totals
and source inventories do not prove a visible control works. Record live
readback separately from fixture receipts and model/provider evidence.
