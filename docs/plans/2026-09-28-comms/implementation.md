# Clients implementation record

Implementation began on 28 September 2026 after the user requested parallel Sol implementation and explicit coordination of the major components.
This record distinguishes actual merged capabilities from plans, fixtures and provider prerequisites. The complete operating and acceptance contracts remain in [Delivery](delivery.md) and [Architecture](architecture.md).

## Current baseline

- [PR #873](https://github.com/UnlikeOtherAI/Nessie/pull/873) merged the Respond audit and initial product plan.
- [PR #900](https://github.com/UnlikeOtherAI/Nessie/pull/900) merged the revised navigation, Opus/Kimi/Fable dispositions and operating contracts. All twelve required checks were green.
- [PR #908](https://github.com/UnlikeOtherAI/Nessie/pull/908) merged the combined inbox, explicit shared-mail enrollment and CRM facade at `5c929588e465be7012e093159bd797bf92a04344` on 28 September 2026. All twelve required checks passed on its final branch commit `11e44a639401528311f05a652d4776023167ed57`.
- [PR #925](https://github.com/UnlikeOtherAI/Nessie/pull/925) merged separately installed DeepCRM configuration and connection-race protection at `37eb2a299ce220ad3040d0fd8c9a4626ae9cd551`, after all required checks passed.
- [PR #933](https://github.com/UnlikeOtherAI/Nessie/pull/933) merged automatic shared-mail intake, durable continuation and manager-visible sync remedies at `a0141c42cb86aa0fe84a26e1698590b8e3223e6e`, after all twelve required checks passed.
- [PR #928](https://github.com/UnlikeOtherAI/Nessie/pull/928) merged the native Clients destination and iPhone More menu at `addf3e71d33816a8488eadcd0d9d99c6c64f5e29`, after all required checks passed. The user confirmed that More opens Admin and Search correctly.
- [Deploy run 36452514703](https://github.com/UnlikeOtherAI/Nessie/actions/runs/36452514703) promoted the foundation's exact merge commit `5c929588e465be7012e093159bd797bf92a04344` to the hosted service successfully. This confirms deployment, not a live-provider pilot.
- A prototype, browser fixture or mocked provider contract is not a live provider pass. The remaining work below still gates operational replacement.

## Interface direction

The section is named **Clients** on desktop and mobile, as explicitly chosen by the user. It owns the inbox, customer records, mailbox doorway and communication settings; `comms` remains an internal route and code identifier.

Use the established Nessie shell, with the working density and arrangement of Respond.io:

1. Existing global section rail.
2. Persistent Clients section menu, using the same shared component, width behavior and styling as Channels, Admin and Projects.
3. Compact conversation queue, with search, sort and state/account filters.
4. Conversation timeline, clear response owner and anchored composer.
5. Optional customer context; use the framework's overlay/nested screen when an additional usable column cannot fit.

Inbox opens directly into customer work. Its All, Mine, Unassigned and saved views appear as contextual menu children; do not repeat ownership navigation in a second picker.
Use conventional, compact controls and actual state. No planning prose, invented metrics, feature-explanation cards or future connector tiles belong in the working UI.
Phone remains sequential with the shared Back/draft contract. Adding or replacing native tabs still requires the native verification in the plan; no existing tab is silently removed.

## Coordinated implementation lanes

| Lane | Owns | Integration condition |
| --- | --- | --- |
| Conversation backend | Shared public contracts, schema/migrations, endpoint/stream/conversation identity, entitlements, notes, ownership/state and fenced delivery | Real API and corresponding interface land together; preserve personal-mail privacy and stable links |
| Interface | Shared navigation and Clients menu, Inbox/reader/composer, permanent Mailboxes doorway, reachable customer work, translations and headless visual tests | Use the backend's authoritative schemas and actual capability state; no mock data in ordinary product paths |
| Customer integration | One customer facade with DeepCRM and external-CRM options, real human authority, scoped references and verification | No competing CRM store, fabricated agent identity, or unused-provider gate on a selected-mode pilot |

Each lane uses an isolated worktree. The backend lane owns Prisma changes to prevent competing migrations. The coordinator reviews the combined behavior before merging green PRs.

## Remaining complete-work streams

These are required scope, not a claim that the initial foundation slice replaces Respond:

- WhatsApp and Instagram provider paths, multiple accounts, media/templates, intake and receipt/reconciliation tests.
- Full staff reply, note, handoff, follow-up, search, attachment, split/routing and notification journeys.
- Customer-agent assignments, one effective responder, grounded automatic replies, takeover and explicit handback.
- All snippet guidance, source-version retrieval, staff-answer learning and reviewed document changes through existing Knowledge.
- Broadcast audience/template/scheduling/delivery workflows and reply routing, with parity before each sending account moves.
- Project-owned service reports, lifecycle views and exact entitled drill-through.
- Account-specific operational pilot, honest dual-running history, retained mail doorway, import fidelity and recovery gates.
- Authenticate and verify the selected separately installed DeepCRM service for each pilot. Endpoint configuration is delivered; the user explicitly chose independent installation rather than bundling DeepCRM with Nessie.

Provider credentials, OAuth connections, live service enablement and chosen production accounts must be verified through their existing setup flows. Implementation does not silently enroll personal mail, migrate a number or send a customer message.

## Verification record

The foundation's reader returns the latest 200 messages and a continuation for earlier history. `GET /api/comms/conversations/:id/messages?before=…` rechecks current conversation entitlement on every page; the cursor is bound to that conversation and uses message time plus ID to retain messages with equal receipt times. The reader exposes this through **Earlier messages**, using the same timeline rendering and preserving the current scroll position and draft.

The implemented inbox uses the persistent shared menu and a compact queue. Customer context sits beside the reader when usable widths fit and has an explicit return at narrower widths. The timeline opens on the newest message, follows new arrivals only while the reader is at the bottom, and keeps the reading position when older history loads. Visible queries refresh at bounded intervals. Submitted replies pin their body, sender stream, reply reference and idempotency key until the delivery result is known; uncertain sends expose **Check delivery**, and only a terminal failure allows an explicit new attempt.

Headless browser verification on Windows exercises the actual Vite application with fictional, intercepted API responses: claim, history continuation, reversible no-reply disposition, notes, fenced replies, CRM/account screens, sequential phone navigation and draft retention at 320 pixels. It verifies rendering and client behavior, not real provider delivery. The isolated API and Vite servers passed their health checks. Browser review corrected missing button styles, oversized headers, duplicate selection, an absent context return and premature loading-state screenshots.

A separate headless browser case first loads authorized CRM data, then returns 403 on explicit refetch while the page stays mounted. The customer name disappears from the detail header, and denied authority refresh removes the directory and team selector. Both resulting screens were inspected visually; cached data does not stand in for a successful current access check.

The shared-mail package's full Turbo suite passed 615 tests with an isolated database. The admin Turbo suite passed all 2,614 tests; the existing channel composer also passed its headless focus, blur and staged-draft checks after the shared composer extraction. All 42 package lint tasks passed, alongside the repository policy checks. Windows' root command still passes a literal `$TURBO_SCOPE` to Turbo; [issue #912](https://github.com/UnlikeOtherAI/Nessie/issues/912) tracks that existing wrapper defect separately from the equivalent checks run directly.

Send recovery captures the exact outstanding inbound messages at admission. Delayed receipts and provider echoes preserve a newer explicit resolution or snooze, and terminal settlement advances the conversation revision. Final-source isolated database coverage passed all six recovery cases and five customer/provider-echo cases through the CI runner's narrow shards. The integrated worker and its dependency closure rebuilt successfully after these changes.

The Windows isolated-runner regression passed all 11 cases; all 14 translation-linter tests and seven locale checks passed after splitting runtime registries by locale. At commit `00c954fc8`, Linux CI passed the worker unit leg and both worker database shards (267 and 246 tests), including the corrected private-mail arrival fixture. An earlier Windows worker run passed 1,801 unit tests with four skips but failed database prerequisites and fixtures; [issue #913](https://github.com/UnlikeOtherAI/Nessie/issues/913) records the precise local failures and Linux comparison. This is not a final-head Windows pass.

The foundation passed all twelve required checks before merging: lint, type check, build, aggregate tests, upgrade path, both smoke suites, all three production images, Linux Desktop Bundle and Windows Native. The other-packages test leg passed on rerun of the same final branch commit after an existing executor PTY exit-state timeout; [issue #921](https://github.com/UnlikeOtherAI/Nessie/issues/921) retains that diagnostic finding. Pre-merge send-recovery, access-refresh, fixture and layout findings are recorded in [issue #905](https://github.com/UnlikeOtherAI/Nessie/issues/905). No production account was enrolled and no live customer message was sent during these checks.

## Follow-up delivery and verification

Separately installed DeepCRM endpoint configuration and connection-race protection shipped in [PR #925](https://github.com/UnlikeOtherAI/Nessie/pull/925). The configuration suite passed 42 tests, the MCP management suite passed 446 tests with zero skips, and the integrated API typecheck passed all 34 tasks. All three isolated connector-seed database tests passed; headless browser review confirmed the separate-service setup guidance and **Save CRM choice** doorway. Endpoint replacement invalidates earlier authorizations; both successful and failed connection probes settle only against the connection they actually tested. Private/LAN-only endpoints remain outside the existing egress policy and are tracked in [issue #911](https://github.com/UnlikeOtherAI/Nessie/issues/911).

Automatic shared-mail intake shipped in [PR #933](https://github.com/UnlikeOtherAI/Nessie/pull/933). A bounded 60-second sweep uses the named monitor's current authority, with a durable lease and continuation beyond the newest 25 threads. Managers can see catching-up, denied-monitor and reconnect states in Clients Channels, with direct remedies through the existing controls. Incoming-mail health stays separate from permission to send. Isolated database claim, replay and worker-sweep cases passed, alongside all 2,622 admin tests, typecheck and headless desktop/320-pixel browser checks. This did not enroll or contact a live mailbox.

Knowledge-backed saved replies are in [PR #930](https://github.com/UnlikeOtherAI/Nessie/pull/930), awaiting the final merge gate. The directory opens on search and the reply list; create/import controls live in dialogs. The composer searches published, entitled team Knowledge pages and rereads a selected page before inserting its text into an unsent reply. **Save as reply** opens an editable staff-response copy and creates only an explicitly saved, unpublished Knowledge draft. User-selected imports reconcile stable source IDs and preserve local-edit conflicts. The 46-record fictional import case and the team-switch privacy case passed; no real export was bundled and no content was automatically published.

Portrait-tablet layout corrections are in [PR #939](https://github.com/UnlikeOtherAI/Nessie/pull/939), awaiting the final merge gate. The shared navigation measurement now checks space left after the Clients menu before adding the queue beside a reader. Customer details uses a nested screen until all three content columns fit. The same framework Back retains declared Inbox filters on cold links, and drafts survive Back and resizing. Touch-specific Send sizing keeps the visible label inside its button. The combined branch passed 2,625 admin tests with an isolated database, typecheck and headless browser checks at 320, 686, 800, 1280 and 1700 CSS pixels; tablet cases emulate touch and check settled composer geometry. Screenshots were reviewed independently. These are fixture checks, not a physical-device pass for the hosted correction.

Native verification covers readable navigation on narrow Android screens and actual platform Back behavior; a successful debug build alone is insufficient. The native destination shipped separately in PR #928, with the physical runtime evidence and remaining check below.

The Android emulator check at native commit `adbd2f922` verified six dock destinations at approximately 320 dp, including 1.3 font scale, and hardware Back from a fixture client conversation to the Clients inbox without leaving the app. The fixture contains fictional data. [PR #928](https://github.com/UnlikeOtherAI/Nessie/pull/928) carries the native changes; physical standalone installs are being verified separately. The iPhone retains the user-accepted native **More** overflow, with Clients directly visible.

## Physical device update, 28 September 2026

- **Android T30S:** version 0.1.2, build 5 installed over build 4 without clearing app data. The ARM64 release built on Ubuntu from `fd1610a7f13895bc85fccfa34fa9ebea54afeb0c`, using the existing Windows-held app signing key. Its certificate matches the release standard. The installed app launched independently of Metro, retained its authenticated session, and opened the hosted Clients inbox from the native dock. APK SHA-256: `a8abd0b6d60ee7a7b9d39e7c0448c200b2369da1165466412840953063e89fd0`.
- **iPad Air 13-inch M3:** version 0.1.2, build 23 installed and launched over Wi-Fi. The physical screenshot shows the authenticated app and all six native destinations, including Clients, in the top controls. This incorporates [PR #942](https://github.com/UnlikeOtherAI/Nessie/pull/942), which corrects tab selection by looking up a localized tab's stable key rather than object identity. That PR exercised tab taps in a release simulator; this physical launch screenshot alone does not establish a tap test.
- **iPhone 16 Pro Max:** version 0.1.2, build 23 installed without clearing app data, then launched successfully. A physical screenshot confirmed its authenticated session and visible Channels, Clients, Projects, Knowledge and More tabs. The user confirmed that More shows Admin and Search and both open on build 22; build 23 retains the identical iPhone navigation code.

The initial Apple build 22 used the standalone EAS `device` profile built locally on the Mac from `e6a7ddb0f`, with real Firebase client configuration. Both devices now use the completed Release-iphoneos build 23 from PR #942 at `e6b96690f5d454e131cdbbbc4cab836a1e846d10`. Its bundle/version, embedded JavaScript, signature and provisioning membership for both devices were verified before reusing it for the iPhone update. The signed app is retained outside the source worktree. The iPhone's fifth tab opens a native action sheet for Admin and Search; its old automatic UIKit overflow had insufficient space in the compact tab-bar host ([issue #932](https://github.com/UnlikeOtherAI/Nessie/issues/932)). The build-22 source passed 200 mobile tests, lint, typecheck and translation checks; PR #942 adds the iPad selection correction without changing iPhone or Android navigation. No build or install process remains active.

The first Android Clients tap encountered an old, missing lazy-loaded web file after deployment. Restarting the app fetched the current bundle and restored the inbox; [issue #934](https://github.com/UnlikeOtherAI/Nessie/issues/934) records the deployment/freshness gap. The physical portrait-tablet screenshot also exposed insufficient room for the reader beside the pinned menu and queue; [PR #939](https://github.com/UnlikeOtherAI/Nessie/pull/939) carries that correction. These findings do not establish a live messaging-provider pilot.

After local verification, the task-owned Ubuntu Metro and native fixture servers were stopped, and the isolated test database was stopped without deleting its data. A managed-worktree setup scan stalled while enumerating ignored instruction files; the exact task-owned scans were stopped and the recovered checkout was retained ([issue #937](https://github.com/UnlikeOtherAI/Nessie/issues/937)). A separate deployment gate falsely reported no verified main commit after a successful deployment; [issue #938](https://github.com/UnlikeOtherAI/Nessie/issues/938) records the timeline and a reproduced inconsistent-snapshot mechanism. Neither issue is claimed permanently fixed by this cleanup.

Record the exact merged commit/PR and checks for each delivered slice below as work lands. Keep unit/contract tests, local wire tests, browser fixtures, native builds and live-provider tests distinct.
Do not mark an operational pilot ready until its selected CRM, staff/agent journeys and account-specific campaign gates actually pass.

## Clients Dashboard and section menu, 28 September 2026

Built on branch `claude/clients-dashboard` against the [Dashboard](dashboard.md) contract; the PR and its checks are recorded here when it lands.

- **Landing and menu.** Clients opens on `/comms/dashboard`; `/comms` stays the list root, forwarding there on wider layouts. The menu is Dashboard, Inbox and Contacts with line icons and Settings in the footer; Inbox and Contacts both start open on every route, each closed and reopened by its own chevron. Inbox carries All, Mine and Unassigned with open counts, a row per Clients team when there is more than one, a row per account with its provider mark, and Mailboxes.
- **One where-builder.** `api/src/services/comms/conversation-query.ts` serves the Inbox list, the counts endpoint and the Dashboard rows. The list gained `view=assigned`, `state=open`, `teamId` and `assignee`; a team outside the reader's entitlement answers 404. New reads: `GET /api/comms/conversations/counts` and `GET /api/comms/overview/{queue,team,trend,lifecycle}`, with schemas in `packages/schemas/src/comms-overview.ts`.
- **Dashboard.** Lifecycle (CRM stages, or the doorway that makes them possible), the open queue beside the people working it, and conversations opened and closed per day. Every count opens the exact Inbox queue it counted; the Inbox names its view and shows every other narrowing as a removable chip. A conversation opened from a Dashboard row returns to the Dashboard with its tab and page.
- **Lifecycle.** `CustomerProvider.lifecycleSummary()`: HubSpot counts its `lifecyclestage` options; DeepCRM counts its `lifecycle_stage` select through `crm_records_count` under the reader's own visibility. Neither was exercised against a live provider.
- **Customer avatars.** A Facebook or Instagram customer's stored profile picture, else one of eight generated dark line faces on twelve vivid tones fixed by the seed, through the house identity tile at every customer call site ([dashboard](dashboard.md) §6).
- **Portrait tablets.** Merged over [PR #939](https://github.com/UnlikeOtherAI/Nessie/pull/939): the Inbox's measured column fit moved with the split of `CommsPage.tsx` into `CommsQueue` and `CommsReader`, so the queue is pinned beside the reader only when both fit, customer details joins them only when all three fit, and the conversation row's cold-link Back carries the Inbox filters — `team` and `assignee` included — while a real predecessor, the Inbox or the Dashboard, is popped exactly.

Verification: the API suite's new Postgres cases cover counts against the list for every view, hidden and partly hidden conversations, 404 for a team outside entitlement, queue order and previews, the roster, day buckets across a Prague midnight and the no-action exclusion; removing the "every stream visible" guard turned two of them red. Headless screenshots at 1280 and 390 px, light and dark, cover the Dashboard with fictional seeded data, an empty organisation, each Lifecycle state (the ready and unavailable states through an intercepted response), the Clients menu on desktop and as the phone root, each View all and a team-member doorway landing on matching Inbox rows and chips, and phone Back from a Dashboard row to the Dashboard with its tab and page. The manual `test:e2e:comms`, `test:e2e:comms-revoked` and `test:e2e:connected-mail` suites pass against the new structure.

Local gates before the PR, on isolated databases through `scripts/ci-tests.mjs`: admin 2,649 of 2,649; API 2,372 of 2,379 with 4 skipped; worker unit 1,783 of 1,783 and worker database 518 of 523. The three API files and five worker database cases that failed read the local encryption fallback, `NESSIE_AUTH_SECRET`, which Turbo's strict environment does not pass; run directly with it, all of them pass. Root `pnpm lint`, the scoped type check and the navigation-surface lint pass.

## Clients Inbox layout, 28 September 2026

Built on branch `claude/clients-inbox` against the [Inbox](inbox.md) contract; the PR and its checks are recorded here when it lands.

- **Queue.** One 44px header row: `Inbox · {view}`, a state menu (Open by default, then each state and All states), an icon-only sort menu (Waiting longest, Newest, Oldest) remembered in this browser under `nessie.admin.comms.inbox-sort`, and search. Rows carry the customer's generated face with a provider badge, the latest customer or staff message with its direction, the matter, the reply wait and the holder. The queue is the drag-resizable column from the resizable-columns change (260–560px, opening at 340px), and the avatar badge is each row's one channel mark. A missing `state` is the open queue, so a menu count equals the rows it opens.
- **Conversation.** One header row: the customer, the matter, its state and wait, an assignee picker (Assign to me first, Unassigned last), a Resolve split button offering only the transitions the API accepts — disabled with its reason while a reply is owed — a customer-details toggle and Copy link. The timeline draws day separators, author runs, bubbles with delivery glyphs, tinted internal notes, a twelve-line clamp and a per-message menu (No reply needed or Needs a reply, Copy text). The composer is one card on the shared `ComposerShell`: Reply and Internal note tabs, the sending account and recipient, `/` into the one saved-reply picker, and a note tone.
- **Wire.** `sort` and sort-keyed cursors on `GET /api/comms/conversations`; `provider` and `latestMessage` on list and detail rows; `authorUserId` on messages. One preview builder and one `DISTINCT ON` read (`api/src/services/comms/message-preview.ts`) serve the list, the open conversation and the Dashboard queue.
- **Shared pieces.** `ContextMenu` items take a leading picture; `ComposerShell` takes a class and a `note` tone; `useNow` replaces the Dashboard's own ticker.

Verification, all on the Windows host (Minis) with isolated databases: the new Postgres cases cover each sort across two cursor pages (with the page boundary inside a run of nulls, of tied timestamps and of distinct ones), a cross-sort cursor refused, a preview that skips a later note and truncates, `authorUserId` on staff messages only, and the open counts equal to the list in every order. Neutralising the sort check in `decodeCommsConversationCursor` turned the cross-sort case red (200 instead of 400); restored, all five pass. After merging `main` (resizable columns, DeepCRM sign-in) the admin suite passed 2,671 of 2,671. Through `scripts/ci-tests.mjs` the API suite passed 2,398 of 2,407 with 4 skipped and the worker's 1,782 of 1,783; the six failures are Windows-only (`deployment-credential-installers.test.ts` shells out to `chmod`, and `file-glob.test.ts` asserts symlink escape) and both files pass on macOS. Root lint (run with a POSIX script shell, because of the Windows `$TURBO_SCOPE` wrapper in issue #912), the scoped type check and the navigation-surface lint pass. `test:e2e:comms` — now with the Inbox walk and still #939's tablet walk — `test:e2e:comms-revoked` and `test:e2e:connected-mail` pass. Screenshots at 1440, 1280, 768×1024 and 390 px in light and dark cover the list, the sort menu, a conversation with every delivery state, a note and a long link, the assignee menu, the `/` picker and note mode, against the fixture and against a real API and database seeded with fictional data; sort persistence was also checked against the real API. The browser walk found two faults, both fixed and now asserted: visually hidden delivery labels escaped an unpositioned timeline scroller and stretched the page under the reader, so the header scrolled away; and the opening reply card shortened the timeline from below and hid the newest message on a tablet.

## Clients files, 11 October 2026

Built on branch `claude/clients-attachments`; the rule is
[Facebook and Instagram channels](../../standards/clients-meta-channels.md) → "Files", the layout
[Inbox](inbox.md) §4–§6.

- **Store.** `Attachment.commsMessageId` (one migration) and ordered `attachment_summary` entries
  (`CommsStoredAttachmentSchema`). Intake on every channel stores the kinds, marks files pending and
  queues `comms.attachments.sync` in the same transaction; the worker job reads Meta's CDN (or the
  message again), Twilio's MMS media and IMAP MIME parts, stores through the FileService, and marks
  what it could not read. A channel manager retries; an unsent message's files are freed.
- **Read.** `canAccessAttachment` answers a Clients file by its conversation through
  `isLiveCommsTeamMember`, which `visibleCommsTeamIds` now asks too.
- **Show and send.** `CommsMessageAttachments` in the bubble, the shared viewer owned by the timeline,
  the paperclip on email and Facebook through the chat composer's upload path, and "(Photo)" as a
  wordless message's row preview (English from the server; the kind rides beside it for a row that
  localizes it through `latestMessagePreview`).
- **Not built.** Files sent to Instagram or by MMS: both take a file only by a public link, and
  Nessie mints none; their composers offer no paperclip and the API refuses
  (`ATTACHMENTS_UNSUPPORTED`). Story mentions, shares and reels stay labels.

Verification on Windows (Minis for Postgres, Maxis for the browser): the new and changed Postgres
cases in the API (wire, preview, retry authority, the read arm, the claim's linking), team-admin
(intake queues the job, Facebook upload-then-send, partial failure, Instagram refusal) and the
worker (fetch, expired-link fallback, transient retry, give-up, unsend) pass, with the admin unit
cases for the draft, the refusals and the preview. The Meta browser walk's reader, composer and new
files steps pass at 1280 and 390 px, and `test:e2e:comms` passes whole.

## Website chat, 16 October 2026

Built on branch `claude/website-chat-7f3a21` against
[the website chat plan](../2026-10-16-website-chat/overview.md): the shared
contract, the `web` provider, the embeddable widget package, the Add channel
card, the widget's own page with the real widget in its preview, the browser
suite and the landing page's bubble. The server side — the channel row, the
public API, intake, the public-run boundary and the built-in Support agent —
is specified there and not built; the PR and its checks are recorded here when
it lands.

