# One-time debug login across UOA products

## Requested behavior

Replace session dumps with a shareable object containing exactly two fields:

```json
{"url":"https://app.example.com","token":"<one-time-code>"}
```

The user confirmed a 30-minute lifetime for an unused code. Renew creates a new
code and invalidates the previous one. Redemption accepts either the complete
JSON or the bare code and creates a separate session for its recipient.

The owning surface is the debug login dialog. Its doorways are the same floating
bottom-right debug button in the signed-in app and on its login screen. Existing
debug pages and menu links reuse that surface. Ledger supplies the visual
reference. Copy contains no existing access token, refresh token, cookies,
profile, local storage, or session snapshot.

## Authority and protocol

UOA owns the grant and authentication. A product relays authenticated issuance
using its existing server-held UOA refresh credential. The confidential
UOA endpoints are `POST /auth/debug-login/issue` and
`POST /auth/debug-login/redeem`, with the existing verified `config_url` and
domain authentication. Issuance accepts `refresh_token` and optional
`previous_token`; redemption accepts `token` and returns the normal UOA token
response for a new refresh family. Product-specific session establishment then
creates a fresh local relying-party session.

Codes are random, high-entropy, stored as hashes, and bound to the source refresh
family and verified product configuration. Renewal, consumption, and issuance
must have atomic database semantics. Expired, used, revoked, wrong-product, and
superseded codes fail closed. Redemption revalidates current account, domain,
organisation/team membership, and authentication policy. It cannot widen the
source session's authority. Renewing a source refresh token must not accidentally
invalidate a grant bound to its still-valid family.

Normal product logout uses UOA `POST /auth/revoke` with `scope: "family"`.
Logging out the source invalidates its unused codes while preserving already
redeemed sessions; logging out a recipient preserves the source. Existing
global revocation remains available through the original revoke semantics.
Products must not report successful logout while upstream family revocation
failed. Preserve the credential or existing closing-state record so a retry can
finish the operation.

The dialog clears its code when the active account, session, or team changes and
discards outstanding issuance responses from the previous context.

The shared JSON URL identifies the intended product entry point. Import verifies
the expected product origin/path rather than fetching an arbitrary supplied URL.
Codes travel in request bodies, never query strings or logs. Endpoints use
no-store responses and bounded abuse protection. Existing session-dump import
formats are retired rather than kept as a second authentication path.

Non-UOA Nessie installations are outside this UOA rollout. They must not retain
credential export; code issuance should be unavailable with an understandable
explanation. Machine credentials cannot mint a human login grant.

## Rollout scope and ownership

Explicitly requested: Nessie, Ledger, Deepwater (`water`), DeepTest, and
`rafiki270/RafikiMedia`, plus UOA projects used in the preceding two months.
Repository and chat metadata identify SalesNerd, DeepSignal, Selkie,
Cadeom, Coder, and RPGPT as additional active UOA web apps in that period. The
rollout includes their web sign-in/admin surfaces, adding the button where
absent. This scope assumption was stated while an optional clarification remains
open. Native-only applications without these web surfaces are not expanded.
Remember.ninja has legacy debug source, but its authority cutover retired direct
human sign-in and routes people to Nessie Knowledge. Do not restore that issuer.
DeepCRM is a stateless MCP resource server with no human sign-in or debug UI;
its UOA integration explicitly delegates authentication to calling products.
It does not need a new browser login surface for this rollout.

Sol agents implement complete repository slices in dedicated worktrees. The
orchestrator reviews and integrates each slice in a separate worktree, opens one
PR per repository, and merges when required checks pass. UOA must be deployed
before dependent product functionality is declared delivered. Repository merge,
deployment success, and live login verification are distinct evidence stages.

Ledger, Coder, Cadeom, DeepSignal, and Selkie persist copied UOA identity/profile fields.
Their rollout includes API-backed identity reads and migrations that preserve
stable product subject references while removing SSO profile mirrors. Coder also
requires separate encrypted upstream refresh credentials for each session rather
than one credential shared by all sessions of a user. No-IdP local accounts stay
separate from UOA-backed sign-in.

Cadeom's existing projects have organisation references but no team assignment.
Its migration requires an explicit project-to-team rule before those records can
be partitioned. The requested choice is each organisation's authoritative UOA
default team or user-supplied assignments; a missing answer is not a default.

Cadeom consumes the shared `deep.admin` relying-party runtime. That runtime must
support issuance, redemption, and confirmed family-only logout first; consuming
apps update their vendored artifacts through the documented hash-verified build
workflow. It is a prerequisite repository in this rollout.

## Required verification

- Exactly two exported JSON fields; no source credentials or diagnostic state.
- JSON and bare-code login, accessible dialogs, and bottom-right button on both
  authenticated and login screens; headless Playwright screenshots.
- Fresh recipient local session and UOA refresh family; source stays signed in.
- Independent logout in both directions; failed upstream logout remains retryable.
- Account/team switching clears the grant, including an in-flight issuance.
- Expiry at the 30-minute boundary and invalidation after renewal.
- Concurrent redemption yields at most one successful session.
- Replay, wrong app/environment, revoked source, removed membership, malformed
  input, and legacy dumps fail without leaking credentials.
- Product tests and required CI pass; deployment and live evidence are recorded
  separately without treating mocked upstream tests as provider proof.
