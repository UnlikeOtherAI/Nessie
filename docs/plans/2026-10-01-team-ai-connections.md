# Personal AI connections assigned to shared agents

## Brief

Keep AI connections personal. A person may assign their own connection to a shared
agent they can reach, without owning that agent. The grant permits that named
agent to use the connection; other people cannot select it for a different agent,
read its credentials, or manage the connection. Teammates may invoke the explicitly
assigned shared agent. Add AI-only Connected accounts to Admin → Teams → a named
team. Configure `kimi-for-coding` for eligible FullSend and UnlikeOtherAI agents
and rerun the natural-language to-do tests. No system prompt changes.

This supersedes the earlier team-owned-account proposal. Do not add team-owned or
organisation-owned AI credentials, automatically share personal plans, change
agent ownership, or store duplicate UOA identities.

## Design

Keep the existing personal model-subscription store, vault, provider adapters,
refresh coordinator, catalogue, billing attribution and owner-only connection
management. Introduce an explicit account-owner authorization for one agent and
model. Validate live ownership of the connection and access to the named agent at
assignment. A grant does not change the agent's tools, instructions or data access.

An ordinary shared agent has one selected funding connection/model. Its supplier
can assign and revoke their own connection, even when another person or the team
owns the agent. Other members may invoke that agent through its existing channel
permissions, but cannot read or repurpose its funding connection. A deliberate
replacement must validate the new supplier's own account and the current agent
selection under a lock. Any person entitled to reach the shared agent may replace
its selection using their own connection; only the current supplier can revoke
that grant without a replacement. This explicit user rule supersedes the
reviewer suggestion to restrict replacement to agent owners or administrators; never clone or transfer a personal connection with an
agent. Preserve existing owner-selected assignments during migration.

For immutable built-in agents, the personal assignment is per requesting person
and built-in agent. It applies to that person's private home conversation; it
must never change another person's assistant or designers. Keep the shared global
agent row immutable and source/tool/privacy gates unchanged. Shared-room funding
must have its own explicitly designated grant; do not infer another person's
purse from a private-home assignment.

At admission and inference dispatch, validate the exact agent grant, account
owner's live authority, subscription status and credential epoch. Pin the actual
account/model and grant revision on the run, including continuation lineage.
Revocation or relinking fails closed; there is no silent fallback to Ledger or to
another supplier. Billing remains personal-subscription attribution to the
connection owner, independently of the agent's owner or the message author.

The team page shows AI model assignments for reachable agents in the named team,
and the viewer's own AI connections as choices. A colleague sees the agent's
model/assignment state, never another person's account label, private catalogue,
credential, or connection-management controls. Reuse the existing account list,
account detail, linking dialogs and agent-access components. Built-in assignments
on this page are the viewer's own private-home selections. Other account kinds and
local-model setup are absent from the new page. Back/navigation use the existing
framework and all new copy is translated in all seven locales.

For a personal connection selected on a shared agent, the model dropdown shows
the model, team name and connection owner's name: for example,
`kimi-for-coding — FullSend (Ondrej Rafaj)`. The name in parentheses identifies
the connection supplier, not the agent owner or the person viewing the dropdown.
Resolve both human and team display names through the existing UOA-backed
directory; do not persist profile fields on the grant or subscription. Apply the
same label to the selected value and its dropdown row. This attribution does not
offer another person's account catalogue as choices: an existing assignment is
visible only for the agent it funds. Private account labels and credentials stay
owner-only.

## Verification

Test owner-only credential/connection management, assigning one's own account to
another owner's or team-owned shared agent, cross-tenant refusal, no assignment
to another person's private agent, live membership and grant revocation, global
private-home requester isolation, non-owner inability to repurpose a grant,
concurrent supplier replacement, cloning/ownership transfer, grant/model/epoch
pins across continuations, personal billing attribution and unchanged data/tool
access. Verify that dropdown rows and selected values identify the connection
supplier beside the correct team, including when the viewer or agent owner is a
different person, without exposing other account choices. Verify the real team
UI headlessly at desktop and phone sizes. Run the
relevant migrated database suites through Turbo, lint/translations/types/build,
full required CI, green PR merge and exact deployed production verification.

Then configure the requested agents through the product and rerun natural prompts
for five steps, later additions, separate workstreams, reusable routines and
implicit existing-template reuse. Verify actual model/provider and durable writes.

## Concrete storage and review resolution

`model_subscription_agent_grants` is the explicit consent record. Its composite
subscription foreign key includes tenant and supplier. The unique key is
`(organization_id, agent_id, scope_user_id)`; an empty scope means the ordinary
shared agent, while a user reference means only that person's private built-in
home. A UUID version fences replacements, revocations and continuations. The
ordinary Agent pointer is a projection of its grant, not transferable authority.
Creation and explicit model edits maintain both atomically; clones strip both.

Kimix reviewed the plan and identified the missing concrete grant schema,
foreign-funded edit retention, clone isolation and private-global recipient key.
All four are included. Its proposal to restrict supplier replacement to agent
owners/admins was superseded by the user's explicit instruction that any person
with agent access may replace the selection. Supplier-only account management
and grant revocation remain enforced. No system prompt edits are included.

## UI correction

The user rejected the separate per-agent assignment interface. Model assignment
is now only an option in the existing agent Settings model dropdown and Save
flow. Own subscriptions lead under a separate heading; a foreign current
assignment is greyed out and cannot be selected. The team accounts page keeps
AI accounts only, with no agent list or assignment dialogs. Runtime/privacy
grants and clone restrictions remain unchanged.
