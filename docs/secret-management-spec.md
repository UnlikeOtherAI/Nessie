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

Two independent vault projects gate two surfaces. Configure the one you need:

| Surface | Requires | Without it |
| --- | --- | --- |
| **Save a secret** (`/settings/keys`, `POST /api/secrets`) | `INFISICAL_API_URL`, `INFISICAL_PROJECT_ID`, `INFISICAL_SERVICE_TOKEN[_FILE]` | `503 SECRETS_NOT_CONFIGURED` on save, rotate and revoke |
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

Humans can receive `reveal` only through a future step-up-authenticated flow.
Agents can receive `use` only. An agent can never receive `reveal`.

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
- `reveal` — human-only raw-value disclosure, not implemented in the MVP;
- `manage` — change metadata, replace, rotate, revoke;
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

The current MVP exposes metadata-only create, list, rotate, revoke, and grant
endpoints. It rejects any attempt to grant `reveal` to an agent. No endpoint
returns a secret value.

## Scope

A secret has exactly one home scope: `personal`, `team`, `project`, or
`organization`. A bound personal secret pins both its original UUID scope and
its owner's stable UOA subject. Organisation ownership
has no authority over another person's personal metadata, rotation, revocation,
or grants: only that person or an unexpired explicit user `manage`/`delegate`
grant may perform those operations. A `use` or `reveal` grant alone is not a
metadata listing capability. Team, project and organisation mutation remains
owner/admin-gated and confirms the requested target belongs to the caller's
organisation and selected team. Owners and admins have identical shared-scope
management permissions.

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
on two pages — a person's own, and Keys, which shows the organisation's and
the working team's together:

| Page | Route | Shows | "Add a key" writes |
| --- | --- | --- | --- |
| Your settings → Saved keys | `/settings/keys` | organisation + team + project + own | personal; a project too, for an organisation owner or admin |
| Admin → Keys | `/admin/keys` | organisation + the working team | the working team, or the whole organisation: a choice in the form |

Each level splits Active from Revoked with a `TabBar` in a `?status=` param,
and both pages keep the Scope column, since each shows more than one level.
Saving or revoking on Keys is for organisation owners and admins, matching
`canManageSecretScope`: anybody else reads what is in force there, is told
whom to ask (`AdministratorContact`) and is pointed at Saved keys, where what
their team and organisation set is the part of the cascade that applies to
them. Keys never names another team — the server answers for the working
team only — so another team's keys are reached by switching team; the working
team's page links to Keys from its Overrides tab.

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
  for themselves.
- **Why.** The form used to offer Project to everyone, and the server then
  refused their save with `403 SECRET_SCOPE_DENIED`.
- **A page with nothing left to write** offers no "Add a key" at all. Keys
  never reaches that state: it refuses anyone but an organisation owner or admin at
  every scope and points them at Saved keys, so a non-owner who opens an upper
  level by its address sees the refusal, not an empty page.

## Capture and ingestion

The same deterministic scanner runs in the browser and API. It matches only
structural credential syntax (known provider formats, PEM blocks, JWTs,
credential-bearing connection URLs, and explicit token assignments); it does
not use an LLM or infer intent from prose.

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

The current API is deliberately a control plane, not a credential delivery
path. Before agents use customer secrets, implement a credential broker /
Infisical Agent Proxy boundary with per-tool target-host and operation
allowlists, sanitised responses, and agent egress isolation. Non-HTTP secrets
must be used only by privileged RPC tools, never injected into an agent shell
or environment.

`USE` grants can disclose that a named secret exists, because the model needs
that metadata to select a declaratively bound tool. They never disclose its
value, vault path, token, or permission-management controls. `MANAGE` grants
authorize rotation and revocation; `DELEGATE` grants authorize access changes.

The scanner blocks structural credential formats, common provider prefixes,
and high-entropy token candidates on user message creation, message edits, and
chat uploads before any durable write. It is deliberately a conservative first
boundary, not a replacement for the pending-secret temporary-vault flow,
content extraction from every binary document format, and interception of
integration/webhook or knowledge-base ingestion. Those are required before
enabling agents to consume those other material types.
