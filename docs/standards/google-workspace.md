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
  in-chat card path (`explainGoogleFailure`); it does not inspect arbitrary
  provider errors or expose their detail. No usable connection —
  `CONNECTION_NOT_FOUND`, `CREDENTIAL_MISSING`, or the draft service's
  `GOOGLE_NOT_CONNECTED` — posts the card with `remedy: 'connect'`, which asks
  for a Google account rather than a permission; `SCOPE_MISSING` posts
  `remedy: 'grant'`. The read tools once let the first two fall through to
  "Google request failed.", a dead end for anyone who had not connected Google
  yet. Either card names the owner's missing account or permission and opens
  their own settings, so it lands only where they alone read.
  `requestGoogleCapability` first puts their `user` scope in the run's basis.
  In the owner's own room (their assistant DM, a home whose sole reader they
  are) it then writes the card through `createAgentMessage` beside the reply,
  with no basis ([disclosure boundaries](disclosure-boundaries.md) → "A sole
  reader"). Anywhere else the card goes to the owner's own Personal Assistant
  conversation in the run's team, written by that conversation's assistant,
  and the answer in the room says the connection happens privately; with no
  conversation the owner alone reads, no card is posted and the words point
  to `/settings/google`. A card in a shared room was once a plain insert
  everyone could read, then a stamped one only the owner could read; since the
  owner's own answer in a room became the room's (rule 4 of
  [disclosure boundaries](disclosure-boundaries.md)), it is kept out of the
  room instead. A local
  block is not a revocation — a provider grant can only be
  revoked whole — so it is enforced server-side and the copy says so. OAuth
  state binds the connection being widened and the expected provider account,
  because a callback that trusts whoever finished consent will silently
  re-point a different mailbox. Plan:
  `docs/plans/2026-08-31-google-workspace-email-calendar.md`.
- **Microsoft has the sibling catalog.** Graph scopes, the Microsoft calendar
  and the calendar tools on it follow the same rules in
  [Microsoft calendar](microsoft-calendar.md); one person's calendar is one
  account of either provider (`selectUserCalendarConnection`).
- **Personal → Google is the one authorization home for every supported Google service.**
  `/settings/google` lists the caller's Google accounts from the entitled
  accounts read and offers a catalog-driven permission picker for Gmail,
  Calendar, Meet and Contacts. **Grant all permissions** requests every capability
  in the shared Google catalog; **Grant selected permissions** requests only
  the checked capabilities. The provider must be available before either can start.
  The Google Workspace integration and in-chat Google connection/scope cards
  link here instead of hosting separate Google consent forms. In **Connect email**,
  the **Google** button starts OAuth immediately, without an address or another
  permission picker, using the shared authorization facade and requesting only
  Gmail capabilities. Continuing with a server-detected Gmail or Google Workspace
  address does the same, with a login hint. Both personal and team email doorways
  support this; the existing OAuth endpoint binds the connection to the caller
  and selected team, and agent access still requires its separate grant.
  Google OAuth returns through the existing callback and
  lands here with its consumed success/error notice.
  Native grant and reauthorization controls use the existing connector-authorization
  bridge to open consent in the system browser. They never navigate the persistent
  WebView to Google. On return, the account and permission reads refresh from the
  server; returning or cancelling does not mark a requested permission as granted.
  Each account opens `/settings/google/comms:<id>`, reusing the account detail
  surface for Permissions, local blocks, Acting on your behalf, agent access,
  Check access and Used in. Old Google account links redirect to this route.
  Its **Grant all permissions** binds the existing connection; Google's grant
  never silently clears local blocks or standing send-approval requirements.
  Check access still uses `selectUserGoogleConnection` and
  `hasStandingSendAuthorization` with the live requester.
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
  seed never ran. Gmail always needs an exact human Send decision, including
  interactive requests and every persisted `SendAuthorizationGrant` mode.
  Standing grants retain their Calendar behavior and rows; they never waive
  email review. The handler and final provider boundary re-read the consumed
  approval, binding its frozen envelope, fingerprint, agent, mailbox owner and
  direct continuation. An execution flag or actor-supplied proof alone grants
  nothing. `ApprovalRequest.requiredApproverUserId` keeps a send-as-you
  gate resolvable only by the person it acts as — approval visibility otherwise
  reaches every member who can read a public channel. One shared
  `sendDraftForUser` serves the human button and the agent tool; api services
  are unreachable from the worker, so a second copy forks the state claim and
  the audit trail on day one. Audit transitions are content-free and
  state-accurate: a held draft, an Undo, a final delivery, and an ambiguous
  provider outcome are separate records; an audit outage never changes the
  mail state. Details: `AGENTS.md` → the Google bullets.
- **An attachment is read or saved as the mailbox's owner, and only saving
  keeps a file.** `gmail_attachment_read` returns an attachment's text and
  stores nothing; a PDF or any other binary answers with its size.
  `gmail_attachment_save` takes the same `gmail.read` capability and explicit
  grant and no approval — it reads the mailbox, it sends nothing — and is not
  `safe`, because it stores a file. It stores the bytes through the one
  `FileService` as the owner's pending upload, named and typed from the
  message's own listing, and answers `attachment id=…` for `attachment_read`
  (a PDF reads as text, page by page) and `send_message attachmentIds`
  ([file storage](file-storage.md)). The owner's `user` scope is stamped before
  a byte is fetched, as for every Gmail read. An attachment over 25 MiB is
  refused in words, and the fetch stops streaming at that bound. Gmail can mint
  a fresh attachment id each time it lists a message, so an id missing from the
  fresh listing still fetches the bytes and is matched to the one listed
  attachment of exactly that size; different files of the same size are
  refused rather than guessed between.

### Outbound files

Gmail draft tools and Mail compose accept stored attachment IDs. Draft reads
capture provider attachment bytes through `drafts.get?format=raw`, which
works with the existing compose grant (the message attachment endpoint requires
a read grant). The full and raw captures must have the same provider message ID.
No mailbox copy is stored; capture stays under the
10-file / 25 MiB outbound limit. Plain-text drafts containing files can be
edited and sent. Edits retain existing files and append new distinct files.
The content fingerprint includes filename, MIME type, byte length and SHA-256,
so a same-size replacement invalidates approval. Final dispatch rebuilds MIME
from the captured body and files; it never sends the mutable provider draft ID.
Rich body alternatives retain their existing refusal.

### Held Gmail sends and verification

Only the direct human Send routes may publish an undo hold. Validation stores
`GmailDraftAction.heldHumanSendFingerprint` atomically with that hold; the
worker checks it against the current fingerprint before contacting Gmail and
still checks live account ownership, credentials, and provider content. Agent
sends never publish a hold and recheck their consumed exact approval before
provider dispatch. The migration drains old API/worker replicas because their
hold writers and sweepers cannot enforce this policy.

Legacy holds lacking that proof return through normal recovery to the same
unsent draft, with their provider draft and audit history retained, so the
owner can review and press Send in Mail. This recovery never issues provider
writes or model calls. `dispatching` and `delivery_unknown` retain their
existing uncertain-delivery handling and never become retryable sends.

Export an exclusive migrated `DATABASE_URL` and the hosted test encryption ring,
then run `pnpm exec turbo run test:gmail-send-authorization --filter=@nessie/worker
--filter=@nessie/team-admin --filter=@nessie/api --concurrency=1`. It covers
persisted grants, frozen consumed human authority, final-boundary revocation,
legacy holds, direct human holds, and uncertain-delivery refusal.

### Gmail Pub/Sub push authentication

`api/src/services/gmail-push-auth.ts` verifies Google push JWTs with `jose`
and an explicit RS256 allowlist. It accepts only the two documented Google
issuer strings, the exact configured audience and verified service-account
email, finite required expiry/issued-at claims, and at most 60 seconds of
future issued-at skew. Other registered time claims remain library-validated.

Key discovery stays on the fixed Google JWKS URL through `pinnedFetch`, with
a five-second deadline, redirects refused, at most 20 keys, a five-minute
cache, coalesced concurrent refreshes and a one-minute fetch/failure cooldown.
Token-supplied key URLs never select the fetch destination. RSA keys are
imported once per successful cache refresh and reused by requests; expired
keys cannot authorize a push while a refresh is in backoff. The focused
`test:jwt-auth` Turbo gate covers this policy and key reuse.
