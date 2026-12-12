# Embedded Help chat: host context and recovery

The reusable JavaScript widget inherits its host's authenticated selected team.
Nessie's Help → Chat doorway uses that same SDK and handoff; it has no separate
team picker or routine billing explanation. Site registrations remain owned by
Admin → Site agents in the selected team.

## User journey

1. Open the site's widget or Nessie's existing Chat tab. The frame connects,
   then shows “Ask me about this page or anything else” and its composer.
2. Send with Enter; Shift+Enter inserts a line break. The transcript shows work
   in progress and offers Stop. A follow-up retains the conversation until the
   page or admitted context changes.
3. A connection or provider failure appears above the composer and restores the
   failed message for an explicit resend. An access refusal offers reconnect.
   A temporary service failure does not end the host's sign-in.
4. Only Ledger's authoritative `402 CREDITS_EXHAUSTED` opens credit recovery.
   UOA decides the capability: a billing manager can open the existing credit
   offer dialog and checkout outside the iframe; a member can use the existing
   funding-request action when UOA offers it. Without that action, the notice
   explains that a billing manager adds credits. Unavailable billing capability or credit details
   offer retry and never guess a balance or entitlement.
5. Normal bearer renewal rotates an opaque frame handle through the existing
   refresh coordinator. It keeps the admitted team and conversation. Closing
   the drawer suspends work; replacing or disposing its document retires only
   the frame's independent session.

## Failure causes and boundaries

The previous embed restored its own session and compared a DOM team-scope hint.
That comparison could refuse a mismatch but could not inherit the host's team.
It also offered Change team and repeated billing copy. A single boolean combined
popup and page-bridge failures; another boolean collapsed chat service failures.

The handoff now wraps UOA's one-use grant in a purpose-separated encrypted
60-second envelope bound to the installation, registered origin, human,
organisation and team. The API rechecks the registration and exchanged identity.
The host sees no bearer, refresh credential or profile. A public team ID remains
insufficient authority. A client site needs a compatible authenticated backend
for `data-session-endpoint`; otherwise it must use explicit service-origin
sign-in. See [the reusable SDK contract](../testing/site-agent-embed-sdk.md).

Frame refresh credentials stay in document memory and create no account cookie
or menu slot. Local refresh validity is bounded to 30 minutes without renewal.
Replacement and pagehide use exact-family retirement, including upstream UOA
revocation. If disposal cannot reach the service, local expiry still bounds the
abandoned usable session. Successful renewal and lost-response retry use the
same atomic rotation and replay mechanism as ordinary sign-in.

Production logs independently showed repeated `/api/billing/capability` 502s.
A 502 is not evidence of insufficient credits. The upstream billing audit owns
that service fault; the widget treats the explicit
`503 BILLING_PAYMENT_PROVIDER_UNAVAILABLE` as temporary service unavailability,
without signing out, exposing provider details or showing a top-up action.

Navigation remains bounded by host policy. Relative links resolve against
`document.baseURI`, including changes made during focus, and foreign-origin
links are refused. A host must explicitly provide Back. SPA navigation retires
page references and continues from new observations; full document navigation
starts a fresh widget. Trusted site callbacks enforce their own policy.

## Verification evidence

Before screenshots use production components at `075290befafcb97f63d6f3d6c0d0b97e310dfdc6`.
After screenshots use the same source fixture, viewports and theme, with
controlled upstream authentication, billing and model HTTP responses. Desktop
is 1280 × 900; phone is 390 × 900. The PR embeds each affected state in journey
order, including the separate sign-in and payment windows. Fixture checkout
makes no charge and is not evidence of a completed live payment.

Focused gates cover the closed failure vocabulary, exact handoff scope and
expiry, forged origin/attempt, one-use replay, isolated frame storage, refresh
rotation and disposal. The headless recovery journey covers follow-up history,
service/provider/access failures, manager and member funding, unavailable
billing capability, external-host sign-in and pagehide delivery. The standalone
external-host journey also refuses an external base-URL destination.

The captured state inventory contains 28 matched states on each viewport (112
images), stored beside this review in `2026-10-22-help-chat/screenshots/`.
The working state waits for the upstream request after the page screenshot has
restored the chat frame; reconnect waits for the old error to leave the screen.

On Maxis, 270 focused tests passed without skips: API site-agents 74, refresh 64,
debug login 22; admin unit 70 and rendering 17; browser SDK 23. API/admin/SDK
typechecks and lint passed, as did all seven translation locales and the
navigation, layer, test-glob, raw-string and Markdown checks. Recovery and
exact-base Before journeys passed on both viewports.

Final shared-frame results and deployed verification are recorded in the PR.
