# Site Agent app verification — 21 October 2026

The chat can capture the current page beneath its drawer. The returned image
excludes the assistant and dimming layer, retains visible editor work, and is
shown as a temporary chat preview. Image bytes stay in the browser; the model
and procedure review receive capture metadata only. See the
[capture contract](../site-agent-toolbox.md) for privacy and rendering limits.

This report separates rendered fixture results from production observations.
The production census remains **partial**. It does not establish that every
button on every production page has been verified.

## Implemented corrections

- Retire observed controls after business DOM changes inside their foreground
  root, including when an unchanged button is reused for another record. Keep
  assistant-shell updates outside this fence. User interaction, live form-state
  changes, navigation, foreground-root changes and new inspections also retire
  refs. Same-root clock updates conservatively require reinspection. Attribute
  batches that restore the original value do not retire unchanged controls.
- Select the foremost business overlay using browser hit-testing and native
  modal state. Wait for animated overlays to settle before scanning them.
- Choose an exposed hit-tested point for controls whose center is covered or
  falls between table cells. Fully covered controls and points belonging to a
  nested independent control remain unavailable.
- Expose Help/Chat on standalone documents and inside document history, using
  the existing drawer and shared screen header.
- Add the Site agents doorway to Agents. Give the document comment field an
  accessible name. Render Markdown edits through the shared rich-text owner
  while preserving literal code and escaping raw HTML.
- Add bounded page capture with cancellation and drawer restoration. Refuse
  unsupported visible resources and detectable open shadow content; closed
  shadow roots cannot be inspected and may be absent.
- Check independent visible-control inventories against observed WebMCP refs
  across list, detail, editor and dialog fixture states. Keep incomplete
  observations and unresolved overlay ownership as partial results.
- Fill one native field with one input event, leaving focus in the field.
  A fresh inspection advertises `page_blur` only for the eligible focused field;
  leaving it is a separate action. Fence focus, setters and intermediate events
  against cancellation and record changes. Registered editors retain their own
  edit callbacks. Dispatch alone never proves that a business save committed.

## Rendered and server evidence

All browser journeys run headless. Browser verification ran on Maxis and Minis,
with Chrome 155. The full admin unit suite, Comms and final protected-frame
journey ran locally on Minis while Maxis was overloaded by another workload.
The dedicated migrated PostgreSQL database remained on Minis; earlier remote
checks reached it through a loopback SSH tunnel. Private dependency artifacts were
built on Minis, then copied to Maxis and checked against their SHA-256 manifest.
No native app was built, installed or released.

| Gate | Result and scope |
| --- | --- |
| Native WebMCP capabilities, `8fc483c934` | Passed at 1280 and 390 px against the built SDK from `8f736949f8`: list/detail/edit, semantic owners, native registration/execution, modal/popover ordering, asynchronous index invalidation and refusal cases. Includes input-only fill, explicit inspected blur, cancellation during dispatch, record replacement during focus, no-effect attribute batches and partially covered controls. |
| Drop-in SDK, `8fc483c934` | Passed at both sizes through the actual built script and two-origin frame. Includes capture pixels, cancellation, unsupported-content refusal, focus/draft/scroll restoration, sign-in reconnect and disposal. |
| Protected Help/Chat frame, `8f736949f8` | Passed at both sizes on Minis with actual EmbedPage and browser SDK; upstream auth/model HTTP controlled. Includes capture/preview, metadata-only model/publication context, bubbles, busy/error recovery, reload persistence, standalone reader/editor/history Help, compose Help, workbook, newsletter, message actions and team retirement. A held post-capture settle verifies Stop prevents a later preview or model round. A five-round model-driven flow inspects, fills, reinspects and explicitly leaves the focused field. |
| Finder gestures, `2f46ea3f53` | Passed at both sizes after integrating the current shared Finder: double-click, context and modifier gestures, synchronous context retirement, focused blur capability indexing and independent document readback. Rename uses fill, fresh inspection and explicit blur. |
| Project Docs, `2f46ea3f53` | Passed columns/tree/list at both sizes after integrating the current shared Finder. Actual shared Finder/editor creates, saves, edits, autosaves, seals a version and reads the synthetic document back through the fixture API. Each field edit uses a fresh inspection. Includes loading, errors and read-only state. |
| Shared rich-text editor | Passed at both sizes: structured Markdown, code preservation, escaped HTML and the normal edit callback. |
| Newsletter editor, `a08fce2119` | Passed at both sizes: current-page semantic inspection and execution through the actual newsletter owner. Inspection and dispatch share one browser evaluation; this does not establish a model's behavior after a delayed semantic action. |
| CRM records, `2f46ea3f53` | Passed HubSpot and DeepCRM flows at both sizes: independent visible-control inventory, WebMCP create/edit, conflict, refusal/retry, field definitions and person readback through the synthetic API. |
| Agents list, `a08fce2119` | Passed at both sizes: shared/mine/built-in views and the Site agents doorway, including the phone action menu. |
| Connected mail, `a9ef12d440` | Passed the complete existing mailbox journey on Minis, including WebMCP account/thread/reader/composer coverage, remote-image consent and no duplicate read mutation on reopen. Empty signature fixture reads match the current public schemas. Provider sends and mutations use the synthetic API. |
| Comms and saved replies | The full Clients journey passed on Minis, including imports, recovery, layouts and seven locales. Its run began at `f11bbde57e`; later SDK changes have separate focused gates. The extracted saved-reply gate passed again in the tree committed as `a9ef12d440`, at 1440 and 320 px: WebMCP list/new/import/picker/save-as actions, Knowledge draft readback and phone layout. Its independent coverage check has a separate round trip; execution then reinspects and dispatches together without retrying actions. |
| API/admin `test:site-agents` and type checks, `c9295b9cb2` | API 70 and admin 60 passed, zero skipped, through Turbo on Minis (83 tasks), against a dedicated database with all 649 migrations. UOA, Ledger and Jev responses are synthetic. Covers selected-team charging attribution and reviewed procedure privacy; it does not prove a real customer debit or real privacy-model classification. |
| Signed member billing, `a9ef12d440` | API gate 71 passed, zero skipped, with API typecheck through Turbo (76 tasks). A distinct ordinary member's chat and authorised teacher's two Jev calls plus anonymization use actual signed clients and matching usage sinks. Outgoing HTTP checks verify RS256 signatures and exact selected-team/person provenance. UOA/provider responses remain synthetic; payer resolution and real debit are not established. |
| SDK/schema focused gates, `c9295b9cb2` | SDK 21 and schemas 692 passed with builds and type checks through Turbo (six tasks). Final SDK build/test/typecheck passed again at `8f736949f8` (three tasks). These are unit gates, not database coverage. |
| Full admin unit suite, `a9ef12d440` | 2,786 passed, zero skipped, through Turbo on Minis (12 tasks). Includes public-schema checks for the current Comms/mail and empty signature fixture contracts. |
| Admin rendering, `7799e16581` | The local-only admin rendering gate passed 17 cases. |
| Canvas and reader gates, `798683eeb4` | Passed at both sizes: dashboard/Kanban mutations, mailbox reading, image crop/save, sidebar ordering and supported separator owners, including responsive refusal states. |
| Navigation, translations and scope | 195 router paths classified by 138 surfaces, zero dead rows; all seven languages pass. Thirty-six scope/census regressions pass, including admin/API-only native build and release skips and nine actual-browser census cases. |
| Scoped lint, `2f46ea3f53` | SDK/admin/API/schema lint passed through Turbo (42 tasks); root policy gates passed at `8fc483c934`. |

The route-family inventories describe source ownership and planned flows;
they are not additional rendered passes:
[admin](../testing/site-agent-app-audit-admin.md),
[agents](../testing/site-agent-app-audit-agents.md),
[clients](../testing/site-agent-app-audit-clients.md),
[collaboration](../testing/site-agent-app-audit-collaboration.md),
[knowledge](../testing/site-agent-app-audit-knowledge.md).

## Production census boundary

The production run used native Chrome WebMCP and verified the selected team.
Its driver source was `65b5e05004c0c664e7885ab232464f7e289f96d8`; that is
the driver revision, not a receipt of the deployed app revision.

- 189 page instances and 786 action views checked; 135 page instances passed
  and 54 remained partial.
- 164 eligible route templates; 62 were unvisited. Twenty sensitive/public
  templates were explicitly excluded.
- No missing advertised actions or unnamed actions in completed observations.
- Partial outcomes included 48 menu failures from stale targets, 49 native
  execution failures, two missing-tool initialization cases, four truncated
  observations and two team-verification timeouts.
- The read-only guard blocked 76 writes: 45 other API requests, 23 knowledge
  requests and eight Comms requests. Some ordinary routes provision data with
  POST, so this guard prevents their full journey from completing.

Overlay and observation-index fixes have focused rendered regressions. The
final context fence deliberately refuses stale refs after same-root mutations;
it does not promise that a ref remains usable through a live page update. A fresh
production run after deployment is required before treating earlier live
failures as resolved. Unvisited dynamic routes, excluded flows and incomplete
observations remain gaps; source review does not turn them into passes.

## Screenshots

These are actual rendered Nessie components with synthetic data. Authentication
and model responses in the protected-frame journey are controlled. They are
not screenshots of another external product. Production images containing
team material remain outside the repository.

Matching Before/After captures use the base component from
`8ee9bff4a6449866506eebf90a075e898529fe35` and the final component in the same
fixture, state and viewport. The editor captures are cropped to the editor.

### Agents — Before and After, 1280 px

![Before: Agents without the Site agents doorway](2026-10-21-site-agent-app/screenshots/agents-before-1280.png)

![After: Agents with the Site agents doorway](2026-10-21-site-agent-app/screenshots/agents-after-1280.png)

### Agents menu — Before and After, 390 px

![Before: phone Agents menu](2026-10-21-site-agent-app/screenshots/agents-menu-before-390.png)

![After: phone Agents menu with Site agents](2026-10-21-site-agent-app/screenshots/agents-menu-after-390.png)

### Rich-text editing — Before and After, 1280 px

![Before: Markdown syntax remains literal](2026-10-21-site-agent-app/screenshots/markdown-before-1280.png)

![After: structured Markdown and literal code](2026-10-21-site-agent-app/screenshots/markdown-after-1280.png)

### Chat screenshot preview and the page underneath

![Desktop chat screenshot preview](2026-10-21-site-agent-app/screenshots/global-screenshot-preview-1280.png)

![Phone chat screenshot preview](2026-10-21-site-agent-app/screenshots/global-screenshot-preview-390.png)

The following is the actual image returned by the phone capture tool while
the drawer above was open. The draft field and page controls remain visible.

![Returned page image without drawer or scrim](2026-10-21-site-agent-app/screenshots/global-capture-390.jpg)

### Standalone document Help/Chat and edited-document readback

![Standalone document with its shared Help/Chat drawer](2026-10-21-site-agent-app/screenshots/document-window-help-1280.png)

![Saved and edited synthetic document on a phone](2026-10-21-site-agent-app/screenshots/edited-document-detail-columns-390.png)

### CRM editing, connection dialog, reader and composer

The CRM journey dispatches these edits through WebMCP. The confirmation state
below precedes the synthetic provider's save; the phone capture shows the saved
custom field alongside an intentionally unavailable newsletter provider. The mailbox journey opens the connection dialog through WebMCP
and checks independent inventories in the reader and composer. Provider calls
are controlled; no live mailbox was connected and no external email was sent.

![CRM edit awaiting provider confirmation](2026-10-21-site-agent-app/screenshots/deepcrm-1280-business-confirmation.png)

![Saved CRM custom field on a phone](2026-10-21-site-agent-app/screenshots/deepcrm-390-contact-custom-values.png)

![Mailbox connection dialog](2026-10-21-site-agent-app/screenshots/desktop-connect-gmail.png)

![Mail thread reader](2026-10-21-site-agent-app/screenshots/desktop-thread-reader.png)

![Mail composer with a synthetic draft](2026-10-21-site-agent-app/screenshots/chat-doorway-compose-form.png)

The saved-reply dialog is filled through fresh WebMCP observations, then its
Save draft action creates a Knowledge draft whose text is read back separately.

![Saved-reply draft prepared through WebMCP](2026-10-21-site-agent-app/screenshots/save-as-reply-draft-desktop.png)
