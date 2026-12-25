# Secret management

## The vault is required to save a secret

**Nessie cannot store a secret without a configured Infisical vault.** Nessie
holds metadata; the vault holds every value. With no vault there is nowhere
safe to put one, so the write is refused rather than downgraded — there is
deliberately no PostgreSQL fallback and no plaintext path.

For temporary personal-model testing only, explicit `NESSIE_MODE=local` plus
`NESSIE_LOCAL_SUBSCRIPTIONS_MEMORY=1` keeps subscription credentials in the
embedded API/worker process. Nothing is saved to disk; restarting requires
relinking in Connected accounts. A configured subscription vault takes priority.
This switch has no effect in hosted or self-hosted mode and does not enable
the ordinary Save a secret surface. See [local CTO verification](testing/local-cto.md).

For the same kind of local testing of the Secrets surface itself, explicit
`NESSIE_MODE=local` plus `NESSIE_LOCAL_SECRETS_MEMORY=1` gives the API a vault
held in its own memory (`createLocalMemorySecretVault`,
`api/src/services/secret-vault.ts`), so a local install can save, show, change
and remove a secret end to end. Nothing reaches disk or PostgreSQL; a restart
loses every value, and the rows it leaves answer `502 VAULT_UNAVAILABLE` when
shown. A configured Infisical always wins, and hosted and self-hosted modes can
never select it (`selectSecretVault`). The server context creates the one vault
every route and the agent-card capture use.

Two independent vault projects gate two surfaces. Configure the one you need:

| Surface | Requires | Without it |
| --- | --- | --- |
| **Save a secret** (`/settings/keys`, `POST /api/secrets`) | `INFISICAL_API_URL`, `INFISICAL_PROJECT_ID`, `INFISICAL_SERVICE_TOKEN[_FILE]` | `503 SECRETS_NOT_CONFIGURED` on save, rotate, revoke and show |
| **Personal model subscriptions** (Your AI plans; `/settings/accounts?tab=ai`) | `NESSIE_SUBSCRIPTION_VAULT_API_URL`, `_PROJECT_ID`, `_TOKEN` | Card reads "Not available on this deployment"; linking refused |

These are **two separate Infisical projects on purpose**, never one shared
identity: the Secrets project's personal partition holds a person's ordinary
captured secrets, so an identity scoped there could read all of them. A
subscriptions token must be refused (403) against the Secrets project.
Provisioning, the isolation check, and rotation are in
[deployment/why-these-choices.md](./deployment/why-these-choices.md) → "Personal model subscriptions vault" and
"Infisical vault". In Compose, Infisical only runs with
`COMPOSE_PROFILES=secrets`.

Listing secrets keeps working without a vault — `GET /api/secrets` reads
Nessie's own metadata rows and never touches Infisical. Only writes need it.

### What does *not* go through the vault

So an operator is not misled into thinking a missing vault breaks everything:
connector and OAuth credentials are a **separate legacy store** and are
unaffected. UOA refresh credentials, MCP OAuth access/refresh tokens, and
APNs/FCM push secrets use purpose-bound AES-256-GCM envelopes under the
deployment's independently versioned encryption key ring, addressed by opaque
`secret_*` / `credentialRef` pointers. An envelope records its key version and
purpose; a retained previous root is read then replaced under the active version
before that root is retired. This is the migration concern named under
"Authority split" below, not a second vault. Org
inference-provider keys and the deployment model key are environment variables
and are likewise unaffected.

HubSpot sync's `secret_hubspot_sync_*` family (including its personal-key
subfamily) uses the existing `mcp.oauth` purpose and participates in the same
resolver and at-rest rotation inventory. A personal key is encrypted there;
its exchanged short-lived bearer is held only in a bounded process cache.

The durable at-rest inventory is intentionally explicit: UOA session refresh
credentials; MCP OAuth, MCP credential, push, browser and dashboard references;
product webhook secrets; board-source credentials and webhook secrets;
communications credentials and temporary encrypted Clients import staging;
connected-mail passwords; cloud-browser session
capabilities; and executor command payloads/results. The operator-only
`pnpm --filter @nessie/api rotate:at-rest-secrets` command authenticates and
rewrites that complete inventory. Its required deploy-old-and-new, report,
zero-conflict, and retirement sequence is the authoritative configuration
runbook in [deployment/configuration.md](deployment/configuration.md#at-rest-encryption-rotation).

One-way verifier hashes, including `ownershipProofHash`, are intentionally outside this inventory: they cannot be decrypted or re-encrypted and are not encrypted-at-rest secret material.

## Security invariant

The unqualified [T13 session-answer source](plans/2026-11-07-t3-coding-sessions/session-answers.md)
extends the canonical Infisical adapter with exact-object save reconciliation
and purpose-bound sealed use. It exposes no raw-value endpoint. Production
claim schema is authored in additive migration `20261108007000` but unrun.
Original-session admission, one-use delivery and routes remain unbound; existing
capture doors are not redirected by this source checkpoint.

A language model may know that a secret exists and may be authorised to use it,
but secret material must never enter model context, prompts, tool definitions or
arguments, tool results, memory, embeddings, search, logs, traces, error
reports, notifications, summaries, or inter-agent messages.

A person who may manage a secret can see its value, in their own interactive
session, after proving again that they are present — the one raw-value path
([Showing a secret](#showing-a-secret)). Agents can receive `use` only. An
agent, a paired agent, an MCP client, the page assistant, an API key or any
machine credential can never see a value.

## How a secret is captured

Two doorways, and both end at the same vault seam
(`api/src/services/secret-vault-write.ts`):

1. **The person types it.** The structural scanner
   (`packages/schemas/src/secret-scan.ts`) runs in the composer and again at
   every ingress route, which refuse with `422 SECRET_INTERCEPTED` so the value
   never reaches PostgreSQL. The composer raises the capture dialog instead.
2. **An agent asks for it, or spots one.** Every agent's system prompt carries
   `AGENT_SECRET_SAFETY_INSTRUCTION`, which names the one thing it can do:
   post a card with a `secret` block whose destination is `vault_secret`, with
   the name pre-filled. This is the path for a credential the scanner cannot
   recognise — an in-house token format, or a secret sitting in prose — because
   the judgement is the model's rather than a pattern's.

The second doorway is also the only one that can act after the fact. A model
notices a credential *already stored*, so its card may name one message in its
own thread (`redactMessageId`); pressing the card rewrites that message to the
masked form in the same transaction, and deletes the `thoughts` rows captured
from it, so the value is gone from every later context window — a message is
copied into memory at send time, and rewriting the message alone would leave
recall handing the credential straight back. The replacement is computed by the
server from the value the person typed — an agent chooses the target, never the
text — and the rewrite is floored at twelve characters so it cannot be used to
scribble over a message rather than scrub one.

Masking is a structural provider prefix plus twelve `•`: enough to recognise
which credential it was, never enough to reconstruct it.

## Where the scanner runs

The scanner is not one gate but every sink a value can reach, because each is
a different kind of leak:

| Sink | Where |
| --- | --- |
| Human ingress (message, edit, upload, voice transcript) | `422 SECRET_INTERCEPTED`, before persistence |
| Card press, plain `input` values | `422 SECRET_INTERCEPTED` |
| Agent ingress (`send_message`) | Redacted, not refused — a model mid-run has nowhere to put a refusal |
| Live SSE stream | Emission trails the stream so a key split across chunks is caught |
| Provider boundary, loop context, tool results | Redacted |
| Tool-call arguments | Redacted, because they are replayed on every later turn |
| Demonstration capture | Redacted — key-name redaction alone missed values under ordinary keys |

The live stream is the subtle one: it is a separate broadcast from the finished
message, so masking the message alone still showed every viewer the key as the
model typed it.

## Authority split

Infisical is the vault and owns secret values, encryption, versions, rotation,
and vault audit. Nessie owns the user-visible metadata, scope, grants, product
policy, and its own audit trail. The first-class `Secret` and `SecretGrant`
records contain no secret value, ciphertext, encryption key, or vault token.
Existing connector/OAuth secret storage is a separate legacy migration concern;
new secret-capture flows must never add values to Nessie's PostgreSQL database.

Human authorization uses the existing selected-team UOA admission and its
original subject and credential custody. The Secrets routes and agent-card
capture consume the same canonical scope and lock checks. Bound organisations
never use local organisation/team membership or stored profiles as authority.
Only an explicit unbound install retains local membership semantics; a missing,
stale or failed UOA response cannot select that mode. Invalid non-NULL blank
bindings are refused. See [vault authority and reconciliation](testing/secret-vault-authority.md).

`Secret.vaultReference` is an opaque Infisical location. It is the only
connection from a Nessie secret record to vault material. `SecretGrant` contains
the four separate capabilities:

- `use` — perform an authorised operation without disclosing a value;
- `reveal` — reserved. Seeing a value follows `manage` standing
  ([Showing a secret](#showing-a-secret)); an explicit `reveal` grant is
  stored but consulted by nothing, and still can never go to an agent;
- `manage` — change metadata, replace, rotate, revoke, and see the value;
- `delegate` — issue further grants.

Every vault location is hard-partitioned as
`/nessie/<organizationId>/<scopeType>/<scopeId>`, using only stable structural
IDs. Personal paths use the owner user ID, team paths the team ID, project paths
the project ID, and organisation paths the organisation ID. Nessie uses the same
path for create, rotate, and revoke; `vaultReference` records that exact path
with the server-minted opaque secret name. Display names never enter a vault
path, and secret values are neither returned nor logged. The folder hierarchy
is created on demand before a first write, one path segment at a time; a
concurrent already-existing-folder conflict is successful.

The API exposes metadata create, list, edit (`PATCH /api/secrets/:reference`),
rotate, revoke and grant endpoints, and one endpoint that returns a value to a
person (`POST /api/secrets/:reference/reveal`). It rejects any attempt to grant
`reveal` to an agent.

## Scope

A secret has exactly one home scope: `personal`, `team`, `project`, or
`organization`. A bound personal secret pins both its original UUID scope and
its owner's stable UOA subject. Organisation ownership
has no authority over another person's personal metadata, rotation, revocation,
or grants: only that person or an unexpired explicit user `manage`/`delegate`
grant may perform those operations. A `use` or `reveal` grant alone is not a
metadata listing capability. Team and organisation mutation remains
owner/admin-gated. A project's secrets are managed by the organisation's
owners and admins and, for a **protected** project (read in full only by its
members), by its members too — in the selected team, archived or not, and only
while the project is protected: visibility is read at each request, so a
project made public takes its members' standing with it at once. A member of a
public project gets nothing from membership; an explicit `manage` grant still
works. One predicate decides (`projectSecretManagerWhere`,
`api/src/services/secret-vault-write.ts`), read by the single check and by the
list's `viewerMayManage` alike. The parents' project behind a family's Safe is
protected, so it is kept by the parents and every grown-up they let in. The
team interface plays no part. Issuing grants on a project secret stays the
owners', admins' and explicit delegates'. Every scope confirms the requested
target belongs to the caller's organisation and selected team. Owners and
admins have identical shared-scope management permissions.

### The cascade, and the lock

Scopes resolve as one cascade, in the containment order of
[the team model](standards/team-model.md) — **organisation → team → project →
personal** — and the rule is the sentence
[`ScopedSetting`](standards/scoped-settings.md) already states for settings:
**walk from the organisation down, take the most specific secret for a name,
and stop at the first level marked `locked`.** The organisation is the base
everyone inherits; a team overrides it; a person overrides both.

`Secret.locked` is how a level says "this is the credential for everyone
below". It is refused at `personal`, which has nothing beneath it. While a lock
stands:

- `POST /api/secrets` refuses a narrower write for that name with
  `409 SECRET_LOCKED_ABOVE`, and so does an agent card's `vault_secret` press —
  both doors, because one seam cannot accept a row the resolver would then
  never consult.
- Rows already saved below stay visible and are **greyed out**, saying which
  level decided, exactly as `ScopedSettingGate` treats a locked control.
  Hiding them would leave a person wondering where their credential went.

One implementation resolves this for both ends: `@nessie/schemas`
`secret-precedence.ts` (`computeSecretPrecedence` for the screen,
`findSecretLockAbove` for the write). A second ordering beside either caller is
the defect, not the pattern.

### Reads

An owner or admin sees non-personal metadata inside the selected team, their
own personal secrets, and personal secrets explicitly delegated to them with
`manage` or `delegate`. Everyone else sees the same personal subset, the
organisation's secrets, the selected team's secrets, and product projects they
may access in that team. A grant cannot widen that team boundary. A session's
ambient project never narrows the list. `ProjectMember` remains product access
after current UOA team admission; it cannot establish organisation/team standing.
The metadata response omits values, ciphertext and the stored opaque
`vaultReference`; using a secret still requires the separate `SecretGrant`.

Lock ancestry uses the same selected team. A personal write checks its
accessible projects there; a project write checks its organisation and team,
never a sibling team's locks. Both capture doors refresh admission after vault
I/O and check scope/locks again before metadata commit. Final creates serialize
by organisation and name, including creation of an upper-level lock.

User grants on bound installations pin both the product principal UUID and
the stable UOA subject, and require a fresh subject-bound roster read of the
exact selected team. The existing grant endpoint accepts `principalUoaSubject`
for a person without a product reference, or `principalId` for an existing
reference; when both are supplied they must identify the same person. Only
after authoritative target admission may Nessie create a subject-only product
anchor. No roster, email or profile is copied. An unresolvable historical owner
or grant never authorizes through its UUID alone.

### The screens

One component at every level (`admin/src/pages/settings/SecretsPanel.tsx`),
on one page, Security › Access keys, for everybody:

| Page | Route | Shows | "Add a key" writes |
| --- | --- | --- | --- |
| Security → Access keys | `/admin/security?tab=keys`, `/settings/security?tab=keys` (`/admin/keys` and `/settings/keys` redirect) | organisation + the working team + project + own | the person's own; for an organisation owner or admin also a project, the working team or the whole organisation — a choice in the form |

Each level splits Active from Revoked with a `TabBar` in a `?status=` param,
and the Scope column says whose each key is. Saving a shared key is for
organisation owners and admins, matching `canManageSecretScope`: anybody else
saves their own and the form says who saves the rest. The page never names
another team — the server answers for the working team only — so another
team's keys are reached by switching team; the working team's page links to
Access keys from its Overrides tab.

"Add a key" offers only what the viewer's role may write.

- **The rule.** `secretCreationScopes` filters the page's
  `SECRET_CREATION_SCOPES` through `secretScopeWritable`
  (`admin/src/lib/secret-scopes.ts`). That is the admin's render gate for
  `canManageSecretScope`, which stays the authority. Personal is anyone's;
  every shared level admits organisation owners and admins, so
  the role comes from `useIsOrganizationAdmin`.
- **A member** on their own page is offered their own key only.
  In place of the Scope picker, a line says that only an organisation owner or admin
  can save a project key, so they know whom to ask instead of saving one
  for themselves. The server also admits the members of a protected project
  to its secrets (see "Scope"); this form still offers Project to owners and
  admins only, because the page does not know which protected projects the
  viewer belongs to. Such a member keeps the project's keys from the family
  Safe, or through the API.
- **Why.** The form used to offer Project to everyone, and the server then
  refused their save with `403 SECRET_SCOPE_DENIED`.
- **A page with nothing left to write** offers no "Add a key" at all. Keys
  never reaches that state: it refuses anyone but an organisation owner or admin at
  every scope and points them at Saved keys, so a non-owner who opens an upper
  level by its address sees the refusal, not an empty page.

Each row carries its login details under the key and, on a live key the
viewer may manage (`viewerMayManage` on the record — exactly what
`canManageSecret` answers, so a member of a public project sees none on that
project's keys), its value behind Show and Copy, and an Edit button. The table uses fixed column widths so Actions stay in
view beside the settings sidebar; long names and references truncate, with the
full text as their title.

## Login details

A secret has three optional, non-secret fields beside its value, for a login:
`userName` (one line, at most 200 characters), `webAddress` (an `http:` or
`https:` address, `isHttpUrl` in `@nessie/schemas` `apps.ts`, at most 2,048
characters) and `note` (plain text with line breaks, at most 1,000). They are
columns of `secrets` (`user_name`, `web_address`, `note`), returned with the
list, never parsed out of the description and never sent to the vault. The
bounds and the address rule are `SecretLoginFieldsInputSchema`
(`packages/schemas/src/secret-records.ts`), the same on both ends; a form turns
a typed `example.com` into `https://example.com` (`normalizeWebAddress`)
before it sends it. `POST /api/secrets` takes them; an empty string or `null`
clears one on edit.

Migration `20261118120000_secret_login_fields_and_reveal` moved what the family
Safe wrote before them — `LOGIN_…` project secrets whose description was the
Safe's labelled lines (`User name: `, `Web address: `, `Note: `) — into the
fields, leaving the first line as the description. Only rows exactly that shape
moved; one whose address could not be kept as an http(s) address stayed as it
was. The labelled-line parser (`admin/src/family/safe/login-record.ts`) is
gone.

## Editing

`PATCH /api/secrets/:reference` changes a secret's name, description and login
details, for somebody who may manage it, without its value; a new value stays
`POST …/rotate`. A rename is a write of the new name: it takes the same
per-name lock as a create, and is refused `409 SECRET_LOCKED_ABOVE` under a
lock above and `409 SECRET_NAME_TAKEN` when a sibling has it. A revoked secret
is `409 SECRET_NOT_ACTIVE`. The audit row `secret.updated` names the fields
that changed, never their contents, in the same transaction as the change. The
vault is not touched.

## Showing a secret

`POST /api/secrets/:reference/reveal` returns one secret's value to one person.
The order of its checks is the order of its refusals:

1. **A person's own interactive session, and nothing acting for them**
   (`interactivePresence`, `api/src/services/secret-reveal-verification.ts`):
   the request arrived on a session token (`request.authenticatedWith ===
   'session'`), the actor is a user, and the action context carries no agent
   credential, site-agent host handoff, machine purpose, agent or delegated
   identity, and names its session. Paired agents' and voice credentials are
   refused on this route before it runs, and every other non-session
   credential fails this check. `403 SECRET_REVEAL_PERSON_ONLY`.
2. **Not supervised.** The reveal and both proof routes are in
   `SUPERVISED_MEMBER_REFUSED_ROUTES` (`secrets`), so a supervised member is
   refused `403 SUPERVISED_MEMBER` whatever their role, even for their own
   personal secret ([member supervision](standards/member-supervision.md)).
3. **A per-person limit of its own**: 30 shows per ten minutes
   (`secretRevealAccount`, [rate limiting](rate-limiting.md)), answered
   `429 SECRET_REVEAL_RATE_LIMITED` with `Retry-After`, apart from every "not
   allowed".
4. **In the selected team**: another team's secret is `404 SECRET_NOT_FOUND`,
   for an organisation owner too (`secretInTeamWhere`).
5. **May manage it** (`canManageSecret`, `manage`): its owner (or a `manage`
   grant) for a personal secret; owners and admins for shared ones; a member
   of a protected project for that project's (a member of a public project
   only with a `manage` grant). A locked secret above the person's reach is
   listed and greyed, and refused like any secret they may not manage.
   `403 SECRET_REVEAL_DENIED`.
6. **Live**: a revoked or expired secret is `409 SECRET_NOT_ACTIVE`.
7. **Present now**: a proof given by this exact session, person, organisation
   and team in the last **five minutes** (`SECRET_REVEAL_FRESHNESS_SECONDS`).
   Otherwise `403 SECRET_REVEAL_VERIFICATION_REQUIRED` with
   `details.method`. A valid session alone is never enough.

Then the value is read from the vault at exactly the row's stored location
(`SecretVault.revealValue`; a reference that is not that vault's canonical
location for the row is refused, with no legacy-folder fallback), the
`secret.revealed` audit row — who, which secret, when, the IP address and the
user agent, never the value — is committed in a transaction that re-checks
standing and the proof, and only then is `{ value, hideAfterSeconds: 30 }`
sent with `Cache-Control: no-store`.

**Proving presence** uses the mechanism the install already has for a signed-in
person, chosen by the install, never by what the person happens to have:

| Install | Mechanism | Routes |
| --- | --- | --- |
| Bound to the sign-in service (UOA) | The service's action verification: a code it sends, and the person's authenticator code when it asks (`verifyUoaHumanAction`, `/auth/action-verification/start` and `…/verify`), bound to an action digest of the proof row, a random nonce, the person, organisation, team and session | `POST /api/secrets/reveal-verification/challenge`, then `POST /api/secrets/reveal-verification` `{ verification }` |
| Unbound (local) | The person's own password (`verifyPassword`) | `POST /api/secrets/reveal-verification` `{ currentPassword }` |

A bound account is never asked for a local password, and a local install sends
no codes. An account with neither — a bound session without the service's
proof, a local account without a password — gets `method: 'unavailable'` and
`409 SECRET_REVEAL_VERIFICATION_UNAVAILABLE`: it can never see a value here. A
wrong password or code is `403 SECRET_REVEAL_VERIFICATION_FAILED`, never a 401,
which would make a client renew the session and send the password again; one
code proves one request (a second check finds nothing pending). Each attempt
counts against the step-up limits by address and by person. A proof is one
`secret_reveal_verifications` row (`method`, `status`, the nonce and the
service's challenge id, `verified_at`, `expires_at`); it holds no password,
code or value, is audited `secret.reveal_verified`, and the person's expired
rows go when they next prove presence. `GET /api/secrets/reveal-verification`
says which method applies and until when the session already has a proof.

**Where the value may go.** Into one response, and from there into one
component's state. The server logs requests without bodies, never logs a
response, publishes nothing, writes no value into an error, an audit row or a
URL, and attaches no request body to an error report
([error reporting](standards/error-reporting.md)). In the browser,
`useSecretValueReveal` (`admin/src/components/features/secrets/`) takes the
value out of a mutation that is never cached (`gcTime: 0`, reset at once),
keeps it only while the person holds it open, and hides it after
`hideAfterSeconds`, when the window loses focus, when the page is hidden or
left, and when the row goes. `SecretValueReveal` draws it as text only, inside
`data-nessie-private="secret-value"`, which the page assistant's page text,
screenshots and element references skip; the sign-in-again fields are private
DOM too. Copy fetches the value and writes it to the clipboard without drawing
it; its "Copied" hint clears after 1.8 seconds, as the page's other copy
buttons' do. On the web nothing clears the clipboard itself: a page cannot tell
whether what is there is still ours. The phone apps do. Every secret copy goes
through `SecretPasteboard.swift` or `SecretClipboard.kt`: a Safe password lasts
as long as a shown one, any other secret 30 minutes. iOS expires the item
itself. Android marks it sensitive and clears it with a timer, or on the next
return to the app when the process ended first.

Shaking a phone opens Feedback with a picture of the screen attached. No picture
is taken, and nothing opens, while a secret is shown or typed: such a control
says so with `secretOnScreen` (iOS) or `SecretOnScreen` (Android), and a new one
must too. The picture stays in memory until Feedback takes it, and the person
can remove it before sending. Android writes it to a cache file only for the
upload itself.

One control serves both doorways (`SecretValueReveal` with
`SecretRevealVerificationDialog`): Security › Access keys in every admin
language, and the family Safe's Logins in English and Czech. Leak checks are
`api/test/secret-reveal-leak.test.ts` and the error-reporting pair; the gates
are in [family Safe secrets](testing/focused-gates/family-safe-secrets.md).

## Capture and ingestion

The same deterministic scanner runs in the browser and API. It matches only
structural credential syntax (known provider formats, PEM blocks, JWTs,
credential-bearing connection URLs, and explicit token assignments); it does
not use an LLM or infer intent from prose.

The path of an `http(s)` URL is a name, however long its segments run: a
document id, a profile slug or a content hash. The userinfo before `@` and the
query string and fragment are still scanned, and Slack, Discord and Telegram
webhooks, whose secret is their path, have their own structural patterns. A
length rule that treated any 48-character path run as a key refused a
LinkedIn connections export over one profile slug, and was removed.

The composer scan happens before a chat request, optimistic message, or draft
write can survive. Every message composer runs it through one hook,
`admin/src/components/features/channels/useSecretCapture.ts`, and opens the
same protected capture form with a suggested key name.

**The form always opens on Personal.** Personal is the one scope every
signed-in person may write (`canManageSecretScope`). A project secret is
listed to every member of the project and, through the cascade above,
outranks their team's and organisation's secret of the same name. Making a
credential the project's is therefore the person's choice, never the default.

- **Where the project is offered.** The room's project appears as "This
  project", never preselected, only in an ordinary project room
  (`type: 'standard'`, `scope: 'project'`, neither a group DM nor a system
  conversation). It is offered only to an organisation owner or admin, the roles
  that may write it. `secretCaptureProjectId` states the rule, and asks the
  same `secretScopeWritable` the Secrets pages use (see "The three screens").
- **Where it never is.** A DM, a group DM and a system conversation are stored
  in their team's own project whoever they address, and a standalone room in a
  hidden container. That project says nothing about who is being written to,
  so it is never offered.
- **Why the rule changed.** The form used to preselect the room's project,
  which every room carries. Every member and admin who pressed Save got
  `403 SECRET_SCOPE_DENIED` until they switched to Personal. An owner's DM
  credential went to the team's storage project.
- **New message.** The New message page's first message has no room at all.
  It is scanned before `POST /api/channels/conversations`, so a discarded
  credential leaves no conversation behind.

The form's value control contains only the
provider's structural prefix (for example `sk_live_`) plus twelve bullet
circles; the raw value remains transient React state and is posted only to
`POST /api/secrets`. An explicit assignment such as `API_KEY=…` stores only
the right-hand credential bytes, not the assignment syntax.

After the vault accepts the secret, the composer sends a new replacement turn:
the person's original text with every detected value reduced to its safe
prefix and bullet mask, plus the approved secret name. That replacement is the
only version which reaches PostgreSQL, realtime, memory, indexing, or a model.
Discard sends no turn. This implements the requested replace semantics without
ever persisting a raw message that would later need deletion. The server scan
still repeats before message persistence and returns `SECRET_INTERCEPTED` to a
client which bypasses the composer.

Every primary and delegated agent receives one compact system-prompt rule: do
not ask for, repeat, or place secrets in chat or model-visible tool arguments;
the secure form owns capture, and masked text is only a protection notice. A
final provider-bound scan covers conversation history, memory, checkpoints,
and upstream stage text. The agent loop also masks initial context and model
output, while the shared tool boundary masks textual tool inputs, results, and
durable `ToolCall` previews. These are defence in depth; they do not make a raw
secret available to an agent.

Nessie's first-class Secrets surface writes to its configured Infisical vault.
It does **not** write GitHub Actions repository or environment secrets: that
would require a separately authorised GitHub destination and GitHub's encrypted
secret-write API, which this flow must not pretend to provide.

Binary attachment content scanning, structured secret mentions, and a
temporary-vault interception flow remain Phase 1 follow-ups. Text pasted
through the oversize-file escape hatch and textual tool results use the shared
scanner today; arbitrary uploaded binary files are not yet secret-safe inputs.

## Deployment

`infrastructure/compose/docker-compose.prod.yml` runs Infisical and its Redis
sidecar alongside Nessie, with a separate `infisical` database and database
role on the existing `nessie-postgres` cluster. PostgreSQL and Redis have no
host ports. Caddy is the only ingress to `vault.unlikeotherai.com`.

The dedicated Infisical machine-identity access token is mounted as a Docker
secret into the API container at `/run/secrets/infisical_service_token` (the
filename is retained as a legacy deployment contract). The identity has no
organisation-level access and belongs only to the Nessie Secrets project. The
worker, executor, and agent sandboxes do not receive it. The host-only Compose
variable names and provisioning commands are documented in
[deployment.md](./deployment.md).

## Next phases

For agents the API is deliberately a control plane, not a credential delivery
path; its one delivery is to a person, under "Showing a secret". Before agents
use customer secrets, implement a credential broker /
Infisical Agent Proxy boundary with per-tool target-host and operation
allowlists, sanitised responses, and agent egress isolation. Non-HTTP secrets
must be used only by privileged RPC tools, never injected into an agent shell
or environment.

`USE` grants can disclose that a named secret exists, because the model needs
that metadata to select a declaratively bound tool. They never disclose its
value, vault path, token, or permission-management controls. `MANAGE` grants
authorize editing, rotation, revocation and, for a person, showing the value;
`DELEGATE` grants authorize access changes.

The scanner blocks structural credential formats, common provider prefixes,
and high-entropy token candidates on user message creation, message edits, and
chat uploads before any durable write. It is deliberately a conservative first
boundary, not a replacement for the pending-secret temporary-vault flow,
content extraction from every binary document format, and interception of
integration/webhook or knowledge-base ingestion. Those are required before
enabling agents to consume those other material types.
