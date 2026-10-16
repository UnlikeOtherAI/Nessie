# Independent visual review and lead decisions

Reviewed on 2026-10-16 in an exclusive `menu-visual-review` worktree, using the installed Claude CLI with `--model opus`, restricted mode, Read-only tools, plan permissions, no permission prompts, no MCP servers and no session persistence. The CLI completed successfully; its model-usage receipt identifies `claude-opus-5-5`. No feature code or screenshots were edited by the reviewer.

Reviewed evidence revisions: MENU-A `6b075df4f`, MENU-B `fab9735be`, MENU-C `cf0a1e8d4` (main journey product `817c6aa16`). The lead also personally inspected all 66 submitted screenshots and their manifests/functional assertions. The reviewer's filesystem inventory additionally included one ignored, old MENU-C failure artifact; it is not part of the 18 submitted MENU-C images and must not be mistaken for a current app failure.

## Sol follow-up review

The user subsequently required Sol agents for implementation and review. The
independent integration worker reviewed MENU-B head `e383f84b83a2bf93b28133fad6dacaec3c9abc4e`
in its exclusive `menu-integration-sol` worktree. All 34 tracked PNGs were opened
individually and all 34 SHA-256 values matched `MENU-B/manifest.json`; its browser
source is `2a60ee33a59c12f26d0f2d5ad5e76f24b6d7cb39`. Source and functional
assertions were reviewed with the images. Root accepted this correction for
integration; merge `4787c020ccbb4fdd04f6069227dfd0184b7f7f13` preserves the full branch.

No new blocking visual finding was found. Findings 2 and 3 are resolved: retained
Inbox/Contacts rows have accurate refresh notices above their long scrollers,
both stage refresh failures preserve choices with Retry, and access refusal
removes choices and Retry at both widths. Finding 11 is resolved: the four
reopened editor frames are fully visible after animation settles. The harness
asserts viewport visibility after scrolling, absence of cold-failure wording on
retained rows, missing refused links/Retry, and successful recovery. Unit tests
cover 401/403/404 classification separately. The remaining prior decisions below
still apply; this review does not establish production latency or integrated
runtime coverage. Revised Documents and new Projects evidence remain pending.

## Documents handoff review before final correction

The Sol integration worker inspected MENU-C PR #1374 head `8a84e37ea`, all
50 accepted PNGs in `verification.json`, all 50 matching SHA-256 hashes, and
the functional assertions/source behind them. The 18 loading frames retain
their recorded earlier source; the phone empty frame is explicitly historical.
The eight reader frames and 24 Project Docs frames carry their exact separate
source revisions. Diagnostic attempts are outside the accepted inventory.

Prior finding 4 is resolved by `reader/final-reference-{1280,390}.png` and the
actual body-link scroll/trial-click assertion: the final report reference is
above the floating bar at both widths. No reader-layout change was needed.
Prior finding 5's changed copy is resolved in the final writable-empty frames:
both widths name the visible New action without a phone drop instruction;
read-only frames say only “Nothing here yet.” and expose no New action.
All three Project Docs views open the same editor and save to the canonical
space. The successful guarded path and two receipt GETs/one create establish
creation recovery, rather than a screenshot alone.

One new blocking finding remains: `project-docs/retry-1280.png` shows a load
error with Retry but also “0 items” in the footer. The worker was asked to fix
the active read's scope selection and assert that pending/failed project-folder
resolution cannot claim zero items, then recapture the affected state. Other
existing details (duplicate upload wording, reader typography and truncation)
are not introduced by this diff and are not a redesign requirement here.
Final C acceptance and its last exact-source typecheck remain pending.

The correction is now accepted for staged integration: product `8b685bd7e`,
targeted browser harness `299bd47da`, evidence head `02b7769af14eba42d9c15629334e31f13f043996`.
All 54 accepted image hashes were reverified. The four new ensure-pending/empty
frames and both error frames were opened: pending and error show their actual
state without zero items; successful empty retains its valid zero count. The
old false-zero frame is preserved only under diagnosed attempts and replaced
in the accepted path. The status-only headless run passed at both widths with
explicit assertions for those transitions. Root authorized staging acceptance;
merge `5724eb53ab28abd233bc909625070712712f0c4a` preserves the full C branch.
The exact final-source typecheck and final combined-tree rerun remain open.

## Lead disposition

| Finding | Decision and evidence |
| --- | --- |
| 1: old Documents failure image | The lead passed a directory glob rather than tracked-image inventory. The extra ignored image is excluded from submitted evidence. MENU-C is moving raw failed-run proof out of the shareable evidence directory; passing loading/error/empty images are separately committed. |
| 2: refresh wording | Accepted and verified in all revised MENU-B images, source and assertions, as recorded above. Seven locales are included; integrated translation and journey reruns remain pending. |
| 3: refusal with Retry | Accepted and verified in revised MENU-B images, source and assertions: choices and Retry disappear, with accurate refusal wording. |
| 4: reader references | MENU-C is verifying normal end-of-document scrolling and the existing reader journey. No claim that every reference is reachable until that proof passes. |
| 5: empty Documents copy | MENU-C is assessing a small shared empty-state correction; desktop and phone currently differ. Pending scope decision and verification. |
| 6: Channels focus | No product change selected: the harness deliberately presses Tab after opening detail to verify that focus stays in the active navigation layer. The ring then marks the next keyboard target, while the highlight marks the open conversation. Back retains that actual keyboard position. This is not evidence of a newly selected conversation. Unread fixtures do not simulate a live mark-read receipt. |
| 7: partial group count | Existing behavior is preserved: `1+` is a lower bound before continuation; More resolves it to the full loaded count. A tooltip/copy change is a separate usability follow-up, not required to validate the unchanged grouping contract. |
| 8–10: Retry consistency, reading-pane prompt, scrolled header | Existing cross-surface wording/layout is outside this performance change. Current pending/error states remain distinct. No blanket visual-redesign pass is claimed. |
| 11: lifecycle saved frames | Accepted and verified in all four revised reopened-dialog frames after animation settles. |
| 12: other existing details | Existing header/filter/title truncation and Docs/Knowledge naming are not introduced by this diff; deferred to their owning UI work. |

This report is a visual review, not a latency, security or full regression pass. The tracked plan records code, API, browser and integration checks separately. Remaining MENU-D screenshots and revised MENU-B/C images require a later visual review.

## Raw completed reviewer report
# Visual review: menu loading (MENU-A Channels, MENU-B Clients, MENU-C Documents)

**Model:** Opus 5.5 (`claude-opus-5-5`). I only looked at screenshots. I edited no files and ran no commands. I read MENU-A `README.md`, MENU-B `README.md` and MENU-C `MANIFEST.md`; MENU-C has no README.

## Images inspected (all 67, both sizes)

**MENU-A Channels (14):** `desktop-cold-loading.png`, `phone-cold-loading.png`, `desktop-error-retry.png`, `phone-error-retry.png`, `desktop-settled.png`, `phone-settled.png`, `desktop-refresh-held.png`, `phone-refresh-held.png`, `desktop-more.png`, `phone-more.png`, `desktop-conversation-open.png`, `phone-conversation-open.png`, `desktop-back-to-menu.png`, `phone-back-to-menu.png`

**MENU-B Clients (34):** `menu-cold-loading-1280/390`, `menu-labels-counts-held-1280/390`, `records-labels-counts-held-1280/390`, `inbox-stage-filter-1280/390`, `inbox-refresh-held-1280/390`, `inbox-transient-refresh-failed-1280/390`, `conversation-open-1280/390`, `contacts-settled-1280/390`, `contacts-transient-refresh-failed-1280/390`, `stage-access-denied-1280/390`, `stage-http-refresh-failed-1280/390`, `stage-provider-refresh-unavailable-1280/390`, `stage-unavailable-1280/390`, `deepcrm-1280-autosaved`, `deepcrm-1280-saved`, `deepcrm-390-autosaved`, `deepcrm-390-saved`, `hubspot-1280-autosaved`, `hubspot-1280-saved`, `hubspot-390-autosaved`, `hubspot-390-saved` (all `.png`)

**MENU-C Documents (19):** `cold-loading-1280/390`, `finder-ready-1280/390`, `document-open-1280/390`, `destination-loading-1280/390`, `destination-ready-1280/390`, `project-docs-detail-1280/390`, `error-retry-1280/390`, `failure-1280`, `retry-ready-1280/390`, `successful-empty-1280/390` (all `.png`)

## Findings, most severe first

### High

1. **`failure-1280.png` shows an empty folder instead of an error.** This file is not in the MANIFEST table. It looks the same as `successful-empty-1280.png`: "0 items" in the footer, no error message and no Retry. If it really captures a failure, a user is told the folder is empty when it didn't load, which is the false empty state this work is meant to remove. If it's a leftover from an older run, delete it or add it to the manifest with an explanation. I can't tell which from the image. There is also no matching 390 file.

2. **When existing rows are kept after a failed refresh, the message says nothing loaded.** The rows stay visible, but the text sits right under them and says they "could not be loaded". A first-time user will think the list on screen is wrong or empty.
   - `inbox-transient-refresh-failed-1280/390`: "Conversations could not be loaded. Retry" appears under 3 visible conversations. Suggested: **"Couldn't refresh conversations. Showing the last loaded list. Retry"**. Put this at the top of the list, not below the last row, or it will be missed on long lists.
   - `contacts-transient-refresh-failed-1280/390`: "Could not load contacts." appears under a visible contact. Suggested: **"Couldn't refresh contacts. Showing the last loaded results. Retry"**
   - `stage-http-refresh-failed-1280/390` and `stage-provider-refresh-unavailable-1280/390`: "Lifecycle stages could not be loaded." appears under the visible Lead and Customer stages, in both the Inbox and Records lists. Suggested: **"Couldn't refresh stages. Retry"**. For the provider-unavailable case, consider **"CRM unavailable — showing saved stages. Retry"** so the two cases can be told apart; right now they look the same.
   - The cold-failure screens (`stage-unavailable-1280/390`) use the same text, and it is correct there.

3. **`stage-access-denied-1280/390`: an access refusal is shown as a temporary failure with Retry.** The stage choices are correctly removed. But "Lifecycle stages could not be loaded. Retry" tells the user that trying again will help, and it won't. Suggested: **"You don't have access to lifecycle stages."** with no Retry, or hide the Lifecycle group entirely.

### Medium

4. **In the document reader, the floating action bar covers the References.** This is likely an existing issue, not a regression, but it affects the requirement to keep full document reading.
   - In `document-open-1280.png` the Edit / Add attachment / Publish bar hides the reference URLs.
   - `project-docs-detail-1280.png` has the same problem, partly.
   - On phone (`document-open-390.png`, `project-docs-detail-390.png`) the References block is also broken: the "12" marker sits alone on a line, "https:/" is left orphaned, and the second reference is hidden behind the bar.
   - Fix: add bottom padding at the end of the document equal to the bar's height. On phone, keep the marker and link on the same line.

5. **On desktop, an empty folder looks like it's still loading or broken (`successful-empty-1280.png`).**
   - The My Documents tree is expanded but shows nothing. The only clue is "0 items" in the footer, and the reading pane says "Select a document from the tree to read it here." when there is nothing to select.
   - Phone (`successful-empty-390.png`) does show an empty message, but its wording doesn't match the UI: it says "use New file" while the button is labelled "New", and phones can't drop files.
   - Suggested for both sizes, with the desktop text shown under the tree: **"Nothing here yet. Use New to create a document or upload a file."**

6. **Channels: after opening a conversation, a different row looks selected.**
   - In `desktop-conversation-open.png`, "CTO updated conversation" is open but only has a faint highlight. A strong white focus ring sits on "CTO conversation 4", so a first-time user would think conversation 4 is the one open.
   - After Back (`desktop-back-to-menu.png`), the ring is still on conversation 4, and "General" and the "CTO updated conversation" row both look highlighted.
   - Fix: return focus to the row that was clicked, and only show the ring for keyboard focus.
   - The open conversation also still shows an unread badge of "2" while it is being read. That may just be the test fixture (see Uncertainty).

7. **Channels: the "1+" count on the Tickets and Documents groups is cryptic** (`desktop-settled`, `phone-settled`, `desktop-refresh-held`, `phone-refresh-held`). After loading more it changes to "1" (`desktop-more`, `phone-more`). It is accurate, but a first-time user won't know what "1+" means. Suggested: hide the count until the full total is known, or add a tooltip/accessible label such as "1 loaded, more may exist".

### Low

8. **Retry wording differs by area.** Channels says "Try again" (`*-error-retry.png`); Clients and Docs say "Retry". Pick one.
   - In Channels, a single shared failure shows the same error plus Try again under every agent (five times in total). Acceptable, but noisy.
   - Docs uses "Couldn't load your documents." on desktop and "Couldn't load these documents." on phone (`error-retry-1280/390`).
9. **While the Docs tree loads or fails, the reading pane already says "Select a document from the tree…"** (`cold-loading-1280`, `destination-loading-1280`, `error-retry-1280`). It's premature, but not misleading about the data.
10. **On phone, the sticky "Delivery" project header is half hidden under the top bar** (`phone-settled`, `phone-refresh-held`, `phone-back-to-menu`). Probably existing.
11. **The `*-saved.png` lifecycle-editor frames (DeepCRM and HubSpot, both sizes) show the dialog greyed out.** It looks like the screenshot was taken mid-animation. Recapture after the dialog has settled so it doesn't look disabled.
12. **Existing, not regressions:**
    - The Inbox header reads "Inbox · All" while the Lead filter is applied (`inbox-stage-filter-*`); the "Stage: Lead" chip makes it clear enough.
    - The contact name is cut off as "Casey ..." even though there is free space (`contacts-*-1280`).
    - The Docs tree cuts titles off at the start or middle, e.g. "…down notes" (`document-open-1280`).
    - The same nav item is labelled "Docs" in the desktop sidebar but "Knowledge" in the phone bottom bar.

## Areas with no actionable problem visible

- **Channels:**
  - Cold loading shows "Loading…" with no made-up rows, and New conversation stays available.
  - Rows stay in place during a refresh.
  - Load more reaches row 20.
  - Ticket and document groups can be reached.
  - Conversation detail shows a heading and a message; the phone Back button is visible.
- **Clients:**
  - Cold loading shows "Loading lifecycle stages…", not an empty state.
  - Stage labels can be used while counts are pending, in both Inbox and Records.
  - The stage filter applies.
  - Rows stay during a held refresh.
  - Conversation detail and Contacts render.
  - The lifecycle editor shows rename, colour, add/remove and "Saved".
- **Documents:**
  - Loading and error states look different from each other.
  - The new destination (`destination-loading-*`) shows no folders from the previous space.
  - Retry restores the folder.
  - The full document opens inside Project Docs.

## Uncertainty

- I can't tell whether `failure-1280.png` is a stale file or a real failure shown as empty (finding 1).
- The unread badge staying on the open conversation, and the "Unassigned 2" count while every row in the `stage-*` frames shows an AE assignee, may be fixture artefacts rather than UI behaviour.
- Contacts shows Casey's lifecycle stage as "—" while Inbox shows "Customer"; this is probably an unlinked-CRM fixture.
- In the lifecycle frames, the blurred filter behind the dialog may still name a stage that was removed; I can't read it reliably.
- Still screenshots can't show transitions, timing, keyboard behaviour or whether a refresh is in progress. A held refresh shows no indicator, which I think is acceptable for a background refresh.
- I make no claims about performance, permissions or SQL behaviour.
- This is not a guarantee that nothing else is broken.
