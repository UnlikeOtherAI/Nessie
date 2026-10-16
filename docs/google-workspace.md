# Google Workspace in Nessie

The operational detail behind `AGENTS.md` → "Google scopes are a capability
catalog". The invariants themselves are in
[standards/google-workspace.md](standards/google-workspace.md); this file carries
the facts that live nowhere else. Split out of the former `CLAUDE.md` when that file
reached its structure-lint cap.

### Personal Google page

Open **Google** in your personal settings. Its Font Awesome Google brand icon
identifies the single home for Gmail, Calendar, Meet and Contacts authorization.
Connect an account with all supported permissions or select individual ones.
Open an existing account to grant all, review granted/declined permissions,
unblock a locally blocked capability, resync, disconnect, or manage send approvals.
Google confirms consent; a requested permission is not shown as granted until
Google returns it. This page covers the supported capability catalog, not
unimplemented services such as Drive.

On iPhone and iPad, **Grant all permissions**, **Grant selected permissions**,
individual **Grant** / **Ask again**, and **Sign in again** open the system browser
through the existing connector-authorization bridge. Nessie keeps the same page
open underneath and refreshes accounts and permissions when the app returns to
the foreground. Cancelling consent leaves the provider's current grant intact.
Browser web keeps the provider round-trip in the current tab.

### Google scopes are a capability catalog, and the checks fail closed

`packages/schemas/src/google-capabilities.ts` is the single source of truth for
which Google scopes Nessie may request, what each lets an agent do, and its
verification tier. Never hardcode a Google scope anywhere else, and never
derive a capability from a raw scope string at a call site. Plan and phasing:
[docs/plans/2026-08-31-google-workspace-email-calendar.md](plans/2026-08-31-google-workspace-email-calendar.md).

- **`grantedScopes` is what Google returned, never what we asked for.** A
  person can un-tick individual scopes on the consent screen, so the token
  response is the only truthful account of the grant. `connect()` refuses a
  response carrying no `scope` rather than falling back to the request — the
  fallback that used to be there recorded authority the user had declined.
  *Refresh* keeps a fallback to the stored scopes, where an omitted `scope`
  genuinely means unchanged.
- **Identity comes from the OIDC `id_token`, never Gmail.**
  `users.getProfile` requires a Gmail read scope, so a calendar-only,
  send-only or Meet-only connection could not be established at all while
  identity came from it. `openid email profile` is requested on every connect
  for this reason; issuer, audience and expiry are validated, and Google's
  stable `sub` is stored as `CommsConnection.providerAccountId`.
- **403 is two different failures.** Google reuses it for rate limiting and for
  insufficient scope. Only the rate-limit reasons retry; `insufficientPermissions`
  is fatal and flagged `scopeMissing`, so a missing scope can surface as a
  request to grant it instead of looping until the job dies.
- **Capability checks are all-of, at the one chokepoint.**
  `loadUserGoogleCommsCredential` takes `requiredScopes` (every one must be
  granted — `contacts.read` needs two), enforces `disabledCapabilities`, and
  refuses `AMBIGUOUS_ACCOUNT` when two of a user's Google accounts qualify
  rather than silently taking the most recently updated one.
- **A local block is not a revocation.** Google's `/revoke` kills a whole
  grant, so removing one capability is a local gate enforced at the chokepoint;
  the UI says "blocked locally — Disconnect to revoke at Google" and must not
  claim otherwise.
- **A composed email is a durable row whose CONTENT an approval binds.**
  Rule and rationale: [standards/google-workspace.md](standards/google-workspace.md) → "An approval over provider content binds
  the content". Facts not restated there: `sendDraftForUser` holds a direct human
  send for an optional caller-selected `holdMs` undo window so the card can offer
  Undo. The human Mail form selects that window with
  `NESSIE_GMAIL_UNDO_WINDOW_MS` (default 15s). The API validates it as a
  non-negative safe integer number of milliseconds while building the server
  context and supplies that resolved value to every send path; malformed,
  fractional, negative or unsafe values fail startup with a configuration error.
  Setting it to `0` explicitly disables
  the undo hold, while the direct Gmail Send action's `immediate: true` remains
  an explicit per-send way to skip a configured hold. The low-level service accepts
  an explicit `holdMs`. A worker sweep dispatches it when the window elapses — without the
  sweep a held send would sit in `sending` forever. A failed read before send
  returns the row to `draft`; an uncertain send stays `delivery_unknown` so
  recovery cannot duplicate the email.
- **The draft card carries identifiers only.** Message metadata is readable by
  everyone who can read the message, and a *dictated* draft involves no read at
  all — so the run basis would be empty and the message unrestricted. The card
  stores `{ draftActionId }` and fetches recipients, subject and body from an
  owner-gated route that 404s indistinguishably; every mailbox card stamps the
  owner's basis explicitly rather than relying on the run having read anything.
- **OAuth state binds its target.** The state row carries the connection being
  widened, the expected provider account and the requested capabilities; the
  callback refuses `account_mismatch` when a different Google account completes
  consent, instead of silently re-pointing that mailbox. A first connect forces
  `prompt=consent` so Google issues a refresh token; an incremental add does
  not, and asks for the union of current and new scopes so a grant never
  narrows.


### UI verification

Run `pnpm --filter @nessie/admin test:e2e:google-permissions` with this
worktree's `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` and a headless Chromium
path when required. The Vite fixture renders the real Google list and shared
account page at their registered routes. It verifies the catalog-wide grant,
a selected Calendar-only grant, existing-account binding, blocked and declined
permission states, legacy account and consent-return links, unavailable-provider
and consent-start errors, the Google sidebar icon, and phone overflow. It also
renders the in-chat card both ways — **Connect Google** for a person with no
Google account, the permission request otherwise — and follows Connect Google
to the first-connection picker. Provider requests are intercepted; the suite
never grants real Google permissions.

The same suite exercises iPhone and iPad bridge hosts: all and selected first
grants, existing-account all and individual grants, declined-permission retries,
reauthorization, cancellation, and foreground refresh from provider results.
It asserts that consent is sent through `nessie:connector-authorization` while
the embedded page stays on its original route. This is a headless bridge fixture,
not a real Google consent or physical-device delivery test.
