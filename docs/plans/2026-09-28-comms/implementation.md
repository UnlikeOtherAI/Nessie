# Comms implementation record

Implementation began on 28 September 2026 after the user requested parallel Sol implementation and explicit coordination of the major components.
This record distinguishes actual merged capabilities from plans, fixtures and provider prerequisites. The complete operating and acceptance contracts remain in [Delivery](delivery.md) and [Architecture](architecture.md).

## Current baseline

- [PR #873](https://github.com/UnlikeOtherAI/Nessie/pull/873) merged the Respond audit and initial product plan.
- [PR #900](https://github.com/UnlikeOtherAI/Nessie/pull/900) merged the revised navigation, Opus/Kimi/Fable dispositions and operating contracts. All twelve required checks were green.
- No Comms implementation slice is recorded as merged yet. A prototype or a mocked provider contract is not a live provider pass.

## Interface direction

Use the established Nessie shell, with the working density and arrangement of Respond.io:

1. Existing global section rail.
2. Persistent Comms section menu, using the same shared component, width behavior and styling as Channels, Admin and Projects.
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
| Interface | Shared navigation and Comms menu, Inbox/reader/composer, permanent Mailboxes doorway, reachable customer work, translations and headless visual tests | Use the backend's authoritative schemas and actual capability state; no mock data in ordinary product paths |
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

Provider credentials, OAuth connections, live service enablement and chosen production accounts must be verified through their existing setup flows. Implementation does not silently enroll personal mail, migrate a number or send a customer message.

## Verification record

The foundation's reader returns the latest 200 messages and a continuation for earlier history. `GET /api/comms/conversations/:id/messages?before=…` rechecks current conversation entitlement on every page; the cursor is bound to that conversation and uses message time plus ID to retain messages with equal receipt times. The reader exposes this through **Earlier messages**, using the same timeline rendering and preserving the current scroll position and draft.

Record the exact merged commit/PR and checks for each delivered slice below as work lands. Keep unit/contract tests, local wire tests, browser fixtures, native builds and live-provider tests distinct.
Do not mark an operational pilot ready until its selected CRM, staff/agent journeys and account-specific campaign gates actually pass.
