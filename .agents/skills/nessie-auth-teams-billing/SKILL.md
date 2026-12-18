---
name: nessie-auth-teams-billing
description: >-
  Nessie UOA identity and 1:1 org/team model, team data boundary, tenant
  hostnames (<team>.<org>.<base>), multiple signed-in accounts, automatic
  domain team access, organisation administration, scoped settings cascade,
  UOA customer billing & payment admission, central browser billing, accounts
  list/grants, and project/team archives. Use before changing auth, tenancy,
  roles, billing, settings, or host routing.
---

# Nessie Auth, Tenancy, Administration & Billing

## UOA 1:1 organisation/team model & team data boundary

- **UOA owns the org structure and people:** One UOA organisation = one Nessie `Organization` (unique `Organization.externalOrgId`); one UOA team = one Nessie team inside it; a project is Nessie's own inside a team. Never flatten UOA organisations or keep duplicate server-side identity/org copies (non-authoritative client `localStorage` snapshots are allowed). Read [team model](../../../docs/standards/team-model.md) (note the standing `Team.projectId` gap) and [docs/brief.md](../../../docs/brief.md) → "Current SSO identity invariant".
- **Teams are wholly independent:** The organisation shares only people, its owner/admin, and settings. No project, channel, conversation, agent, document, ticket, connection, or search result crosses teams — even for an org owner/admin ("public" = public within the team; UOA-owned org billing is the sole financial exception). Check selected team first in existing access predicates — never add a second enforcement layer (no RLS/DB roles/signed scopes) or snapshot resolvable data. Read [the team is the data boundary](../../../docs/standards/team-model.md#the-team-is-the-data-boundary).
- **Project guests:** someone invited to chosen projects is an ordinary member with fewer sections, and every read narrows itself to their projects through the `viewer` argument of `packages/db/src/team-scope.ts`. Never add guest-only permissions or stop an agent from answering them. Read [project guests](../../../docs/standards/project-guests.md).
- **Enterprise SSO assurance:** Original-proof admission, revocation consumer readiness, and machine command follow [UOA session assurance](../../../docs/standards/uoa-session-assurance.md).

## Tenant hostnames, multi-account & domain membership

- **Tenant hostnames (`<team>.<org>.<base domain>`):** Nessie stores neither slug; flat `<team>.<base>` is forbidden. Hostname resolution grants nothing (team switch authorizes); match by label comparison, never suffix test (prevents `evil-nessie.works`). Tenant hostname applies tenant brand/palette (waits stay [neutral](../../../docs/standards/team-hosts.md#one-waiting-surface)). Org root opens a single-team user's team (counted from their own directory) or the team directory otherwise. On-demand TLS is gated by `/api/hosts/tls-check` verifying the **team**; `api`, `app`, and `www` require `tls force_automate` + own policy alongside `*.nessie.works`. Read [team hosts](../../../docs/standards/team-hosts.md).
- **Multiple signed-in accounts:** Each sign-in uses its own refresh cookie slot (`nessie_refresh_<slot>`), named per request by `x-nessie-account-slot` via `api/src/lib/refresh-cookie.ts`; logout never clears original `nessie_refresh`; account switch queues through the single session coordinator; adding an account passes `prompt=select_account`. Read [multiple accounts](../../../docs/deployment-modes-and-auth-spec/multiple-accounts.md).
- **Automatic team access by verified email domain:** Nessie holds policy; UOA authorizes every grant via `addTeamMember` with fresh org-scoped subject assertion for the authorizing admin (never backend mode, local writes, role arguments, or removals). Read [domain membership](../../../docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md).

## Organisation administration, settings & archives

- **Org owners & admins:** Identical product management permissions; real ownership, personal privacy, UOA authority, last-owner continuity, and platform super-admin stay distinct. Read [organisation administration](../../../docs/standards/organization-administration.md); app-wide access checks follow [Super users verification](../../../docs/testing/admin-homes-navigation.md); Super users › Safeguarding also requires the safeguarding-reviewer flag ([reviewers page](../../../docs/standards/safeguarding-review.md#the-reviewers-page)).
- **Scoped settings:** Single `ScopedSetting` organisation → team → person cascade, with value-free locks and visible lock ownership; read [scoped settings](../../../docs/standards/scoped-settings.md).
- **Accounts:** `GET /api/accounts` projects login stores into one row/status mapper; single grant write fans out through each table's writer/guard (never writing a mailbox's second decision); Check access composes runtime evaluators. Read [accounts](../../../docs/standards/accounts.md).
- **Archives:** Project archive permissions & retained datasets follow [project archives](../../../docs/testing/project-archives.md); shared UOA team archive, held deletion, billing, and signed-out recovery follow [team archives](../../../docs/testing/team-archives.md).

## Customer billing & payment admission (UOA-owned)

- **Billing stays in UOA:** Tariffs, statements, credits, top-ups, subscriptions, and Stripe lifecycle are authoritative in UOA; Nessie renders UOA display models and stores no commercial state. Read [customer billing](../../../docs/standards/customer-billing.md).
- **Paid work requires funding first:** Regular paid plan is default; free seats/usage need separate explicit UOA assignments; platform-funded consumables have no credit grace and reserve funded coverage before dispatch. Invitations collect before activation; adding a person during free trial (1 week default, UOA-configured) requires payment for all seats.
- **Billing recovery UI:** Never opens a dialog — one reminder below screen bar while access continues, one page linking to billing once held, generic employee notices, actionable authorized-admin notices. Failed access checks pause nothing (only UOA's answer holds access; paid consumables stop immediately when credits run out); keep existing renewal grace rules. See [payment admission](../../../docs/standards/payment-admission.md) and [manual checks](../../../docs/testing/paid-operation-manual.md).
- **Central browser billing:** Shared browser setup & funding follow [central browser billing](../../../docs/standards/central-browser-billing.md) and its [focused gate](../../../docs/testing/focused-gates/central-browser-billing.md).
