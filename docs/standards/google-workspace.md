# Google scopes, capabilities and send approvals

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- **A provider scope is a capability in one catalog, and every check on it
  fails closed.** Google's scopes live in
  `packages/schemas/src/google-capabilities.ts` and nowhere else. Three fixes
  make the checks trustworthy, each closing a real fail-open: `grantedScopes`
  is read from the token response and a response with no `scope` is refused
  (it used to fall back to the *requested* scopes, recording authority a
  person had un-ticked on the consent screen); account identity comes from the
  OIDC `id_token`, not Gmail's `users.getProfile`, which needs a Gmail read
  scope and therefore made a calendar-only or send-only connection impossible;
  and HTTP 403 is classified by Google's machine reason, so
  `insufficientPermissions` is fatal and surfaces as a request to grant the
  capability instead of retrying until the job dies. Capability checks are
  all-of at the one `loadUserGoogleCommsCredential` chokepoint, which also
  enforces local blocks and refuses two qualifying accounts rather than
  guessing. A worker tool carries the typed coordinator failure to the
  in-chat grant-card path; it does not inspect arbitrary provider errors or
  expose their detail. A local block is not a revocation — a provider grant can only be
  revoked whole — so it is enforced server-side and the copy says so. OAuth
  state binds the connection being widened and the expected provider account,
  because a callback that trusts whoever finished consent will silently
  re-point a different mailbox. Plan:
  `docs/plans/2026-08-31-google-workspace-email-calendar.md`.
- **Calendar and Meet have a first-connection doorway.** Your settings → Connected
  accounts → Mail and calendar → **Connect Calendar or Meet** opens a capability
  picker that sends only selected Calendar and Meet capability ids to the
  existing Google OAuth start route. The same tab's **Connect email** → Google
  keeps its Gmail-read and Meet default, and the Google Workspace integration
  page (`/admin/apps/integrations/google-workspace`) signs in with read mail,
  send mail, calendar and Meet as checkboxes through the same route. Every way
  in, the account is one row of the one accounts list, and its page
  (`/settings/accounts/comms:<id>`) holds its Permissions rows — which, with
  in-chat grant cards, widen one capability at a time — and Acting on your
  behalf, the standing send permissions for that account alone. Check access on
  that page asks `selectUserGoogleConnection`, the selection
  `loadUserGoogleCommsCredential` makes before it opens anything, and
  `hasStandingSendAuthorization` with the requester the worker passes it.
- **An approval over provider content binds the content, not its handle, and
  the gate is code rather than data.** Hashing a Gmail draft's *id* authorises
  nothing useful: the draft stays mutable through the chat card, through Gmail,
  and through another run, so an approved send could deliver text nobody
  approved. `GmailDraftAction.contentFingerprint` is re-read and compared on
  every send path, and the same row carries the conditional
  `draft → sending → sent` claim that makes a double send impossible. The
  approval requirement itself is declared on the tool definition and enforced at
  the tool chokepoint, because `evaluateToolInvokePolicy` defaults to `allow`
  and a seeded-`PolicyRule` gate is therefore absent in any organisation whose
  seed never ran. Its only bypass is an exact-key standing grant
  (`SendAuthorizationGrant`, `(connectionId, agentId)`, the
  `ScopeDisclosureGrant` shape) that never covers an unattended run or a
  non-owner — a schedule is not a person asking, and neither is a trigger or a
  reminder the agent set itself (`check_back_in`, which wakes it as itself;
  [ticket work](ticket-work.md)) — and
  `ApprovalRequest.requiredApproverUserId` keeps a send-as-you
  gate resolvable only by the person it acts as — approval visibility otherwise
  reaches every member who can read a public channel. One shared
  `sendDraftForUser` serves the human button and the agent tool; api services
  are unreachable from the worker, so a second copy forks the state claim and
  the audit trail on day one. Audit transitions are content-free and
  state-accurate: a held draft, an Undo, a final delivery, and an ambiguous
  provider outcome are separate records; an audit outage never changes the
  mail state. Details: `CLAUDE.md` → the Google bullets.
