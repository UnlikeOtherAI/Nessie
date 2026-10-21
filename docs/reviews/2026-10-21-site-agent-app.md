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

- Keep unchanged observed controls usable across unrelated DOM updates. Retire
  refs after user interaction, changes to the target or form state, navigation,
  foreground-root changes, or a new inspection.
- Select the foremost business overlay using browser hit-testing and native
  modal state. Wait for animated overlays to settle before scanning them.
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

## Rendered and server evidence

All browser journeys run headless. Portable verification ran on Maxis, with
Chrome 155. The dedicated migrated PostgreSQL database remained on Minis and
was reached through a loopback SSH tunnel. Private dependency artifacts were
built on Minis, then copied to Maxis and checked against their SHA-256 manifest.
No native app was built, installed or released.

| Gate | Result and scope |
| --- | --- |
| Native WebMCP capabilities, `7799e16581` | Passed at 1280 and 390 px: list/detail/edit/list controls, semantic field owners, changing tool definitions, actual native registration/execution, modal/popover ordering, target leases and refusal cases. |
| Protected Help/Chat frame, `091e93b6f0` | Passed at both sizes with actual EmbedPage and browser SDK; upstream auth/model HTTP controlled. Includes capture/preview, metadata-only model/publication context, bubbles, busy/error recovery, reload persistence, standalone reader/editor/history Help, compose Help, workbook, newsletter, message actions and team retirement. |
| Project Docs, `49e2792914` | Passed columns/tree/list at both sizes. Actual shared Finder/editor creates, saves, edits, autosaves, seals a version and reads the synthetic document back through the fixture API. Includes loading, errors and read-only state. |
| Shared rich-text editor | Passed at both sizes: structured Markdown, code preservation, escaped HTML and the normal edit callback. |
| API `test:site-agents`, `091e93b6f0` | 70 passed, zero skipped, against a dedicated database with all 637 migrations. UOA, Ledger and Jev responses are synthetic. Covers selected-team charging attribution and reviewed procedure privacy; it does not prove a real customer debit or real privacy-model classification. |
| Focused unit gates, `7799e16581` | Browser SDK 21, schemas 692 and admin 60 passed. These unit gates used a deliberately unused database URL; they do not claim database coverage. |
| Type checks and admin rendering, `7799e16581` | SDK/admin/API type checks passed through Turbo (42 tasks). The local-only admin rendering gate passed 17 cases. |
| Navigation, translations and scope | 195 router paths classified by 138 surfaces, zero dead rows; all seven languages pass. Thirty-two scope/size regressions pass, including admin/API-only native build and release skips. |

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

The stale-target and overlay fixes have focused rendered regressions. A fresh
production run after deployment is required before treating those live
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
