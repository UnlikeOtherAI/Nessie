# Tenancy and identity

Part of [Nessie Embedded](overview.md). This chapter answers "identify those
clients by IDs": what a partner, a merchant and a member are in UOA and in
Nessie, how a person the partner authenticated becomes someone a run can act
for, and what a browser inside the partner's page is allowed to hold.

The standing rule it works inside: UOA is the sole authority and durable store
for human identity, profiles, organisation and team membership, and the
organisation structure; Nessie persists a stable UOA reference and
product-specific extension data, nothing else (`docs/brief.md` → "Current SSO
identity invariant"; `docs/standards/team-model.md`).

## The mapping

| Programme | UOA | Nessie today | New in Nessie |
|---|---|---|---|
| Partner | One organisation for its staff | `Organization` bound by `externalOrgId` | `EmbedPartner` |
| Partner as voucher | One identity source (new, U1) | — | A reference on `EmbedPartner` |
| Merchant | One organisation, with its default team | `Organization` + `Team`, born in `materializeUoaTeam` | `EmbedTenant` |
| Member | One user, flagged partner-vouched | `User.uoaSub`, membership projections | Nothing |
| Member's role | Organisation role: owner, admin or member | `OrganizationMember.role` projection | Nothing |
| Who pays | A payer link (new, U3) or the merchant's own credit account | Nothing — "Customer billing stays in UOA" | Nothing |

Two rows carry the weight. A merchant being a whole organisation is decision
D2; a member being a UOA user is D3.

## Why a merchant is an organisation

- **Every boundary already keys on it.** Team scope predicates
  (`packages/db/src/team-scope.ts`), the settings cascade, secrets, model
  availability and audit are per organisation and team. A merchant that is one
  gets all of them without a line of new enforcement — and the team model
  forbids a second enforcement layer.
- **Identification for billing is free.** Every paid Ledger call already
  carries `organization_id`, `team_id` and `user_id` and is stored that way
  (`LedgerEntry.billingOrganizationId` and siblings). UOA reads usage per
  organisation. A merchant-as-organisation is therefore metered per merchant
  with no partner dimension in Ledger and no local export.
- **Nessie already creates organisations this way.** `createUoaOrganisation`
  calls UOA in backend mode with `owner_user_id` and writes nothing locally;
  the local rows appear when a session first switches in.
- **The alternative has a ceiling and a privacy defect.** As teams of the
  partner's organisation, merchants stop at UOA's hard cap of 1,000 teams, and
  the partner's owners and admins would hold administrative standing inside
  each merchant's team.

A merchant organisation has exactly one team. Nothing in embedded offers a
second; a merchant that wants departments has outgrown the sidebar and opens
the full product ("Opening the full product", below).

## New rows

All three hold product enrolment and credentials. None holds a name, an
email, a role or a price.

```
EmbedPartner
  id, organizationId (the partner's own organisation, unique)
  key                 short stable handle, used in keys and event names
  environment         test | live
  status              onboarding | active | suspended | ended
  allowedOrigins[]    exact origins the Bridge may run on
  assertionKeys       JWKS URL or registered public keys
  identitySourceRef   UOA's id for this partner as a voucher (U1)
  brand               accent colour, launcher logo attachment id

EmbedPartnerKey
  id, partnerId, kind (secret | publishable), environment
  hash (SHA-256), prefix shown in lists, lastUsedAt, revokedAt

EmbedTenant
  id, partnerId, environment
  externalRef         the partner's own id for the merchant
  organizationId      unique — a merchant belongs to one partner
  teamId
  status              provisioning | active | suspended | offboarding | ended
  policy              the partner's per-merchant layer (offers-and-hiring.md)
  @@unique([partnerId, environment, externalRef])
```

`EmbedTenant` follows `ProductTeamEnablement`, which already maps a product's
external tenant ids onto a Nessie team. The merchant's display name is the
UOA organisation's name; the partner supplies it at creation and UOA stores
it.

## Partner-vouched members (request U1)

What Nessie needs from UOA is one capability, stated as a contract and not as
an internal design.

**The call.** A registered product domain — `api.nessie.works` — may resolve
`(identity source, external subject)` to a UOA user, creating it when absent.

**What the user is.**

- It has no password, no social link and no second factor. It can never sign
  in on a UOA screen.
- Its email, if the partner sent one, is stored as *asserted by the source*
  and is never a verified address. It is **never** matched to an existing
  account by email. Matching by email would let a partner — or anyone who
  compromised one — mint a session as an existing Nessie customer.
- It holds a domain role on the calling domain, so `owner_user_id` and token
  exchange accept it, and a `tv` epoch, so revocation works as it does for
  everyone.
- It is flagged, so any surface can tell a partner-vouched person from one
  who proved a mailbox.

**What a source is.** One row per partner under the product domain, with a
status. Suspending the source bumps the epoch of every user it vouched for —
one switch ends a compromised partner's sessions.

**What UOA's brief must say.** Today it says "Email is the canonical user
identifier" and that only provider-verified emails are accepted. The amendment
is narrow: a partner-vouched user is identified by its source and external
subject, cannot authenticate to UOA itself, and exists only inside the
organisations that source created. UOA already scopes users per domain when a
domain asks for it (`user_scope: "per_domain"`, brief §22.12), which is the
nearest existing precedent for an identity that is not global.

**Lifecycle.** Removing a member is a partner call that removes the
membership in UOA and bumps the user's epoch. UOA tombstones a removed
membership today and refuses a re-invite; a partner-vouched member must be
re-addable by the same source, which U1 has to state.

*Rejected:* the partner registering as its own UOA domain and users being
scoped to it. It doubles every partner's integration (UOA and Nessie), and
token exchange from the partner's domain would make the partner, not Nessie,
the party Ledger trusts.

## Roles

UOA has three organisation roles and Nessie treats owner and admin alike
(`docs/standards/organization-administration.md`). The partner therefore maps
each of its own roles onto one of two:

| Partner asserts | UOA role | In the sidebar |
|---|---|---|
| `owner` on the first member of a new merchant | owner | Hire, end, approve; billing where UOA says so |
| `admin` | admin | The same |
| `member` | member | Talk to hired agents, hand over files, answer confirmations addressed to them |

The role in an assertion is a request to UOA, relayed as a membership write
in backend mode. What a session may do is then decided from UOA's answer, not
from the assertion — a partner cannot make someone a billing manager by
saying so; UOA computes that from state.

A person at two merchants (a franchise owner) is one user with two
memberships. A session names one merchant; changing merchant is a new session
from the partner's backend, which is the embedded equivalent of a team switch
and, like one, is the authorization.

## Provisioning a merchant

Merchants are created explicitly (`PUT /api/partner/v1/merchants/{ref}`) or on the
first session minted for an unknown `externalRef` when the partner allows
just-in-time creation. Either way the steps are the same and each is
idempotent on `(partner, environment, externalRef)`.

```
partner backend ── secret key + member assertion (role owner) ──► Nessie
  1. verify key, assertion signature, audience, expiry, single-use jti
  2. UOA  resolve (source, external subject)            → sub, tv        [U1]
  3. UOA  POST /org/organisations  owner_user_id = sub  → org, defaultTeam
                                   (backend mode, exists today)
  4. Nessie  materializeUoaTeam under the per-external-org advisory lock
             (the only place local Organization and Team rows are born)
  5. Nessie  EmbedTenant { partner, externalRef, organization, team }
  6. UOA  payer link, when the partner pays                              [U3]
```

Step 3 is rate limited per domain per hour in UOA today; a partner importing
ten thousand merchants needs that limit raised or a bulk path (U7). Until
then the import is a queued job that respects the limit and reports progress
on the Console's Merchants page.

A step that fails leaves the tenant in `provisioning` with the reason; the
call is safe to repeat. No local organisation is ever written without UOA
having proven the team — the same rule every other organisation follows.

## The embedded session

**Minting.** The partner's backend calls `POST /api/partner/v1/sessions` with
its secret key and a member assertion. Nessie resolves the member (U1),
upserts the membership if the role changed, confirms service access with UOA,
and returns a token. The partner's page hands it to the sidebar frame.

**The member assertion.** A JWT signed by a key the partner registered:

| Claim | Meaning |
|---|---|
| `iss` | The partner's key handle |
| `aud` | The exact URL of the route being called — for a session, `https://api.nessie.works/api/partner/v1/sessions` |
| `sub` | The partner's stable id for the person |
| `merchant` | The partner's id for the merchant |
| `role` | `owner`, `admin` or `member` |
| `name`, `email`, `locale` | Optional display claims, relayed to UOA, never stored by Nessie |
| `origin` | The origin the page is served from; must be one the partner registered |
| `exp` | At most 60 seconds after `iat` |
| `jti` | Single use; a replay is refused |

This is `X-UOA-Subject-Assertion`'s shape pointed at Nessie, and the same
reasoning: a short-lived signed statement, not a stored secret, names the
person.

**The token.** An ordinary Nessie access JWT — `sub`, `sid`, `org`, `team`,
`roles`, `tv` — with two additions: `surface: "embedded"` and the bound
`origin`. Its lifetime is ten minutes. There is no refresh cookie: when it
nears expiry the frame asks the page, the page asks the partner's backend,
and a new session is minted. An `AuthSession` row backs it, so revocation by
`sid`, by the user's `tokenVersion` and by UOA's epoch all work unchanged.

**Where it is accepted.** Only on an explicit allowlist in
`api/src/lib/global-auth-hook.ts`, the mechanism that already confines a
`nag1_` credential to `/mcp` and answers `AGENT_CREDENTIAL_OUT_OF_SCOPE`
elsewhere:

- `/api/embed/v1/*` — listings, hires, consent, the bridge channel, the
  sidebar's own reads;
- the conversation routes the sidebar needs and no others: a thread's
  messages and stream, the user event stream, uploads and attachments, an
  agent card's respond route, an approval's resolve route, starting a
  conversation with a hired agent;
- the billing reads and hosted actions UOA authorises for that person.

Every other route answers `EMBEDDED_SESSION_OUT_OF_SCOPE`. An embedded
session cannot create an agent, open a connector, read the App Store or reach
any administration route. Inside the allowlist each route applies its
ordinary access predicate as that user in that team; the allowlist narrows,
it never grants.

**What it is not.** It is not a paired credential (those name a human who
approved a device), not a machine credential for an organisation (there is
still none), and not a session a person can carry to `app.nessie.works`.

**Service access.** Nessie confirms direct service access with UOA when it
issues a session after SSO. An embedded session is a person using Nessie
directly, so the confirmation is made — it is how UOA refuses a suspended
merchant — but the tariff a merchant organisation sits on must not count its
members as Nessie seats: the published Nessie price is per user, and an
embedded merchant buys hires, not seats. Request U2 covers a confirmation
that names the embedded surface and a tariff with no seat basis.

## The partner's own calls

A server call that does not act for a person — creating a merchant, posting
an event, reading listings — is authenticated by the secret key alone and
acts as the partner: it can reach `EmbedTenant`, `EmbedHire` and their
product data, and nothing inside a merchant's team. There is deliberately no
partner credential that reads a merchant's conversations, documents or
tickets.

A server call that does act for a person — sending a message, resolving an
approval, hiring with a consent record — carries a member assertion and runs
as that user, through the same functions the sidebar's routes call.

## Unattended work

A routine or a partner event starts a run with nobody present. The rule is
D9: it acts as the member who consented to the hire.

- At consent, the hire captures that member's launch origin — subject,
  organisation, team, epoch — exactly as a schedule captures its creator's
  (`packages/team-admin/src/trigger-launch-origin.ts`).
- Every routine the hire creates carries that origin. Its runs have a
  `user_id`, so Ledger attribution completes and disclosure has a person to
  reason about.
- When the origin stops being valid — the member was removed, their epoch
  moved, their role dropped below what the hire needs — the trigger goes to
  `needs_reauthorization`, the hire to "needs attention", and one alert goes
  to the merchant's owners. Any owner or admin re-authorises by confirming
  the hire; the new origin is theirs.
- "Identity is attribution, not a renewable financial authorization"
  (`docs/plans/2026-10-04-token-billing-correctness.md`). Long unattended work
  depends on the job-scoped renewal capability that plan already asks UOA
  for (U6 here); until it exists, an unattended run is bounded by the
  delegation's lifetime rules as every schedule is today.

*Rejected:* the `clients.reply` shape, "as the agent, and never as a person".
It is right for a stranger's inbound message. A hire is not a stranger's
message: someone inside the merchant asked for this work to be done and
agreed to pay for it.

## What the partner's staff can see

Partner staff are members of the partner's organisation only. The Console's
Merchants pages read `EmbedTenant` and `EmbedHire` and their health —
enrolment, which listings are hired, state, last activity time, the reason a
hire needs attention. They never show a message, a document, a task title or
a file name from inside a merchant's team, because those rows belong to
another organisation and the partner holds no membership there.

Support that needs to look inside is a merchant's decision: a time-boxed,
audited grant an owner gives from the sidebar. It is not in the first phases
and is listed as an open question in [delivery.md](delivery.md).

## Lean bootstrap

`attemptSystemAgentsBootstrap` provisions the Personal Assistant, the
Librarian and the global agents at login, provisioning and team switch. A
session whose surface is `embedded` skips it: none of those agents is
reachable from the sidebar, and a programme with tens of thousands of
merchants should not carry six idle agents per organisation. The approval
rule that copies a card into an approver's Personal Assistant conversation
has no such conversation to use here; embedded approvals reach approvers
through team-visible work threads and the launcher's count instead (see
[offers-and-hiring.md](offers-and-hiring.md) → "Approvals").

## Opening the full product

A merchant that wants the whole of Nessie signs in at `app.nessie.works`.
That requires a real UOA identity: the member verifies a mailbox with UOA,
and UOA links the partner-vouched user to the verified one as an explicit,
user-driven step. The organisation is already theirs; the first full sign-in
runs the ordinary bootstrap. This is a later phase and needs its own UOA
contract; it is recorded so that nothing in the first phases forecloses it.

## The pilot path, with no UOA change

Until U1 exists, a design partner can run with identities UOA already
understands:

- The first time a member opens the sidebar in a browser, the frame asks for
  an email and a code — UOA's existing hosted sign-in, opened from the frame.
  The frame keeps the resulting refresh in partitioned storage for that
  browser.
- The member is an ordinary UOA user; the merchant's organisation is created
  through the existing owner flow; colleagues join by UOA's existing email
  invitation.
- The partner's assertion still names the merchant, so the session opens on
  the right organisation, but it vouches for nobody.

This costs one verification per person per browser and stores no identity
link in Nessie. It is honest for a pilot of tens of merchants and wrong for
the product; it is replaced, not kept beside U1.

## Standing rules, checked

| Rule | How this chapter keeps it |
|---|---|
| UOA is the sole identity store; no local accounts or profile copies | Members are UOA users; Nessie stores `uoaSub`; display claims are relayed, not kept |
| One UOA organisation is one `Organization`; no flattening, no second hierarchy | A merchant is its own organisation; `EmbedTenant` is enrolment, the payer link is UOA's |
| Local rows are born only from a team UOA has proven | Step 4 reuses `materializeUoaTeam` |
| Teams are wholly independent; no second enforcement layer | One team per merchant; the allowlist narrows routes and adds no data rule |
| A credential is never an identity | The secret key identifies the partner; a person is named only by a fresh assertion |
| The worker receives a serialized context, not a session token | Embedded runs are enqueued with the same `AuthorizedActionContext` |
| Billing authority comes from UOA, never from a local role | The asserted role is a request; UOA's answer decides |
| Direct-access confirmation only for a person signing in | It is made at session mint, for a person, and never for a routine |
