# Organisation administration

Organisation **owners and admins have identical Nessie product permissions**.
Every management page, read, action, assistant tool and operational alert uses
this rule. Admins do not need to become owners to manage saved keys or any
other organisation capability.

## Authority and reachability

`isAdminRole` and `isAdminActor` in `@nessie/schemas` define the role pair.
API management routes use `requireOrgAdmin`, after authentication resolves the
live membership. Assistant tools resolve the acting person's current membership
and use `requireOrganizationAdminMember`; an enqueue-time role grants nothing.
The UI uses `useIsOrganizationAdmin` for controls and query admission, and
`OrganizationAdminGate` for shared refusals. Navigation and scope doorways use
the same entitlement, independent of the active team.

The home for shared saved keys is **Admin → Keys** (`/admin/keys`). Every team
has a doorway in **Overrides → Available keys**, selecting
`/admin/keys?scope=team:<id>`. Both roles can create, rotate, revoke, lock and
delegate shared keys. Personal keys remain in **Personal → Saved keys**.

The same parity covers model catalogues and pricing, usage and budgets, audit,
access rules, apps and connectors, execution environments, automations,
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
- Unbound local roster management admits owners and admins, including changing
  another member's role. Existing self-role-change refusal and the transactionally
  locked **last active owner** safeguard remain intact. Admins have the same
  management power, while the installation still needs a real owner.
- Platform super-admin is a separate user flag. Organisation management does not
  grant platform announcements, health or push credentials.

`isOwnerActor`/`isOwnerRole` describe actual owner identity for an external
contract or continuity rule; they must not gate a Nessie product capability.
The word owner on a personal resource or channel is its own ownership concept,
not an alternative organisation permission system.

## Verification

Role-matrix regressions exercise API management, shared keys, assistant tools,
policy allow/deny/approval and operational visibility. The headless
`test:e2e:organization-admin` evaluation compares owner/admin navigation and
walks the real team and organisation Keys surfaces at desktop and phone widths. A
member remains refused and the team selection never grants another tenant.
