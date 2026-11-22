# Lasting MCP connections

Status: plan, not built. Owner decision: follow the industry standard.

## The problem

A program a person connects to Nessie (ChatGPT, Claude, Claude Code, a CLI
agent) stops working on a fixed date, used or not. Every connection is pinned
to the proof of the UnlikeOtherAI (UOA) sign-in its approver was using, and
that proof has an absolute deadline: thirty days for a remembered login, seven
otherwise. `AGENT_CREDENTIAL_TTL_MS` (ninety days) is only a ceiling above it.
A connection approved on 22 November 2026 dies on 22 December 2026, even if
it ran every minute in between. The person then has to approve it again, and
an unattended agent simply stops.

[UOA session assurance](../standards/uoa-session-assurance.md#agent-credentials)
already names the gap: "A separate long-lived delegation needs an explicit UOA
authorization design; a local refresh cannot extend the proof." This plan is
that design.

## The industry standard

| Source | Rule |
|---|---|
| RFC 9700 (OAuth 2.0 Security BCP, §2.2.2, §4.14) | Public-client refresh tokens MUST be sender-constrained or rotated; replay of a rotated token is detected and revokes the active one; refresh tokens SHOULD expire after client inactivity; MAY be revoked on security events such as password change or logout. |
| MCP authorization, 2026-07-28 security considerations | Short-lived access tokens (SHOULD); authorization servers MUST rotate refresh tokens for public clients (OAuth 2.1 §4.3.1); secure token storage. |
| Microsoft Entra | Refresh token "max inactive time" 90 days, extended on every use. |
| Atlassian | Rotating refresh token, 90 days, reset on every use; 10-minute reuse leeway before breach detection; revoked on password change. |
| Google | Non-rotating refresh token with no fixed clock; dies after six months unused, on password change for Gmail scopes, or on revocation. |
| GitHub | App user tokens: 8-hour access, rotating 6-month refresh. OAuth apps: no clock, revoked after one year unused. |

The common shape: **short-lived access tokens, rotating refresh tokens with
replay detection, and a grant that expires only after a period of disuse or
on revocation, never on a calendar date.**

## Decision

1. **A connection lasts until it is revoked or goes 90 days unused.** No
   absolute date. Ninety days matches Microsoft and Atlassian and the existing
   local ceiling.
2. **Every connection uses short-lived access tokens and a rotating refresh
   token**, the OAuth clients as today and the device grant too (RFC 8628
   §3.5 returns a refresh token beside the access token). Access tokens live
   one hour.
3. **A replayed, already-rotated refresh token revokes the connection**
   (RFC 9700), after a short leeway for a lost response (Atlassian uses ten
   minutes; we use the same).
4. **UOA owns the long-lived authority.** Nessie does not stretch the session
   proof. At approval, Nessie asks UOA for an **agent delegation**: a durable,
   revocable UOA grant for one person, one organisation, one team and one
   connection, issued to Nessie as a confidential client. UOA decides whether
   it is still valid on every check and keeps the 90-day idle clock.
5. **Everything that revokes a person's access today still revokes the
   connection at once**: UOA removing them from the team or organisation,
   UOA account suspension, `User.tokenVersion` bumps (forced sign-out,
   password change), the person's own Revoke, an organisation owner's Revoke.
   Signing out of one browser does not revoke connections, as at Google,
   Microsoft and Atlassian.

## UOA changes

A new grant type beside session assurance, not a change to it. Session
assurance keeps its absolute deadline and its rule that a refresh never
manufactures or extends proof.

- **Issue.** `POST /org/agent-delegations`, authenticated as the Nessie
  confidential client and carrying the approver's **live, unexpired session
  assurance** for that exact organisation and team. Returns a delegation id,
  a confidential reference (shown once, server-to-server only), and its idle
  deadline. One delegation per (connection, team); a connection with extra
  teams holds one per team, each issued from a session in that team, as the
  existing several-teams rule requires.
- **Validate and touch.** The existing `POST /org/assurance/validate` (and
  `GET /org/me` reporting) accepts a delegation reference. An allowed answer
  slides the idle deadline to now + 90 days, at most once per hour per
  delegation, and returns the new deadline. Denied and unavailable keep their
  current meaning.
- **Sign as the person.** A delegation is accepted wherever a subject
  assertion's assurance is accepted today (Ledger billing, model calls,
  embedding jobs), so background work an agent starts keeps signing as its
  person.
- **Revoke.** By id from Nessie (the person's or an owner's Revoke); in bulk
  by UOA on removal from the team or organisation, account suspension,
  credential reset and "sign out everywhere". Revocations reach Nessie
  through the existing `POST /api/auth/uoa/revocations` intake.
- **Expire.** After 90 days without a successful validate. A hard expiry or
  revocation is final; renewal never revives one.
- **Policy.** Delegations are a per-app capability (`agent_delegation`) a UOA
  superuser enables for Nessie, so other UOA apps do not gain it. An
  organisation-level maximum lifetime is deferred until a customer asks.

## Nessie changes

- **Custody.** The delegation reference is stored like session assurance: an
  encrypted `UoaAssuranceCredential` row, marked as a delegation, under the
  `uoa.assurance` key ring, its random local id the only value carried in
  `AgentAccessCredential.uoaIdentity`. Queued work keeps carrying that id, so
  signing is unchanged downstream. Only delegation rows may have their
  `expiresAt` moved, and only to the deadline UOA returned.
- **Admission.** `readDelegatedCredentialAuthority` validates the delegation
  instead of the approver's session proof, keeps the thirty-minute recheck
  cap and live roles, and returns UOA's deadline.
- **Idle clock.** `AgentAccessCredential.expiresAt` becomes the idle deadline:
  set from UOA's answer, never computed locally beyond it, written with a
  conditional update so N replicas converge. `lastUsedAt` stays the display.
- **Tokens.** Device-grant redemption issues an hour-long `nag1_` access token
  and a `nagr1_` refresh token, refreshed at `POST /mcp/auth/token` with
  `grant_type=refresh_token` (and the existing OAuth token route for OAuth
  clients). Refresh rotates both, re-validates the delegation, and slides the
  idle deadline.
- **Replay detection.** Keep the hash of the previous refresh token and when
  it was superseded. Presenting it within ten minutes returns the current pair
  again (lost-response recovery); presenting it later revokes the connection
  and alerts the person once.
- **Consent and Programs page.** The pairing panel says the program works
  "until you revoke it, or after 90 days without use" instead of a date. The
  Programs list shows "Last used …" and "Expires if unused until …". A
  connection ended by idle expiry, replay or UOA revocation says which, and
  offers Reconnect. Every string translated; nessie.works/docs Security ›
  Programs updated.
- **Existing connections.** No silent upgrade: they hold no delegation and no
  consent to one. They keep working until their current date; the Programs
  page offers Reconnect from seven days before it.

## Delivery order

1. UOA: delegation model, issue/validate/revoke, per-app capability, revocation
   events, tests; deploy behind the capability being off for every app.
2. Nessie: custody, admission, idle clock, device-grant refresh, replay
   detection behind a deployment flag that needs the UOA capability; focused
   `test:mcp-oauth` and device-grant tests, migration.
3. Enable the capability for Nessie, then the flag; consent and Programs copy,
   docs, release note.
4. Update [UOA session assurance](../standards/uoa-session-assurance.md#agent-credentials)
   and [paired agents](../standards/paired-agents.md) to describe the shipped
   model, and remove "a local refresh cannot extend the proof" only where it
   no longer applies.

## Open questions

- Ninety days idle, no absolute cap: confirm, or add an absolute cap (e.g.
  one year) for organisations that require it.
- Whether removal from a single team should end only that team's delegation
  or the whole multi-team connection.
