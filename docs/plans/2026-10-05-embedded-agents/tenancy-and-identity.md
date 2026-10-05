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
| Member | One user, flagged partner-vouched | `User.uoaSub`, membership projections | No new row, but a new member path — today's cannot create one ("The member in Nessie") |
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
  status              onboarding | active | suspended | ended
  liveEnabledAt       null until the go-live checklist is complete; test is
                      always available, and keys and tenants carry the
                      environment they belong to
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

`externalRef` is a new kind of datum for Nessie: another company's handle for
a tenant. `ProductTeamEnablement` is the nearest row in shape — one row per
team per product — but its external ids are UOA's own. The reference is an
opaque string Nessie never interprets. The merchant's display name is the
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

**Membership is part of the same request.** The team model forbids a
membership write relayed "with only a domain-hash bearer, because that would
replace UOA's live authorization with a local membership decision"
(`docs/standards/team-model.md`), and says of the one existing relay that
"backend mode is not an option". A partner's word arriving at Nessie and
being turned into a backend-mode membership write would be exactly that. So
adding, re-roling and removing a vouched member are UOA's decisions under
U1: UOA authorises *the source* to manage vouched members inside the
organisations that source created, and Nessie's call names the source. This
is the fifth owner decision in the overview.

**Lifecycle.** Removing a member removes the membership in UOA and bumps the
user's epoch. U1 has to state that the same source can add the same subject
again later.

*Rejected:* the partner registering as its own UOA domain and users being
scoped to it. It doubles every partner's integration (UOA and Nessie), and
token exchange from the partner's domain would make the partner, not Nessie,
the party Ledger trusts.

## Roles

UOA's default organisation roles are owner, admin and member (a domain may
configure others) and Nessie treats owner and admin alike
(`docs/standards/organization-administration.md`). The partner therefore maps
each of its own roles onto one of two:

| Partner asserts | UOA role | In the sidebar |
|---|---|---|
| `owner` on the first member of a new merchant | owner | Hire, end, approve; billing where UOA says so |
| `admin` | admin | The same |
| `member` | member | Talk to hired agents, hand over files, answer confirmations addressed to them |

The role in an assertion is a request to UOA, made under U1. What a session
may do is then decided from UOA's answer, not
from the assertion — a partner cannot make someone a billing manager by
saying so; UOA computes that from state.

A person at two merchants (a franchise owner) is one user with two
memberships. A session names one merchant; changing merchant is a new session
from the partner's backend, which is the embedded equivalent of a team switch
and, like one, is the authorization.

## The member in Nessie

"Nessie stores no identity" is the goal; today's code cannot reach it for a
vouched member, and one of its paths would be dangerous if reused.

- **`User.email` is required and unique, and `displayName` is required**
  (`api/prisma/schema.prisma`). A member with no email cannot have a row.
- **A subject miss falls back to email.** `resolvePrincipalUser`
  (`api/src/services/team-principal.ts`) looks a new subject up by email:
  a row with another subject throws `UoaSubjectConflictError`, and a row
  with none is *adopted*. For a verified mailbox that is sound. For an
  email a partner merely asserted it is the takeover the UOA contract
  forbids — a vouched member whose asserted address matched a local or
  pre-subject row would become that account, and one whose address matched
  an existing customer's would be locked out.
- **Local rows are born from a UOA session.** `materializeUoaTeam` is fed by
  the identity a UOA session rotation returns
  (`api/src/services/uoa-team-switch.ts`), and that path runs
  `attemptSystemAgentsBootstrap` unconditionally.

So the member path is new code, small and specific:

1. A vouched arm in principal resolution that looks up by `uoaSub` and
   nothing else. It never reads or writes the email column for a flagged
   subject.
2. `User.email` becomes nullable, unique where present. A vouched row has
   none. Its display name is the mirror every UOA-linked row carries today —
   the documented migration gap — written from UOA's answer and nothing
   more.
3. An entry beside the session path, fed by U1's answer (subject, epoch,
   organisation, team, role), that takes the same per-external-organisation
   lock and births rows through the same function, and does not run the
   system-agent bootstrap.

Nothing here is a second identity store: the row holds a UOA subject and the
existing mirror, and every membership fact is still UOA's.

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

Creating a merchant always needs an owner: UOA requires `owner_user_id`, so
the call carries an assertion naming one, whether or not that person is
present. An import is the same call per row, each naming the owner's
external subject — the partner vouches for people who have not yet opened
the sidebar, which is what vouching is.

A step that fails leaves the tenant in `provisioning` with the reason; the
call is safe to repeat. No local organisation is ever written without UOA
having proven the team — the same rule every other organisation follows.

## The embedded session

**Minting.** The sidebar frame generates a key pair it cannot export and
gives the page its thumbprint. The page asks the partner's backend for a
session; the backend calls `POST /api/partner/v1/sessions` with its secret
key, a member assertion and that thumbprint. Nessie resolves the member
(U1), confirms service access with UOA, and returns a one-time **session
code** bound to the thumbprint. The page hands the code to the frame, and
the frame redeems it with a proof signed by its key. The access token
exists only inside the frame and every request it makes carries a fresh
proof from the same key, so a token copied out of a network log is useless.

The page therefore never holds a usable credential. What a script on the
partner's origin can still do is ask the partner's backend for a session of
its own, with its own key — it is, to the partner, the signed-in member.
That is the limit of any design in which the partner vouches, and it is
why decisions need more than a session ("Decisions", below).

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
`roles`, `tv` — with three additions: `surface: "embedded"`, the bound
`origin`, and the thumbprint of the key that must prove possession. Its
lifetime is ten minutes. There is no refresh cookie: when it nears expiry
the frame asks the page, the page asks the partner's backend, and a new
code is minted. An `AuthSession` row backs it, so revocation by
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
- connecting an app an offer lists as optional — a route that mirrors the
  App Store's connect for those catalogue entries and no others;
- the billing reads and hosted actions UOA authorises for that person.

Every other route answers `EMBEDDED_SESSION_OUT_OF_SCOPE`. An embedded
session cannot create an agent, open a connector, read the App Store or reach
any administration route. Inside the allowlist each route applies its
ordinary access predicate as that user in that team; the allowlist narrows,
it never grants.

**Decisions.** A session is enough to read and to talk. Agreeing to
something — a hire's consent, an approval of a write or a destructive
action, pausing or ending a hire — also needs a signature from a **decision
key**: a second non-exportable key the frame creates the first time a
member decides anything in a browser, held in the frame origin's storage
for that site and registered against the member. A session minted by a
script, or by anyone who lifted the partner's own session, has no such key
and can decide nothing. Enrolling a key in a new browser is confirmed from
a browser that already has one or by the partner's own step-up; the first
enrolment for a member is the one moment that rests on the partner's
vouching alone, and the hire screen is where it happens, in front of the
person.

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

The secret key alone reads the partner's own product data — listings,
`EmbedTenant`, `EmbedHire`, health — and posts events. Every call that
changes something carries an assertion signed with the partner's signing
key as well: a member assertion when it acts for a person, an operator
assertion (naming someone on the partner's own staff) when it suspends a
merchant, offboards one, replaces a credential or repoints a webhook. A
leaked secret key therefore reads enrolment and nothing else.

A call with a member assertion runs as that user, through the same
functions the sidebar's routes call. It should be said plainly what that
means: **a partner's backend, holding both secrets, can act as any member
of its own merchants** — read their conversations, send messages, hire —
with nobody present. That is what vouching is; the agreement, the audit
trail and the decision key bound it, and nothing pretends otherwise. What
it cannot do is decide: approvals of writes and consent to protected access
are made on Nessie's origin with a decision key, in every tier
([partner-api.md](partner-api.md) → "Decisions").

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
Librarian and the global agents at login, provisioning and team switch — and
the team-switch path calls it unconditionally today. The member path above
does not call it: none of those agents is
reachable from the sidebar, and a programme with tens of thousands of
merchants should not carry six idle agents per organisation. The approval
rule that copies a card into an approver's Personal Assistant conversation
has no such conversation to use here; embedded approvals need a placement
rule of their own (see [offers-and-hiring.md](offers-and-hiring.md) →
"Approvals").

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
  In the pilot the frame is simply a Nessie web client on its own origin: it
  holds Nessie's ordinary refresh for that browser, in storage partitioned
  to the partner's site. (The "no refresh" rule above describes the vouched
  path, where there is no sign-in to refresh.)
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
| No membership write on a domain bearer alone | Vouched membership is UOA's decision under U1; the call names the source |
| Matching by email alone is the takeover vector | The vouched arm resolves by subject only and never touches the email column |
| The worker receives a serialized context, not a session token | Embedded runs are enqueued with the same `AuthorizedActionContext` |
| Billing authority comes from UOA, never from a local role | The asserted role is a request; UOA's answer decides |
| Direct-access confirmation only for a person signing in | It is made at session mint, for a person, and never for a routine |
