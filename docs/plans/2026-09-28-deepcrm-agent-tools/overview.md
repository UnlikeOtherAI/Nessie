# DeepCRM tools for Nessie agents

Status: design, 2026-09-28. This plan is the contract the implementation waves
build to. It supersedes the agent half of
[2026-08-24-deepcrm-integration.md](../2026-08-24-deepcrm-integration.md)
("Team enablement", "Tool exposure and grants", "MRTR approvals", "Prompts");
that file's "Product row and catalog" and "Call authentication and identity"
sections remain true and are restated here where the code has moved on. The
human path it describes — Clients' customer screens calling DeepCRM as the
reader — shipped in #959 and is untouched.

## Table of contents

| File | Concern |
|---|---|
| [tool-sync.md](tool-sync.md) | The tool set is DeepCRM's `tools/list`, projected — the descriptor shape, groups and access classes carried on the wire, when Nessie re-reads, what an agent sees while it changes |
| [grants-and-picker.md](grants-and-picker.md) | Per-tool and per-group grants: storage, routes, the `ToolPicker` section to the row, doorways, the Designer's verbs |
| [identity-and-forwarding.md](identity-and-forwarding.md) | Who each call acts for, the one identity module, the worker's forwarding dispatch, what the model sees, resources and prompts, disclosure |
| [approvals.md](approvals.md) | DeepCRM's `input_required` answers as Nessie approval cards, and the continuation re-issued as the person who decided |
| [team-enablement.md](team-enablement.md) | One team switch — the Clients CRM choice — the sync identity, health, the app page |
| [deepcrm-changes.md](deepcrm-changes.md) | The DeepCRM-side wave: the policy evaluator, seeds and migration, tool `_meta`, approval role satisfaction |
| [waves-and-verification.md](waves-and-verification.md) | Waves with exclusive file lists, every verification case, standards updates, open questions |

## What Ondrej asked for

> Make the agents use DeepCRM. We need to be able to use anything inside of it.
> It needs to be a set of tools we can allow access to — either individually to
> each tool or to a group, from a UX perspective, because they are all
> individual tools. Hopefully it's going to be just a forwarder onto DeepCRM
> itself, with the identity handled, so we keep the original DeepCRM tools in
> sync going forward.

Six requirements, each owned by one chapter: full coverage with no hand-copies
(tool-sync), grantable one by one and as groups (grants-and-picker), sensible
defaults that cannot drift (tool-sync → "Access classes"), forwarding with
DeepCRM's approval round trip (identity-and-forwarding, approvals), who the call
acts for (identity-and-forwarding), and which teams (team-enablement).

## The shape in one paragraph

A team that chooses DeepCRM as its CRM in Clients gets, in the same save, a
team-scoped tool-projecting `McpServerInstance` from the existing `deep-crm`
catalog entry, whose rows are DeepCRM's own `tools/list` — name, description,
input schema and two vendor `_meta` keys DeepCRM puts on every tool: its group
(the eight of `mcp-surface.md` §10) and its access class (`standard` on by
default, `explicit` off until an owner grants it). A worker sweep re-reads the
list every six hours as the person who set the team up, and an owner can
refresh it any time. Agents see the tools as `mcp_crm_<name>` through the
existing MCP toolset; every call is forwarded as that same tool with the
agent's arguments, signed as the one person the run acts for, with the agent's
run provenance, through the one DeepCRM caller in `@nessie/runtime`. DeepCRM
answers come back to the model as they are — except an `input_required` answer,
which becomes a Nessie approval card in the conversation, and whose
continuation is re-issued once, as the person who pressed Approve. Grants are
the ordinary per-row explicit-grant machinery, written per tool or per group
from the agent's Access tab, the DeepCRM app page and the Designer. DeepCRM
itself gains an app-level agent binding so that a Nessie agent may do exactly
what the person it acts for may do, no more, and Nessie's grant decides which
tools the agent holds at all.

## Decisions

Each decision names its reason and the alternative it rejects. The chapters
carry the shapes.

### D1. The tool set is DeepCRM's `tools/list`, projected — never a manifest list

The managed instance is projected with the generic `projectMcpToolDescriptors`
from a live probe, and the DeepCRM manifest declares no tools (`mcp.tools: []`,
`toolBundleRef: null`). Names, descriptions and schemas are DeepCRM's; a tool
DeepCRM adds, changes or retires reaches agents on the next sync with no Nessie
code change.

*Rejected:* the DeepWater pattern — a manifest pinned to a copied contract
JSON. It exists because Ledger's list is a product contract Nessie chose to
freeze; here the requirement is the opposite ("keep the original DeepCRM tools
in sync"), and a copied 75-tool JSON is the hand-copy the brief forbids.

### D2. Groups and access classes ride on the wire, in DeepCRM's `_meta`

Every DeepCRM tool carries `_meta["live.deepcrm/group"]` and
`_meta["live.deepcrm/access"]`, set at registration and asserted by DeepCRM's
own surface test. Nessie stores what the wire said and infers nothing from a
name prefix (`tool-categories.md`). A tool with no access class projects as
`explicit` — a tool DeepCRM did not classify waits for a grant — so a new tool
can never appear on by default by accident.

*Rejected:* a name-keyed list in Nessie (the drift failure the brief names) and
prefix inference (forbidden by the categories standard). *Rejected:* MCP's
standard `destructiveHint` alone — DeepCRM's explicit set includes non-
destructive structural tools (`crm_pipeline_define`), so the class is a product
judgement, not a hint.

### D3. Sync: at enable, on Refresh, every six hours, never per run

Enable and Refresh probe as the live person. The sweep signs as the **sync
identity** captured when the team was set up — the schedule precedent
(`captureScheduledLaunchOrigin`, `needs_reauthorization`, explicit repair), so
the list keeps moving without a person and stops loudly, never silently. The
sweep is cheap: DeepCRM's `tools/list` etag is its server build, so an
unchanged etag touches a timestamp and nothing else.

*Rejected:* re-reading per run (a network call before every run, for a list
that changes per deploy) and asking DeepCRM to serve `tools/list` without a
delegation (its auth model has no unauthenticated read, and R20 forbids
inferring a principal from a missing proof).

### D4. Grants are the existing per-row machinery; groups are a fan-out, not a key

Explicit tools are `requiresExplicitGrant` registry rows granted through
`setAgentToolPolicyForRegistryEntry` (policy key + fingerprinted `ToolGrant`),
standard tools are deny-mode rows switched by the ordinary `toolPolicy`. A
group switch writes every row of the group in one locked transaction through a
new batch route. No bundle marker, no group table.

*Rejected:* the DeepWater bundle marker (one atomic bundle, all-or-nothing) —
the request is per-tool granularity; a marker that says "this agent holds the
bundle" would lie the moment one tool is switched off.

### D5. A managed re-projection re-pins grants on a tool that kept its name and class

For a third-party server, a changed descriptor invalidates its grant
(fingerprint). DeepCRM is first-party and deploys often; an owner granted
"merge records" by name. Re-projection re-pins the fingerprint of every current
grant whose tool kept its name and access class, and audits what changed. A
tool that turns `standard → explicit` keeps no grant; a renamed tool is a new
tool.

*Rejected:* fail-closed on every description edit — 28 explicit tools × every
DeepCRM deploy would silently strip agents of tools owners granted. DeepWater's
in-place contract upgrade is the precedent for re-granting a managed product.

### D6. The person a call acts for is the person whose UOA identity the run carries

One predicate, `resolveDeepCrmPerson(actorContext)`: a user actor acting as
itself, or an agent actor with a captured launch origin (schedule, PA trigger,
task set, channel-policy work). A run with no such person — a ticket wake, a
document review, an event or webhook fire — has no DeepCRM tools at all, and
says why if asked. A Personal Assistant presence answering somebody who is not
its principal refuses (the identity carried is the poster's, the effective user
is the principal — DeepCRM must act for exactly one of them and Nessie holds
only one proof).

*Rejected:* a standing "act as" authorization for unattended runs (the
ticket-work machine-access shape). It is a real feature with its own consent
card; it is not needed for the asked-for outcome and is recorded as an open
question with the refusal as the default.

### D7. Every `input_required` answer is a Nessie approval card, answered by a person

DeepCRM's `confirm` elicitation is answered by the person the run acts for
(DeepCRM requires the same human); its `approval` elicitation by a team admin
or owner other than that person (DeepCRM requires a different human of that
role). Both become an `ApprovalRequest` with the new action
`deepcrm.tool.continue`, a card in the conversation, the run parked with its
checkpoint, and the continuation re-issued once, before any model turn, signed
as the person who pressed. The model never handles `requestState`.

*Rejected:* handing the elicitation to the model with a continuation tool — the
opaque AEAD blob would ride through model context, and a confirmation the model
answers itself is not a confirmation.

### D8. DeepCRM honours an app-level agent binding; Nessie is the one place grants are set

DeepCRM seeds `agent:nessie:*` allow rules on every team (new and existing) and
evaluates an agent against both its exact binding and the app wildcard, with
the same no-rule fallback a human gets. A Nessie agent may then do exactly what
the person it acts for may do; which tools it holds is Nessie's grant. Per-agent
DeepCRM bindings stay possible for a future policy-admin tool and always win.

*Rejected:* a per-call grant claim in `X-Nessie-Context` (policy in a token,
bypassing "policies are immutable post-seed") and per-agent bindings written
into DeepCRM (no tool writes policy rows; a second copy of Nessie's grant).

### D9. One team switch: the Clients CRM choice

Choosing DeepCRM as a team's CRM (`PUT /api/comms/crm-authorities/:teamId`) is
what turns agent access on; choosing HubSpot or clearing it turns it off. The
`deep-crm` product's `team-enablement` route refuses. The app page shows the
state and offers Refresh, Sync as me and the link to Clients › CRM settings,
never a second switch.

*Rejected:* an independent owner toggle (DeepWater's) — a team on HubSpot with
agents in DeepCRM is two CRMs, and two switches that can disagree is the
failure the brief names.

### D10. DeepCRM tools are their own `tool_catalog` capability with eight groups

Seventy-five schemas do not enter context. The `deep-crm` capability's brief is
one paragraph; its eight groups are DeepCRM's; its guides are DeepCRM's
`crm://help/*`, `crm://templates` and the three prompts with `crm_` rewritten
to `mcp_crm_`; the model loads only the schemas it selects. A routing block
names only the tools the run holds.

*Rejected:* one `connected-apps` group of 75 operations (unreadable pages) and
a resource-forwarding tool (every tenant resource is reachable through a tool
already; the static ones are guides).

### D11. Disclosure: team scope always, the person's scope when DeepCRM says the record is not team-visible

DeepCRM redacts per person, so a reply could carry what only the asker may see.
Every DeepCRM result stamps the connector's team scope; a result carrying any
record with `visibility` other than `team` also stamps the acting person's user
scope. Role-dependent attribute visibility (restricted attributes admins see)
is not detectable from the result shape and is an open question with a
DeepCRM-side follow-up.

*Rejected:* stamping the person on every result — it would withhold every CRM
answer in a team room from everyone but the asker.

### D12. Names, slugs and the product row

Projected names are `mcp_crm_<rest>` through the existing allocator, reserved
against private connectors like DeepWater's. The `IntegratedProduct` slug is
`deep-crm`, matching the catalog entry (`isManagedIntegrationCatalogRecord`
needs `catalog.name === slug`); the `CommsCrmProvider` enum value `deepcrm`
stays — it names a provider, not a product. The app page is
`/admin/apps/deep-crm`.

## The ten most important decisions

1. Tools come from `tools/list` at enable, Refresh and a six-hourly sweep; Nessie declares none (D1, D3).
2. Group and access class are DeepCRM's `_meta`; unclassified means explicit (D2).
3. Grants are per registry row through the existing explicit-grant writer; a group switch is one locked batch (D4).
4. A re-projection re-pins grants on unchanged names and classes and audits changes (D5).
5. A call acts for the person whose UOA identity the run carries; no person, no DeepCRM tools (D6).
6. `input_required` becomes an approval card; the continuation runs once as the presser (D7).
7. DeepCRM seeds `agent:nessie:*` and gives agents the human fallback; Nessie decides tool holdings (D8).
8. The Clients CRM choice is the only team switch; the app page repairs and refreshes (D9).
9. DeepCRM is its own `tool_catalog` capability with DeepCRM's groups and guides (D10).
10. Team scope always; the person's scope only for non-team-visible records (D11).

## Glossary

- **Managed instance** — the team-scoped `McpServerInstance` on the `deep-crm`
  catalog entry, provisioned by the CRM authority save; generic lifecycle
  refuses it (`MCP_INSTANCE_MANAGED_BY_INTEGRATION`).
- **Sync identity** — the captured UOA identity of the person who set the team
  up (or last pressed Sync as me), used by the sweep alone.
- **Access class** — `standard` (on by default, switchable off) or `explicit`
  (off until granted), from `_meta["live.deepcrm/access"]`.
- **Person** — the one human a DeepCRM call acts for, from
  `resolveDeepCrmPerson`.
- **Continuation** — the re-issued `tools/call` carrying `inputResponses` and
  the echoed `requestState`.

## Wave list (detail in waves-and-verification.md)

| Wave | Owner | Scope |
|---|---|---|
| 0 | one agent | Shared contracts: `@nessie/mcp-client` MRTR passthrough and `meta`, `@nessie/schemas` shapes, `@nessie/runtime` identity module, manifest, managed-product slug, Prisma migration |
| 1 | DeepCRM repo, one agent | Policy wildcard + human fallback in both evaluators, seeds and migration for existing teams, tool `_meta`, role satisfaction, docs, tests |
| 2A ‖ 2B ‖ 2C | three agents | 2A API: enablement, sync, sweep projection service, agent-tools read, batch policy targets, approvals effect · 2B worker: dispatch, MRTR, routing, catalog capability, sweep job · 2C admin: picker section, app page, Access tab doorway, Clients copy, approval card, i18n |
| 3 | one agent | Browser verification suite, real-stack check, production DeepCRM proof (T47), standards and `AGENTS.md` |

Waves 2A–2C start from the integration branch after waves 0 and 1 have landed
(2B and 2C compile against wave 0's contracts; the production proof in wave 3
needs wave 1 deployed).
