# Tenancy and identity

Part of [Nessie Embedded](overview.md). This chapter answers "identify those
clients by IDs": what a partner, a merchant and a member are, how the
partner's id for a merchant is tied to a Nessie account, how a person signs
in from inside someone else's product, and who a run acts for when nobody is
there.

It follows Ondrej's decision of 2026-10-05 — merchants get a Nessie account
as part of the implementation deal — and the standing rule that UOA is the
sole authority and durable store for human identity, profiles, membership and
the organisation structure, while Nessie persists a stable UOA reference and
product-specific extension data (`docs/brief.md` → "Current SSO identity
invariant"; `docs/standards/team-model.md`).

## The mapping

| Programme | UOA | Nessie today | New in Nessie |
|---|---|---|---|
| Partner | One organisation for its staff | `Organization` bound by `externalOrgId` | `EmbedPartner` |
| Merchant | One organisation with its teams — an ordinary account | `Organization` + `Team`, born in `materializeUoaTeam` | `EmbedTenant`, the link |
| Member | One user with a verified mailbox | `User.uoaSub`, membership projections | Nothing |
| Member's role | Organisation role, as UOA says | `OrganizationMember.role` projection | Nothing |
| Who pays | The merchant's own credit account and tariff | Nothing — "Customer billing stays in UOA" | Nothing |

Everything in the last column of the first two rows is enrolment and
credentials. Nothing in it is a name, an email, a role or a price.

## Why a merchant is its own account

- **Every boundary already keys on it.** Team scope predicates
  (`packages/db/src/team-scope.ts`), the settings cascade, secrets, model
  availability and audit are per organisation and team. A merchant that is
  one gets all of them without a line of new enforcement — and the team model
  forbids a second enforcement layer.
- **Identification for billing is free.** Every paid Ledger call already
  carries `organization_id`, `team_id` and `user_id` and is stored that way.
  A merchant's usage is therefore a separate ledger with no partner
  dimension anywhere.
- **Billing exists.** The organisation is a UOA billing customer the moment
  it exists.
- **It is the merchant's.** A business that leaves the partner keeps its
  account, its employees' work and its history. A business that already
  uses Nessie links the account it has.

## New rows

```
EmbedPartner
  id, organizationId (the partner's own organisation, unique)
  key                 short stable handle, used in keys and event names
  status              onboarding | active | suspended | ended
  liveEnabledAt       null until the go-live checklist is complete; test is
                      always available, and keys and tenants carry the
                      environment they belong to
  allowedOrigins[]    exact origins the Bridge may run on
  brand               accent colour, launcher logo attachment id

EmbedPartnerKey
  id, partnerId, kind (secret | publishable), environment
  hash (SHA-256), prefix shown in lists, lastUsedAt, revokedAt

EmbedTenant
  id, partnerId, environment
  externalRef         the partner's own id for the merchant — opaque
  status              declared | linked | suspended | unlinked
  organizationId, teamId      set when linked
  declaredOwnerDigest a keyed digest of the owner's email the partner
                      declared; cleared at link; never the address
  policy              the partner's per-merchant layer (offers-and-hiring.md)
  linkedByUserId, linkedAt
  @@unique([partnerId, environment, externalRef])
  @@unique([partnerId, environment, organizationId])
```

`externalRef` is a new kind of datum for Nessie: another company's handle for
a tenant. Nessie never interprets it. An organisation may be linked to more
than one partner — a business can use two products that both embed Nessie —
so the organisation is unique per partner, not globally.

## Linking

Linking answers one question: *which Nessie account is the partner's
merchant m_10422?* Getting it wrong sends one business's credential and
events to another, so the rule is D4: it takes the merchant's owner asking
from inside their own Nessie session, and the partner agreeing that the id
is theirs. There are two ways to agree.

**Declared in advance — the implementation path.** As part of onboarding a
merchant, the partner declares it: `PUT /api/partner/v1/merchants/{ref}`
with the business's name and its owner's email, from its backend or by
import in the Console. Nessie keeps a keyed digest of that email and nothing
else. When someone opens the sidebar on a page that names `m_10422` and
signs in to Nessie with a mailbox UOA verified, and the digest matches, the
sidebar offers the link. Matching on email is sound here for the reason it
would not be for a vouched identity: UOA proved the person controls that
mailbox, and the partner said that mailbox owns that merchant.

**Confirmed live.** With no declaration, the owner presses Link in the
sidebar; the Bridge hands the page a one-time link id; the partner's page
passes it to the partner's backend, which knows who is signed in to *its*
product on that page, and the backend confirms it against the merchant's id
with its secret key. The link id is not a credential — it names a pending
request and nothing can be done with it but confirm or let it lapse.

Either way the owner then sees one screen, in the frame:

```
┌─ sidebar ────────────────────────────────────┐
│ Link Okafor's Kitchen                        │
│                                              │
│ <partner> says you run this business:        │
│   Okafor's Kitchen  ·  m_10422               │
│                                              │
│ Link it to   ◉ Okafor's Kitchen (your        │
│                account)                      │
│              ○ A new Nessie account          │
│                                              │
│ <partner> will be able to                    │
│   offer you employees to hire                │
│   send its events and this business's        │
│   connection details to the ones you hire    │
│ <partner> will not be able to                │
│   read your conversations or documents       │
│   hire, approve or pay for you               │
│                                              │
│            [ Not now ]   [ Link ]            │
└──────────────────────────────────────────────┘
```

Choosing a new account runs the existing owner flow — an organisation
created in UOA with this person as owner, then materialised locally — and
nothing else. Linking an account the person already has requires them to be
its owner or an admin, by UOA's answer.

Unlinking is the owner's, from the sidebar or the full product, or a
partner admin's, from the Console; it is never an API call. It pauses that
partner's hires with the reason `partner_unlinked` and removes the
merchant's connection instance and credential. It deletes nothing of the
merchant's.

## Which account the sidebar opens

The page names the merchant: `Nessie.init({ merchant: 'm_10422' })`. That is
a hint, not a claim — a page can name any id it likes. The frame resolves it
to the linked organisation and opens it only if the signed-in person is a
member of that organisation. A person who is not sees who to ask. A page
naming somebody else's merchant gets a person who is not a member of it, and
nothing.

For a person who belongs to several linked accounts — an owner of three
shops — the page's hint picks the one in front of them, and opening another
is a team switch like any other: the switch is the authorization.

## Signing in inside the frame

The sidebar frame is a Nessie client on Nessie's origin. The first time a
member opens it in a browser it says who it is, why it is asking, and
offers UOA's sign-in.

- **The sign-in is UOA's, in a top-level window.** The frame opens UOA's
  existing PKCE flow in a pop-up, so the person sees UOA's address and not a
  form inside somebody else's page, and the result returns to the frame.
- **The session stays for that browser on that site.** A frame on another
  company's site is a third-party context: its cookies are partitioned to
  that site, or blocked. Nessie keeps one refresh family per sign-in in a
  cookie slot (`api/src/lib/refresh-cookie.ts`); the embed surface needs a
  slot that is partitioned to the embedding site. That is one change in the
  one helper, and it means a member signs in once per browser per partner
  product — not once per visit.
- **The session is an `embedded` session.** The same access JWT and
  `AuthSession` row as any session, with `surface: "embedded"`, the bound
  embedding origin, and the route allowlist below. Revocation by session, by
  the user's `tokenVersion` and by UOA's epoch works unchanged.
- **Service access is confirmed as at any sign-in**, through UOA's existing
  seam, because this is a person using Nessie directly.

A person who has never used Nessie creates their account in the same
pop-up; that is the "account as part of the implementation deal" from the
member's side, and it is UOA's existing sign-up.

**Where the session is accepted.** Only on an explicit allowlist in
`api/src/lib/global-auth-hook.ts`, the mechanism that confines a `nag1_`
credential to `/mcp` and answers `AGENT_CREDENTIAL_OUT_OF_SCOPE` elsewhere:

- `/api/embed/v1/*` — linking, listings, hires, consent, the bridge channel,
  the sidebar's own reads;
- the conversation routes the sidebar needs and no others: a thread's
  messages and stream, the user event stream, uploads and attachments, an
  agent card's respond route, an approval's resolve route, starting a
  conversation with a hired agent;
- creating an organisation, inviting a colleague, and switching team — the
  existing routes, for the link screen and the Team tab;
- connecting an app an offer lists as optional;
- the billing reads and hosted actions UOA authorises for that person.

Every other route answers `EMBEDDED_SESSION_OUT_OF_SCOPE`. The frame is
Nessie's own code and the session never leaves it, so the allowlist is
defence in depth, not the boundary: a session living in a frame on another
company's site should be able to do what the sidebar does and no more.
Inside the allowlist each route applies its ordinary access predicate as
that user in that team.

## Roles and colleagues

Nothing is mapped. A member's role in their organisation is whatever UOA
says — by default owner, admin or member — and Nessie treats owner and admin
alike (`docs/standards/organization-administration.md`).

| Role | In the sidebar |
|---|---|
| Owner or admin | Link, hire, pause, end, approve; invite colleagues; billing where UOA says so |
| Member | Talk to hired agents, hand over files, answer confirmations addressed to them |

An owner invites colleagues from the sidebar's Team tab by email, through
UOA's existing invitation, relayed as that owner. The partner plays no part:
who works at a business is the business's to say.

## The partner's own calls

A partner's backend holds a secret key and calls `/api/partner/v1`. It acts
as the partner: it can declare merchants, confirm a link, read the state of
its merchants' hires, post events and tasks, and provision a merchant's
credential for the partner's own system. It reaches `EmbedTenant`,
`EmbedHire` and their health.

It reaches nothing inside a merchant's team. There is no route by which a
partner reads a conversation, a document or a ticket, sends a message as a
person, hires, approves or pays — and with no vouching there is no way to
build one by accident ([partner-api.md](partner-api.md)).

## Unattended work

A routine or a partner event starts a run with nobody present. The rule is
D9: it acts as the member who consented to the hire.

- At consent, the hire captures that member's launch origin — subject,
  organisation, team, epoch — exactly as a schedule captures its creator's
  (`packages/team-admin/src/trigger-launch-origin.ts`).
- Every routine the hire creates carries that origin. Its runs have a
  `user_id`, so Ledger attribution completes and disclosure has a person to
  reason about.
- When the origin stops being valid — the member left the organisation,
  their epoch moved, their role dropped below what the hire needs — the
  trigger goes to `needs_reauthorization`, the hire to "needs attention",
  and one alert goes to the merchant's owners. Any owner or admin
  re-authorises by confirming the hire; the new origin is theirs.
- "Identity is attribution, not a renewable financial authorization"
  (`docs/plans/2026-10-04-token-billing-correctness.md`). Long unattended
  work depends on the job-scoped renewal capability that plan already asks
  UOA for; until it exists, an unattended run is bounded as every schedule
  is today.

*Rejected:* the `clients.reply` shape, "as the agent, and never as a person".
It is right for a stranger's inbound message. A hire is not a stranger's
message: someone inside the merchant asked for this work to be done and
agreed to pay for it.

## What the partner's staff can see

Partner staff are members of the partner's organisation only. The Console's
Merchants pages read `EmbedTenant` and `EmbedHire` and their health —
declared or linked, which listings are hired, state, last activity time, the
reason a hire needs attention. They never show a message, a document, a task
title or a file name from inside a merchant's team, because those rows
belong to another organisation and the partner holds no membership there.

Support that needs to look inside is a merchant's decision: a time-boxed,
audited grant an owner gives. It is not in the first phases and is listed as
an open question in [delivery.md](delivery.md).

## A whole account

A merchant's account is an ordinary Nessie organisation (D22). The system
agents are bootstrapped as for anyone; the member can open
`app.nessie.works` and find the same employees, conversations and documents;
an approver who cannot see a conversation gets the card in their Personal
Assistant conversation as the approval rules already provide. The sidebar
shows the hired employees and nothing else of the account, and offers "Open
in Nessie" for the rest.

Hired agents are marked as such (`Agent.embedHireId`) and are managed by
their hire; everything else in the account is the merchant's to use as any
customer would.

## Considered and set aside: the partner vouching for people

The first draft had no sign-in: the partner's backend signed a short
assertion naming a person, UOA created a credential-less user for it, and
Nessie minted a session. It is recorded here because it will be proposed
again — it is the lower-friction design — and because the reasons it fails
are in the code.

- **UOA's brief forbids the user.** "Email is the canonical user
  identifier"; "Only provider-verified emails accepted". Every UOA user is
  born from a verified mailbox or a social login, and token exchange cannot
  introduce a person.
- **The team model forbids the membership write.** A membership relayed
  "with only a domain-hash bearer… would replace UOA's live authorization
  with a local membership decision"; of the one relay that exists, "backend
  mode is not an option" (`docs/standards/team-model.md`).
- **Nessie's own user path would have been a takeover.** `User.email` is
  required and unique, and `resolvePrincipalUser`
  (`api/src/services/team-principal.ts`) adopts a pre-subject row by email
  on a subject miss. An email a partner merely asserted would have claimed
  that row.
- **The session had to pass through the partner's page**, where any script
  could take one, or ask the partner's backend for its own.
- **The partner's backend could act as anyone.** Holding the keys that
  vouch, it could read, send and hire as any member of any of its merchants
  with nobody present.

If a partner's scale ever makes one sign-in per browser too much, the way
back is through UOA — a real federation contract, with the partner as an
identity provider UOA trusts — and not through Nessie.

## Standing rules, checked

| Rule | How this chapter keeps it |
|---|---|
| UOA is the sole identity store; no local accounts or profile copies | Members are ordinary UOA users; the declared owner's email is kept only as a keyed digest until the link, then cleared |
| UOA owns invitations | Colleagues are invited through UOA's invitation, relayed as the owner; a declaration is a match target, not an invitation — nothing is sent on it |
| One UOA organisation is one `Organization`; no flattening, no second hierarchy | A merchant is its own organisation; `EmbedTenant` is a link that gives the partner nothing inside it |
| Local rows are born only from a team UOA has proven | Accounts are created and materialised by the existing owner flow |
| Teams are wholly independent; no second enforcement layer | The link names one team; the allowlist narrows routes and adds no data rule |
| A credential is never an identity | The partner's key identifies the partner; people sign in |
| No membership write on a domain bearer alone | The partner writes no membership at all |
| Matching by email alone is the takeover vector | The only email match is a UOA-verified mailbox against the partner's declaration, and it grants an offer to link, not an account |
| The worker receives a serialized context, not a session token | Embedded runs are enqueued with the same `AuthorizedActionContext` |
| Billing authority comes from UOA, never from a local role | Unchanged |
