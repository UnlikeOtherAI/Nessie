# Clients implementation record

Implementation began on 28 September 2026 after the user requested parallel Sol implementation and explicit coordination of the major components.
This record distinguishes actual merged capabilities from plans, fixtures and provider prerequisites. The complete operating and acceptance contracts remain in [Delivery](delivery.md) and [Architecture](architecture.md).

## Current baseline

- [PR #873](https://github.com/UnlikeOtherAI/Nessie/pull/873) merged the Respond audit and initial product plan.
- [PR #900](https://github.com/UnlikeOtherAI/Nessie/pull/900) merged the revised navigation, Opus/Kimi/Fable dispositions and operating contracts. All twelve required checks were green.
- [PR #908](https://github.com/UnlikeOtherAI/Nessie/pull/908) merged the combined inbox, explicit shared-mail enrollment and CRM facade at `5c929588e465be7012e093159bd797bf92a04344` on 28 September 2026. All twelve required checks passed on its final branch commit `11e44a639401528311f05a652d4776023167ed57`.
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
- Self-hosted DeepCRM endpoint configuration and authenticated connection to a separately installed service. The user explicitly chose independent installation rather than bundling DeepCRM with Nessie.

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

## Follow-up slices in progress

Separately installed DeepCRM endpoint configuration and connection-race protection are in [PR #925](https://github.com/UnlikeOtherAI/Nessie/pull/925), pending final checks. The configuration suite passed 42 tests, the MCP management suite passed 446 tests with zero skips, and the integrated API typecheck passed all 34 tasks. Endpoint replacement invalidates earlier authorizations; both successful and failed connection probes settle only against the connection they actually tested. Private/LAN-only endpoints remain outside the existing egress policy and are tracked in [issue #911](https://github.com/UnlikeOtherAI/Nessie/issues/911).

Automatic shared-mail intake, Knowledge-backed saved replies and the sixth native tab are separate ongoing slices. Intake must consume a durable continuation beyond the newest 25 threads ([issue #924](https://github.com/UnlikeOtherAI/Nessie/issues/924)). Native verification covers readable navigation on narrow Android screens and actual platform Back behavior; a successful debug build alone is insufficient. None of these pending slices is included in the merged foundation.

Record the exact merged commit/PR and checks for each delivered slice below as work lands. Keep unit/contract tests, local wire tests, browser fixtures, native builds and live-provider tests distinct.
Do not mark an operational pilot ready until its selected CRM, staff/agent journeys and account-specific campaign gates actually pass.
