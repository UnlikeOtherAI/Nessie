# Businesses and CRM fields in Clients

## Outcome

Clients gains a Businesses menu category with a searchable, paged directory,
creation and editable business details. Contacts and Businesses share one
CRM record editor and one custom-field administration surface. Each team
continues to select either HubSpot or DeepCRM as its sole CRM authority.
Nessie stores no customer profile, business profile, field definitions or
field values. Internal UOA users remain handlers and audit actors.

## Home and doorways

- Businesses owns `/comms/businesses`; its menu row sits below Contacts.
- A business opens `/comms/businesses/:provider/:teamId/:recordId`.
- A contact's linked CRM record and standalone CRM person detail expose the
  same field editor. Existing contact grouping, merge and conversation views
  remain responsible for channel identities and handling.
- Both directories offer Fields. The schema screen has an explicit team
  selection and uses `/comms/fields/:kind`; record details also link there.
- Business creation and editing reuse the same schema-driven form that edits
  a contact CRM record. Field administration reuses one form for both kinds.

## Provider boundary

Extract the existing HubSpot request and DeepCRM human-call boundaries into
cohesive transport modules before reuse. Add a provider-neutral CRM record
service for live schema, list/search/pagination, read, create, patch, custom
field creation, label/description/options editing and archive. DeepCRM uses
its MCP schema and record tools, HubSpot its public object/properties APIs.
Contacts use the team's configured DeepCRM person object; Businesses use
DeepCRM company or HubSpot companies without changing the contact mapping.
HubSpot contacts and companies are distinct object types even when ids match.

Schema-derived controls cover text, number, boolean, date/time, email, phone,
URL/domain and choices, including multiple values. Unknown/derived/provider
managed fields remain visibly read-only, with their data preserved; never
present an arbitrary JSON editor or silently drop unsupported values. Schema
metadata owns options, requiredness and editability. Patch only changed
editable fields and reject unknown, archived, redacted and read-only keys.
DeepCRM updates carry expected_version. HubSpot has no equivalent atomic
version guard; do not claim one. Provider errors use structured localized
copy. Preserve CRM policy refusals and approval requirements. Any DeepCRM
input_required response must remain unexecuted until its real human approval
protocol is completed; do not assert a successful schema mutation on a
challenge or synthesize permission.

Custom field keys and types are immutable after creation. Administrators can
change the display label, description and choices, and archive a custom field
with explicit confirmation. System and mapped identity attributes cannot be
archived. All definition writes require the existing live canConfigure CRM
rule, and provider permissions still apply. Sensitive/hidden fields never
leak via schema or values; permission changes and failures do not substitute
a stale record. No app-local custom field store or HubSpot-to-DeepCRM copy.

## API and authorization

Use a feature-owned shared zod contract for kinds, schemas, typed field
values and record details. Add thin routes over injected CRM services. Reuse
listVisibleCustomerAuthorities and live team access. Lists span all entitled
teams until explicitly filtered; continuation requires an explicit team.
Every detail/write checks the local team, selected provider and object kind.
Mutations require a human actor and the existing CSRF/origin gate. Definition
writes additionally use the same UOA-aware canConfigure rule as CRM settings.
Pass the actual reader's UOA delegation to DeepCRM and the selected team's
dedicated encrypted portal token to HubSpot. Browser caches and keys include
kind, provider, team, record and identity, and never paint another scope's
placeholder data. Invalidate the linked-contact/lifecycle reads after edits.
Audit schema and record writes with scope, actor, operation and record/field
keys only; never field values or raw upstream errors.

## Verification and delivery

- Provider contract tests cover contacts and companies, schema types,
  custom definition writes, clear-vs-unchanged values, option preservation,
  hidden/read-only refusal, typed-id separation and DeepCRM concurrency.
- PostgreSQL-backed route tests cover entitled scopes, foreign team/provider
  and record-kind refusal, member-vs-admin schema edits and mutation gates.
- Headless Playwright uses the real router/components with provider HTTP
  fixtures to walk Businesses, create/edit values and custom fields for
  both kinds/providers, CRM failures, selection/Back and phone layouts.
  Inspect screenshots and check page errors.
- Update the customer facade and contact surfaces documentation; retain
  exact verification limits. Run package tests through Turbo with an isolated
  DATABASE_URL; run focused lint/typecheck and relevant existing Clients evals.
- Push all commits, open one PR only after the full brief and local UI flows
  pass, merge once required checks are green, then clean up this run's worktrees.
