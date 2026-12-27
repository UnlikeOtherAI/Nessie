# Organisation administration

Organisation **owners and admins have identical Nessie management permissions**.
Only an owner can hand over ownership; every owner is protected from ordinary
removal, deactivation and role changes.
Every management page, read, action, assistant tool and operational alert uses
this rule. Admins do not need to become owners to manage saved keys or any
other organisation capability.

## Authority and reachability

`isAdminRole` and `isAdminActor` in `@nessie/schemas` define the role pair.
API management routes use `requireOrgAdmin`, after authentication resolves the
live membership. In UOA-bound tenants this is the exact original subject,
organisation, selected team and custody reference admitted by the application-owned
human-authority factory. Writes and upgrades are admitted freshly; a GET/HEAD may
use the factory's decision until UOA's `recheck_by`, at most thirty minutes
([session assurance](uoa-session-assurance.md#http-request-admission)), so a demoted
admin can keep reading admin pages until UOA's change signal reaches Nessie
(at most thirty minutes without one) but cannot change anything. The
observed role is attached to its private receipt, and a fresh admission replaces the
held decision, so queued-source caching cannot retain an old role after a write
observes demotion. Local membership copies grant nothing. Current canonical
roles also reach Me, so stale signed role claims cannot retain UI permissions.
Organisation-only recovery routes receive no selected-team carrier or reusable
content read scope. Assured service-access confirmation binds custody to the
registered `UOA_DOMAIN`; the separately configured API actor issuer is not that
client domain. Missing client scope fails unavailable before sending a billing
assertion. Assistant tools resolve the acting person's current membership
and use `requireOrganizationAdminMember`; an enqueue-time role grants nothing.
The UI uses `useIsOrganizationAdmin` for controls and query admission, and
`OrganizationAdminGate` for shared refusals. Navigation and a team page's
doorways use the same entitlement.

The home for shared saved keys is **Security → Access keys**
(`/admin/security?tab=keys`; `/admin/keys` redirects), the one list of every
key that reaches the viewer; the working team's page has a doorway in
**Overrides → Available keys**. Both roles can create, rotate, revoke, lock
and delegate shared keys, choosing in the form whether a new key is the
team's or the whole organisation's. A person's own keys are in the same list:
the account menu → **Your settings** → **Security** → **Access keys**
(`/settings/security?tab=keys`; `/settings/keys` and `/admin/personal/keys`
redirect there).

The same parity covers model catalogues, usage and budgets, audit,
apps and connectors, execution environments, automations,
workflows, protected agent grants, to-dos, ownership changes for shared agents,
and local people/team management. Operational notifications reach both roles
and revalidate their current standing before displaying a doorway.

Existing policy bindings for `owner` and `admin` match both management roles.
This applies to **allow, deny and approval conditions equally**, in the one
policy evaluator used by API and worker. A persisted owner binding therefore
cannot accidentally hide a capability from admins, or exempt them from a deny.
User-specific and other role bindings retain their exact meaning.

## Role identity and boundaries

Permission parity does not rewrite memberships, session roles, audit attribution
or displayed role names. The following boundaries apply equally to both roles:

- Another person's private agents, conversations, personal keys, accounts and
  computer sessions keep their existing ownership and explicit-grant rules.
- Tenant checks, membership freshness, channel participation, source disclosure,
  user-pinned approvals and system-managed resource immutability still apply.
- UOA remains the authority for bound organisation and team membership. Nessie
  does not add a local mutation path; upstream capabilities, ownership handover
  and external services' explicit owner approval requirements remain upstream.
- Admin → Security → Single sign-on reads live UOA state for both owners and
  admins. Its management doorway uses UOA's separate `canManage` capability;
  only the canonical upstream owner currently manages connections. It does
  not grant platform administration or add a Nessie billing gate. See
  [the owning surface and verification](../testing/enterprise-sso-ui.md).
- Unbound local roster management admits owners and admins, including changing
  another non-owner member's role. No ordinary Add member or Role action can assign
  Owner, and every Owner is protected even when another Owner exists. Self-role
  changes remain refused. Owner handover lives in **Admin → People → another
  active member → Hand over ownership** and commits recipient Owner/outgoing
  Admin together, with fresh actor and target checks under ordered row locks.
  Existing local owners can hand over their own role; other owners remain protected.
- Platform super-admin is a separate user flag. Organisation management does not
  grant platform administration. Admin → Super users and every page it owns
  require the live app-wide super-user flag, including direct URLs. Policy
  management and admin session-debug issuance recheck that flag on the server.
  Danger stays in Advanced as a separate tab; team archive retains its existing
  live UOA organisation owner/admin authority for archiving. Selected-team admins
  can see the tab, but UOA does not permit them to archive a team. A global
  super-user flag alone does not grant archive access.
- Super users › Safeguarding needs a second platform flag,
  `User.safeguardingReviewer`, beside `superAdmin`, checked by the server on
  every route; a super user without it, an organisation owner and a team admin
  are refused alike, and no reviewer opens a case of an organisation they
  belong to ([safeguarding review](safeguarding-review.md#the-reviewers-page)).

`isOwnerActor`/`isOwnerRole` describe actual owner identity for an external
contract, continuity rule, or the ownership handover action. Every other Nessie
management capability uses the Owner/Admin pair.
The word owner on a personal resource or channel is its own ownership concept,
not an alternative organisation permission system.

## Verification

Role-matrix regressions exercise API management, shared keys, assistant tools,
policy allow/deny/approval and operational visibility. The headless
`test:e2e:organization-admin` evaluation compares owner/admin navigation and
walks the real team and organisation Keys surfaces at desktop and phone widths. A
member remains refused and the team selection never grants another tenant. The
same evaluation checks protected owner rows, non-owner role options and the
owner-only handover confirmation at both widths. Real database regressions
exercise stale actors, multiple owners and concurrent handover/deactivation.
