# Site Agent Clients and Comms evaluation

This area owns the Clients and Comms part of the app-wide Help/Chat review. The rendered route families are declared in [`admin/src/router-clients-routes.tsx`](../../admin/src/router-clients-routes.tsx), composed into the shared navigation registry by [`admin/src/navigation/clients-surfaces.ts`](../../admin/src/navigation/clients-surfaces.ts) and [`admin/src/navigation/connected-mail-surfaces.ts`](../../admin/src/navigation/connected-mail-surfaces.ts). The route-template totality check in `admin/test/site-agent-pilot.test.ts` establishes that every authenticated route has a procedure identity and current-page adapter; it does not establish that each control works.

## Current action owners

Most controls in this area use the shared visible DOM tools: inspect, click, fill, native select, scroll, Help/Chat, Back, and the registered WebMCP index. Those tools call the existing control or mutation handler in the rendered UI. They do not provide a second client API. The page root is the body until a visible dialog, menu, or popover is foreground; while an overlay covers the route, only the foremost overlay is observed. See `packages/site-agent-browser/src/host-page.ts` and `packages/site-agent-browser/src/observer.ts` for these shared boundaries.

The newsletter email builder has an explicit owner in `admin/src/components/features/comms/newsletter/builder/newsletter-site-agent.ts`. It reads only visible preview blocks, requires a fresh observation and ordinary builder selection/permission checks, and applies through Puck's existing change/autosave path. It cannot send or schedule a campaign. The sanitized connected-mail HTML reader has a read-only text/link owner in `admin/src/components/features/mailbox/useEmailHtmlSiteAgent.ts`; compose and ordinary mail controls remain the page's visible DOM controls.

## Headless cases

Run these against actual Clients components with a clearly test-owned fixture team and synthetic rows. Use the normal UI and facades, not direct API mutation or database writes from the browser. At minimum run the list/detail, form/modal, custom editor, and mailbox cases below at 1280 px and 390 px. For each case retain the route, request text, inspected controls, action and visible result in the test receipt. Capture screenshots outside the worktree and include only synthetic content.

| Surface | Safe journey | Evidence to retain |
| --- | --- | --- |
| Channels and account detail (`/comms/accounts`, `/comms/accounts/:id`) | Open a synthetic account from the list, inspect its detail sections, and return through Back. Open Add channel and cancel. | The list row opens the selected account; the account sections and Back target are visible. The dialog is the only inspected root while open and its Cancel closes it. |
| Website chat (an account detail variant) | Inspect the visible settings tabs and preview controls. Change a test-only draft field only if the fixture explicitly owns that configuration, then observe its normal save state. | Inert preview content is excluded; only the working editor controls are actionable. No external chat installation is changed. |
| People and CRM (`/comms/customers`, customer/record detail, `/comms/businesses`, `/comms/locations`, object/field/model routes) | Filter/search the fixture list, open one synthetic row, use a reversible edit on that test-owned record, then return. Open add-contact or create-record dialogs and cancel. | Search/filter values and URL state match; the selected record is the one opened; ordinary form save/error state is visible. Team scope stays within the fixture team. |
| Contacts import (`/comms/customers`) | Open Add contacts, inspect the source and mapping steps, then cancel before executing an import. | The file chooser is identified as a human step; no file is injected or customer records created. |
| Contact forms (`/comms/contact-forms`, `/comms/contact-forms/:formId`) | Open a synthetic form, switch Form/Embed/Messages, edit its test-owned name, verify the save state, then return. Open Delete and cancel. | Tab and Back behavior, rename persistence, and foreground-dialog isolation are visible. No public form is published or deleted. |
| Newsletter (`/comms/newsletter`, campaign/form detail, campaign content) | Open a test-owned draft, inspect its details, edit one visible builder block through the ordinary builder owner, wait for autosave, and return. Open send/schedule confirmation and cancel. | The selected preview block changes and autosave reports its state. No send, schedule, test-send, or signup is executed. |
| Newsletter pictures | Open the existing picture picker and inspect available choices. Treat local upload as a human step. | Existing picture selection uses the ordinary picker; `PicturePicker`'s `input[type=file]` is not exposed as a model file-transfer operation. |
| Saved replies and translation (`/comms/saved-replies`, `/comms/translation-settings`) | Open a test-space reply edit, change a draft-owned value if present, and cancel or return. Inspect language choices and cancel without saving account preferences. | Native selects expose option values and custom language pickers expose their visible choices. No shared reply is published and no user preference is changed during the live evaluation. |
| Connected mail (`/mail`, account, thread, compose) | Open a synthetic mailbox/thread, inspect sanitized message text and links, open a draft compose/reply, then cancel or navigate Back. | Reader text comes only from the rendered sanitized document. The compose fields are visible and filled only with synthetic fixture content. No Send action is activated. |

## Known human-only operation

The generic observer can report `file_input` as a scan gap, and its click tool can open a native file chooser, but it has no file-transfer operation. This affects CSV/XLS/XLSX/ODS imports in Contacts, JSON import in Saved replies, and image upload in the newsletter builder. Do not describe a task that requires selecting one of these local files as completed. A live evaluation may inspect the UI and then stop at that chooser; a Playwright fixture may supply a synthetic file directly only when testing the application upload behavior, and must keep that fixture separate from the Site Agent's available actions.

## Execution prerequisites and exclusions

The rendered/live run needs the usual authenticated session, a selected test-owned team, seeded synthetic Clients rows, and the root-owned browser evaluation setup. Connected-mail cases additionally need a synthetic mailbox/thread. Newsletter cases need a draft campaign with a visible builder block. The live production team is suitable for read-only inspection and opening/cancelling dialogs only; do not edit real customers, create records, import contacts, save shared replies, change user preferences, connect/disconnect accounts, publish forms, send or schedule mail/newsletters, or select any outbound confirmation.

The CRM records journey now adds an SDK-backed rendered-control audit to its
real CRM route fixture. It installs the same `createPageTools` adapter over the
actual admin page, independently enumerates visible foreground DOM controls,
and checks that each supported control has a distinct observed ref and the
operations expected by the DOM adapter. It inspects contacts and business
lists, contact and business details, the add-contact modal, a merge-review
dialog, and business creation; it exercises fresh WebMCP refs for list/dialog
actions, a CRM field edit, and creation through the normal form callback. The
runner remains `pnpm --filter @nessie/admin test:e2e:crm-records` and can save
its existing synthetic screenshots using `CRM_SHOTS_DIR` outside the
worktree.

This focused journey does not establish compose or saved-reply-picker
coverage, connected mailbox navigation, account/channel dialogs, or contact
forms/newsletter routes. The real Comms fixture journey now also checks
advertised refs against visible controls on inbox/conversation views, saved
reply list/create/import dialogs, the reply composer, the saved-reply picker,
and its review dialog. It uses fresh WebMCP refs for safe fixture-only actions
and never sends a customer reply. Run it with
`pnpm --filter @nessie/admin test:e2e:comms`; set `COMMS_SHOTS_DIR` to an
external evidence directory. The connected-mail fixture journey similarly
checks account list, provider picker, thread list, and reply compose, with
fresh refs for opening the provider picker and filling synthetic draft fields;
it does not use the inspected Send button. Run it with
`pnpm --filter @nessie/admin test:e2e:connected-mail` and set its screenshot
directory outside the worktree.

These changes have not been browser-run in this turn because the assigned host
is overloaded. They are prepared for the root agent to execute and are not
recorded as passed. The accessible-control assertion is expected to fail when
a visible enabled control lacks a current advertised ref or one of its
supported operations.
