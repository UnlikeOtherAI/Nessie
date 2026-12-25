# Nessie recruits

Code-shipped agent definitions (editable without release via [agent templates](agent-templates.md)). Hiring creates a normal team-owned shared agent. Includes **Sales Director**, **Advertising Agent** ([testing](../testing/advertising-agent.md)), and 9 family helpers (**Digit, Lingo, Atom, Sage, Coach, Basil, Tick, Clip, Atlas**).

## Not a global agent, not a listing

- Unlike [global agents](global-agents.md) (code-owned per org, no Clients/records/docs): recruits are never `systemManaged`, have no `systemSlug`.
- Unlike [Agent Store](agent-store.md) listings: need no publishing team; ship in repo.

## The definition

- Registry: `NESSIE_RECRUITS` (`packages/team-admin/src/recruits/registry.ts`, types `recruits/types.ts`, family `recruits/family/registry.ts`); wire keys `NESSIE_RECRUIT_KEYS` in `@nessie/schemas` (test enforces parity).
- Fields: display name, role, 2 instruction texts, `skillSlug`, `pageSkillSlugs`, `interface` (`work | family`), `offeredTo` (`everyone | adults | supervised`), `minimumAge`, `setupSteps`, `access`, optional `toolCategories`.
- Sales Director texts (`recruits/sales-director-instructions.ts`, verbatim) point to index skill `sales-director` + 10 `sales-director-…` page skills (split to [fit one content check](platform-skills.md#a-skill-fits-one-content-check)); do not restate skill in instructions.
- Every read routes through `resolveOfferedRecruit` / `listOfferedRecruits` (`recruits/offered.ts`): published template wins over code ([agent templates](agent-templates.md#what-a-team-is-offered)); superusers may publish custom keys. Unchanged name/summary keep app translations (`listing` overrides otherwise).

## Audience

- `interface` (`work | family`, [family build contract](../plans/2026-11-17-family-teams/build.md#how-family-is-represented)). `GET /api/v1/agents/recruits` filters via `nessieRecruitsOfferedIn` (`readTeamInterface`); cross-interface hire → `404 RECRUIT_NOT_FOUND` first.
- `offeredTo` and `minimumAge` are display metadata only (not yet enforced).
- Family helpers (`recruits/family/<name>-instructions.ts`, verbatim; `_FOR` `children`/`grownUps` map to `supervised`/`adults`): 1 always-read skill, no page skills, skill+access setup rows only.

## Hiring

`hireNessieRecruit` (`recruits/hire.ts`) backs `POST /api/v1/agents/recruits/:key/hire`:
- **Authority:** `mayCreateAgentsInSelectedTeam`; team comes from `tenant.teamId` only. Unknown key → `404 RECRUIT_NOT_FOUND`; no team → `403 RECRUIT_HIRE_REFUSED`.
- **Skill gate:** unless no skill required (e.g. Advertising Agent), `readRecruitSkillPublication` (`recruits/publication.ts`) requires `skillSlug` + all `pageSkillSlugs` to have unrevoked published releases (else `409 RECRUIT_UNAVAILABLE`; matches `run-skill-admission.ts`). Superusers get link to first missing skill (index before pages).
- **Created record:** `createAgentRecord` with `visibility: 'team'`, `agentKind: 'shared'`, owner = hirer, default tier, `recruitKey`. `ensureCanonicalAgentCore` writes `AGENTS.md` / `personality.md` ([agent documents](agent-documents.md)). Audit: `agent.created` (`recruitKey`). Runs idempotently on existing hire too.
- **Templates with teams/content:** delegates to `installAgentPackage` ([agent templates](agent-templates.md#installing-a-package)) — all-or-nothing (lead + sub-agents + links; returns `subAgentCount`), copies settings/tools/docs/checklists/portrait, writes `INSTALL.md`/`IMPORT.md` (if present returns `afterImport: true`, opens DM, sends opening message; never creates schedules, connects apps, or grants tools).
- **Skills:** `mode: all_published` + `skillSlug` load mode `always` (page skills unselected; read via index).
- **Portrait:** stock in team style (free); Custom style draws & bills team; family helpers share 1 portrait for all styles incl. Custom ([agent portraits](agent-portraits.md)).
- **Tool policy (`recruitToolPolicy`, `recruits/tool-policy.ts`):** no `toolCategories` (Sales Director) = ordinary defaults. With categories: disables ordinary builtins outside list (keeps skill readers); never touches explicit-grant or lent board tools. Categories: tutors = `conversation`, `files`; Basil + `knowledge`, `projects`, `web`, `browser`; Tick = `conversation`, `files`, `knowledge`, `email-calendar`, `scheduling`, `team`; Clip = `conversation`, `files`, `knowledge`, `browser`, `scheduling`; Atlas = `conversation`, `files`, `knowledge`, `web`, `browser`, `scheduling`, `newsletter`, `agent-mailbox`.
- **Once per team:** partial unique index `agents_team_recruit_key_live` on live rows (`findHiredRecruitAgent`). Repeat hire (including concurrent loser) returns `created: false` **only if** `isAgentAccessibleToActor` permits (else `403 RECRUIT_HIRE_REFUSED`, no docs written). Unrelated name collision → `409 RECRUIT_NAME_TAKEN`. Deleting frees key (`deletedAt` + rename; `recruitKey` kept for history; [agent deletion](../testing/agent-deletion.md)).

## Access

Declared via `access` from disjoint catalogue `NESSIE_RECRUIT_ACCESS` / `NESSIE_RECRUIT_ACCESS_TOOLS` (`@nessie/schemas`):

| Access | Tools | Granter (`NESSIE_RECRUIT_ACCESS_GRANTER`) | Family label |
| --- | --- | --- | --- |
| `lists` | `ticket_board_read`, `ticket_list`, `ticket_read`, `ticket_create`, `ticket_update`, `ticket_transition` (lent board; Checklist follows) | `assertAgentEditAuthority` (owner, org owner/admin) | Keep the family's lists |
| `calendar_read` | `calendar_list`, `calendar_events_list` (`scope: "team"`), `calendar_freebusy` | org owner/admin | See the family's week, as each person shares it |
| `calendar_write` | `calendar_event_create`, `calendar_event_update`, `calendar_event_cancel` | org owner/admin | Change a calendar entry when its owner says so |
| `browser` | `browser_open` (gates all browser verbs) | org owner/admin | Use websites for you in a browser |
| `email_read` | `gmail_search`, `gmail_thread_read`, `gmail_message_read`, `gmail_attachment_read` | org owner/admin | Read your email when you ask it to |
| `email_subscribers` | `email_subscribers_send` (enables agent mailbox send as granter; [agent email subscribers](agent-email-subscribers.md)) | org owner/admin | Email its finds to family members who switch them on |

Declared: Basil (`lists`, `calendar_read`, `browser`); Tick (`calendar_read`, `calendar_write`, `lists`); Clip (`browser`, `email_read`); Atlas (`browser`, `email_subscribers`); tutors & Sales Director (none).

- **Granter rule** matches manual paths: explicit grants via org owner/admin (`PATCH /api/v1/integrations/mcp/tools/…/policy-targets/…`); `lists` via `assertAgentEditAuthority`.
- **At hire:** `GET /api/v1/agents/recruits` returns `access` + `canGrant`. `POST /api/v1/agents/recruits/:key/hire` takes `{ access: [...] }`; post-hire `grantConfirmedRecruitAccess` (`api/src/services/nessie-recruit-access.ts`) grants allowed declared items (refusals stay on setup list, never fail hire). `hireNessieRecruit` grants nothing.
- **Toggle later:** `PUT /api/v1/agents/recruits/agents/:agentId/access/:access` `{ enabled }` (`setNessieRecruitAccess`) → returns setup list. Writes via `setAgentExplicitToolAccessEntries` (registers builtin rows first) or `setAgentToolPolicyKeys` (`lists`). Errors: `404 RECRUIT_ACCESS_NOT_DECLARED`, `403 RECRUIT_ACCESS_REFUSED`, `404 AGENT_NOT_FOUND`.
- **Audit:** `agent.tool_policy.batch_set` (`recruitAccess`, `recruitKey`, `enabled`, tool ids) + `agent.updated`.
- **`lists` scope:** project channel or DM in team's own project as acting user ([global agents](global-agents.md#bounded-ordinary-agent-project-collaboration)); refuses other projects/teams/unreadable; no board admin.
- **Purchases:** signed-in shop checkout clicks are not platform-gated ([financial guidance](financial-guidance.md)); Basil's instructions/skill require explicit parent approval card for exact basket/total/delivery (`worker/test/helper-purchase-gate.test.ts`).

## Where a person meets it

- **Home:** Agent Store › **Provided by Nessie** (`AgentStoreProvided.tsx`), plus store search. `GET /api/v1/agents/recruits` returns `available`, hired status, can-hire, superuser `skillReview`. Once hired: opens agent if accessible, else `hireAccessRequired: true` (withholds `hiredAgentId`, no Hire/link).
- **Doorway:** `HireRecruitDoorway` (`components/features/recruits/RecruitSetupList.tsx`) in Clients channel picker (no drafting/replying agent + recruit available) → `/admin/agent-store?forChannel=<endpoint>` → post-hire returns `/comms/accounts/<endpoint>?hired=<agent>` (preselects only if eligible candidate).
- **Setup:** agent About page **Getting started** (`RecruitSetupList`, `GET /api/v1/agents/recruits/agents/:agentId/setup`) with inline switches for grantable access rows.
- **Family:** Helpers › Add a helper (`admin/src/family/helpers`, `HelperAccess.tsx`); non-parent grown-up adds helper without parent-only grants and is told.

## Setup

`readNessieRecruitSetup` (`recruits/setup.ts`) computes live from owning stores (no persisted state; inaccessible/foreign agent → `404 AGENT_NOT_FOUND`; unknown `recruitKey` → `recruitKey: null`, no rows). Empty `setupSteps` skips external store reads. Rows expose `canAct` (action link vs who-to-ask text).

| Row | Done when | Who can | Opens |
| --- | --- | --- | --- |
| `project_channel` | bound to live standard room of team project (not channel root) | org owner/admin | room else Projects |
| `clients_role` | authorised role on connected team Clients channel (`isCommsAgentRoleAuthorized`; lapsed = `needsRenewal`) | channel `manager` admin | channel else Channels |
| `research` | holds team research bundle (`available: false` if team lacks service) | org owner/admin | research Agents / Connect tab |
| `client_records_connected` | team has `CommsCrmAuthority` | `canConfigureTeamCrm` | Clients › CRM settings |
| `client_records` | holds `clients_crm_read` + CRM connected | org owner/admin | Access tab `#agent-tool-clients_crm_read` |
| `access` | holds all tools (`recruitAccessHeld`) | `NESSIE_RECRUIT_ACCESS_GRANTER` | inline switch |
| `skill_published` | superuser only, while any skill/page skill unpublished | superuser | first missing skill in Admin → Skills |

All done → replaced by one-time-per-browser line "Ready. Open its project conversation to give it work."

## No MCP tool

No `nessie_recruit_hire` tool (`agents_write` / `clients_write` cannot hire). Superusers may manage templates via MCP ([agent templates](agent-templates.md#from-a-connected-program)), which still hires nothing.

## Verification

- `packages/team-admin/test/nessie-recruits-registry.test.ts`
- `packages/team-admin/test/nessie-recruits-hire-db.test.ts` (`DATABASE_URL`)
- `admin/test/recruit-setup-view.test.ts`
- `packages/team-admin/test/family-helpers-db.test.ts` (`DATABASE_URL`; [family helpers](../testing/focused-gates/family-helpers.md))
- `packages/team-admin/test/nessie-recruit-access.test.ts`, `api/test/nessie-recruit-access-db.test.ts`, worker suites in [family helper tools](../testing/focused-gates/family-helper-tools.md)

Run: `pnpm exec turbo run test --filter=@nessie/team-admin` and `--filter=@nessie/admin`.
