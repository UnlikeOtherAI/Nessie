# Reliability security acceptance

This review covers deterministic campaign isolation, immutable historical
readback, local protocol diagnostics and retained skill source authority. It
does not establish live provider behavior, authoritative usage settlement,
deployment or the new paid campaign's admission.

## Ownership and reviewed source

The API owns campaign creation, lineage and permanent attempt claims. The
existing inference runtime owns provider parsing and diagnostics. Knowledge
owns published skill releases and policy decisions; the worker retains and
rechecks their source receipts. These remain machine-only evaluation paths
under the existing administrator Models surface. No new UI, grant, credential
store or identity authority is introduced by this security tranche.

The independent source review inspected these supplied commits:

| Commit | Boundary reviewed | Source finding |
| --- | --- | --- |
| `85251f272e` | Campaign and attempt ownership | Resource reads include organisation, selected team and creating person. Lineage references use the same scope. Unique attempt claims are permanent. |
| `04affdf38c` | Campaign history | Fresh authority precedes the scoped list and count. Summary projection excludes the selector plan, manifest and attempt contents. |
| `e85ae8b6` | UOA availability | Read recovery retains an absolute deadline; one-use token exchanges remain outside GET retry. Current authority and exact-team checks remain required. |
| `9b60296c` | Runtime revision | Revision evidence comes from verified image metadata; a caller cannot name it in campaign input. |
| `7b6fe829e8` | Protocol diagnostics | Capture is an explicit local dependency. The sink catches callback failures. Unknown tools and oversized fragments omit argument bytes and mark evidence incomplete. |
| `4a774f633c` and `024a9da126` | Skill metadata | Retained metadata binds skill ID, exact release and metadata hash. Current publication, review and agent policy are rechecked. |
| `fc3d6a6f` and `f801e47c` | Skill behavior evaluation | Real database fixtures own excluded, withdrawn and always-loaded trajectories. Those tests remain distinct from this tranche. |

For skill metadata, `context-source-authority.ts` sends a retained
`platform_skill_release` receipt to `authorizeRunSkillMetadata`. That function
requires the run's admitted ID and exact release, validates the release and
metadata hash, then calls `assertAgentSkillAllowed` with the current
`context.agent.id`. A globally published skill therefore does not bypass the
same agent's current exclusion. Body receipts retain their separate
`platform_skill_version` checks. `catalogue_skill` and
`platform_skill_release` are present in the personal-input adapter and receipt
schemas. Metadata exposure does not claim a document body read.

`context-controller.ts` installs the same source check for provider boundaries,
capture and context restoration. This is source evidence; the centrally run
worker regressions must establish the corresponding execution outcomes.

## New negative regressions

| Test file | Refusal proved by the authored assertions |
| --- | --- |
| `api/test/tool-group-evaluation-security.test.ts` | Foreign organisation, selected-team and creator campaign/attempt IDs cannot read or dispatch. History data and totals exclude those campaigns in both paging directions. Those denials occur before additional signing, model or budget admission. Foreign lineage creates neither a campaign nor an attempt. An unplanned selector cannot spend. Started and unknown legacy receipts retain their original evidence when runtime and spending policy change. |
| `worker/src/run/execute/personal-input-security.test.ts` | The 512 KiB personal-input authority limit fails closed without discarding source restrictions. Serialized handles and provider messages cannot recreate their process-local authority. A personal skill-directory component retains its exact metadata-release receipt and adapter. |
| `packages/runtime/test/provider-protocol-capture-security.test.ts` | Streaming and nonstreaming inference invoke the local capture callback while excluding its private dependency from provider request bytes and invocation metadata. A serialization trap proves the diagnostic object itself is never encoded. |

Campaign creation performs ordinary authority, model and budget admission before
the locked lineage lookup. A foreign lineage may therefore reach those read
checks; it must create no campaign, attempt or provider request. Readback and
dispatch scope denials are checked before any additional expenditure admission.

The tests use synthetic values and existing fixtures. They make no provider,
browser or production request. They do not infer zero spend from a usage row or
turn an unknown historical outcome into a settled one. Replica races, lost
acknowledgements and restart recovery belong to the separate recovery tranche.
Existing protocol tests already cover throwing diagnostic sinks, so those
assertions are not duplicated here.

## Retention and purge risk

The campaign migration's composite usage-evidence foreign keys use
`ON DELETE RESTRICT` for both legacy trials and new attempts. Their parent
records cascade from organisation/team deletion, and new attempts also cascade
from campaign deletion. An existing usage-evidence row therefore prevents an
ordinary organisation, team or campaign purge from removing its referenced
parent. Deleting the evidence first also fails: its unconditional
`BEFORE UPDATE OR DELETE` trigger raises an append-only error.

This follows from
`api/prisma/migrations/20261028180000_tool_group_evaluation_campaigns/migration.sql`
in `85251f272e`, lines 48–53, 83–88 and 96–103. The concrete result is a
foreign-key failure during a cascade, or the append-only exception during a
direct evidence delete. It preserves evidence, but also makes an organisation
with recorded evaluation evidence unpurgeable through ordinary SQL or Prisma
deletion. Database fixture cleanup using `organization.delete` fails under the
same condition. No exposed organisation-delete application path was found in
the reviewed API, package or worker source; this is a retention/maintenance risk,
not an observed product deletion failure.

Root must resolve the intended retention policy and add a real PostgreSQL
regression for that policy before acceptance. Any authorised purge design must
preserve original evidence and its provenance; disabling the trigger or deleting
an uncertain claim to unblock a test is not a resolution. This tranche does not
change that owner migration or claim the cascade was executed.

## Verification status

Authored and source-reviewed on macOS. No package test, build, database gate or
live call has run for this tranche. Root schedules the focused Turbo checks on
Maxis with bounded concurrency and a dedicated migrated `DATABASE_URL`, UTC and
the hosted fixture encryption ring. The new files must be included in the
centrally maintained focused test scripts before those results count:

- API `test:tool-groups`: `tool-group-evaluation-security.test.ts`.
- Runtime `test:provider-arguments`: `provider-protocol-capture-security.test.ts`.
- Worker `test:platform-skills` or the integrated reliability gate:
  `personal-input-security.test.ts`.

Required CI and post-deployment live acceptance remain separate gates. No native
component changed, so this tranche requires no native build or installation.
