# Help/Chat app audit: admin and settings

Executed results, screenshots and incomplete production coverage are recorded
in the [21 October verification report](../reviews/2026-10-21-site-agent-app.md).

This audit covers the admin, personal, organisation and team settings surfaces
owned by the admin tranche of the app-wide Help/Chat evaluation. Route
classification comes from `admin/src/router.tsx`,
`packages/schemas/src/site-agent-routes.ts` and the navigation surface modules.
Every classified route mounts the same current-page tools from
`SiteAgentProvider`; this document records route families and the rendered
actions that still need proof. A route template is reachability metadata, not
proof that its visible actions work.

## Route coverage

| Route family | Routes | Visible actions to prove |
| --- | --- | --- |
| Admin landing and overview | `/admin`, `/admin/overview` | Open an overview doorway and return with the screen's Back action. |
| People and teams | `/admin/people`, `/admin/teams`, `/admin/teams/:teamId` | Change scope or tabs, open a roster/team row, operate a safe detail control, return to the same list. Keep team data fenced to the selected team. |
| Organisation profile and model settings | `/admin/organisation`, `/admin/models`, `/admin/models/choices`, `/admin/models/profiles` | Change a tab/filter, open a model choice/profile, inspect its detail, and use a safe cancel or reversible preference action. Do not alter production model policy. |
| Shared connections | `/admin/connections`, `/admin/connections/:accountId` | Open a connection detail and exercise a read-only detail tab or a safe cancel path. Do not authorize, disconnect or rotate a real account. |
| Shared keys | `/admin/keys` | Inspect the list, open a safe create/edit dialog, and cancel. Never create, copy, rotate, delegate or revoke a real key. |
| Usage and billing | `/admin/usage`, `/admin/billing`, `/admin/billing/cycles`, `/admin/billing/invoices` | Change a filter/period, open a cycle or invoice detail, and return. Never purchase, start checkout, or change a billing plan. |
| Organisation security and audit | `/admin/security`, `/admin/security/audit/:entryId`, `/admin/security/programs/:credentialId` | Change a read-only audit filter, open an entry/program detail, and return. Do not change security defaults or credentials. |
| Advanced organisation operations | `/admin/advanced/access-rules`, `/admin/advanced/announcements`, `/admin/advanced/pricing`, `/admin/advanced/model-levels`, `/admin/advanced/telemetry`, `/admin/advanced/health`, `/admin/advanced/push`, `/admin/advanced/debug` | Exercise read-only filters and safe open/cancel dialogs. Do not publish announcements, change policy/pricing, mutate push credentials, or reveal session secrets. The Tools registry, tool feedback and platform skills are owned by another tranche. |
| Phone and email administration | `/admin/phone-numbers`, `/admin/phone-numbers/new`, `/admin/phone-numbers/applications/:applicationId`, `/admin/phone-numbers/:numberId`, `/admin/teams/:teamId/phone-numbers/:numberId`, `/admin/email-addresses`, `/admin/email-addresses/new`, `/admin/email-addresses/:accountId` | Open list/detail/new forms, fill non-sensitive fields, and cancel. Do not provision numbers, connect mailboxes or save provider credentials. |
| Personal profile and preferences | `/settings/profile`, `/settings/notifications`, `/settings/appearance`, `/settings/status`, `/settings/status/:statusId` and the corresponding `/admin/personal/*` routes | Open a status detail; exercise a reversible preference control and save only test-owned, non-sensitive data. Do not upload files or change security defaults. |
| Personal model, keys, usage and security | `/settings/google`, `/settings/google/:accountId`, `/settings/hubspot`, `/settings/keys`, `/settings/usage`, `/settings/security`, `/settings/security/programs/:credentialId` and corresponding `/admin/personal/*` routes | Open details and inspect filters; use safe cancel flows only. Do not connect providers, issue/revoke keys, or change security defaults. |

`/settings/accounts*` and `/admin/personal/accounts*` are shared connected
account screens. The Comms account detail and account mutations belong to the
Clients tranche; this tranche must not claim their rendered coverage. Personal
computer routes and the shared computer registry belong to the Computers
tranche. Agent, App, Automation, Workflow and Tools registry routes are also
outside this audit.

## Generic action contract

The shared DOM tools are the action path for the ordinary controls above:

- Buttons, links, tabs, menu items and controls with supported ARIA roles are
  inspected as visible controls and activated from the latest observed ref.
- Labeled text fields and text areas use `page_fill`; native selects use
  `page_select`, with options paged from the current visible control.
- Menus and dialogs are foreground roots. While one is open, the current-page
  observer only exposes the foremost visible business overlay; `page_back`
  follows the existing navigation Back contract.
- Inspection omits password/private fields and values. A dispatch receipt is
  not evidence that a save or server mutation succeeded; the rendered state
  must show the expected result.

This contract does not justify a route-specific adapter where the page already
uses standard controls. Custom controls require a rendered check through their
actual accessible owner. In particular, inspect their open, selected, disabled
and error states; source presence alone does not prove the custom control is
usable by Help/Chat.

## Known boundary and evidence status

The shared observer explicitly reports `input[type=file]` as a `file_input`
gap and refuses file dispatch. In this route family that includes appearance
theme upload and organisation logo upload. The advanced Push setup uses
credential files (`.p8` and JSON), which remain excluded from this evaluation.
The audit must not create an alternate file transport or use real credentials
to make those controls appear supported.

Source inspection confirms route templates and generic control integration; it
does not establish that every route renders, that each accessible name is
accurate at runtime, that a dialog owns the foreground root, or that a user
action persisted. Rendered evidence is required for those claims. The live
evaluation should use the signed-in UOA team only for read-only navigation and
safe open/cancel flows. Record source, fixture and live evidence separately,
and keep screenshots outside disposable worktrees.

The existing `packages/site-agent-browser/test/host-page.test.ts` covers page
retirement when the supplied root changes, but does not directly test
`siteAgentHostRoots` choosing the foremost dialog, menu or picker. The rendered
overlay case below is therefore required; the route/root callback unit test is
not evidence of overlay isolation.

## Rendered case plan

Run headless at desktop and 390 px after the browser host and authenticated
fixture/team are available. Capture a matching base screenshot and final
screenshot for any UI fix. Use test-owned non-sensitive data only.

1. From Admin, open Overview, follow a People or Teams doorway, open a detail,
   and return through Back. Confirm the resulting page title and list state.
2. On People, change its scope/tab without crossing team boundaries; on a team
   detail, switch tabs and return to Teams.
3. On Models, Connections, Keys, Usage, Billing and Security, exercise each
   visible tab/filter and one list-to-detail route where present. Keep mutations
   at safe cancel points.
4. On phone/email administration, open the new form and a detail, inspect
   labels and disabled states, then cancel or return without provisioning.
5. On personal settings, open a status detail, change a reversible local
   preference, and verify the saved value in the rendered page. Use only a
   test-owned preference and restore it after the case.
6. Open one ordinary dialog and one picker used by admin/settings. Confirm the
   inspection contains the overlay's controls but not the covered page's
   controls; after closing it, confirm the page controls return.
7. Check file controls report the explicit unsupported gap, with no attempt to
   open a native picker or transfer bytes.

The app-wide evaluation owns the final rendered run and screenshot evidence;
this route/control matrix is not a substitute for those receipts.

For native live advertisement coverage on this and other route families, use
the manual [live button census](site-agent-live-button-census.md). It follows
the same route templates, inspects real installed-Chrome WebMCP registrations,
and records only sanitized route-template/count receipts.
