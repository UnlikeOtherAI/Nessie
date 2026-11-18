# A sales agent that works inside Nessie

Status: being built on `t3/sales-agent-in-app`, 16 November 2026.

The [`sales-director` skill](../platform-skills/sales-director/SKILL.md) was
checked against the code and eleven of its instructions could not be carried
out. This plan removes the product limits behind them and adds the agent
itself. It is the contract for the people and agents building it: each part
names its decisions, the files it owns and what it must not touch.

## What changes

| Part | Change |
| --- | --- |
| 1. Skills | "Read it at the start of every task" loads a skill's `SKILL.md` only. Its pages are read when needed. |
| 2. Clients | An agent on a Clients channel can read everything on it, in attended and scheduled runs. The only distinction is read or read and write. |
| 3. Direct conversations | A person talking to a shared agent alone can use everything they could use themself. |
| 4. Channel instructions | A person gives an agent instructions for one Clients channel, and the agent's page shows every channel it is on. |
| 5. Customer runs | A run a customer's message wakes can record what it learned, through a closed form that code applies. |
| 6. Sales Director | A team hires a Sales Director that Nessie provides. It becomes an ordinary shared agent. |
| 7. Skill pages | The skill is corrected to match parts 1 to 6 and to use the browser for Facebook and Instagram. |

Not in this round: tables above 10,000 cells (team databases replace them:
[Tables](2026-11-17-team-databases/overview.md)), register and tender tools, a places connector, bulk contact
import by an agent, folder-level answer sources for website chat, and a
standing grant that applies customer-run stage changes without a person.

## Rules for every part

- Work in your own worktree and branch. Commit only your part, end every
  commit subject with `[skip ci]`, push, and report the branch and final
  commit. Open no pull request.
- Edit only the files your part owns. If another part's file must change,
  say so in your report and leave it.
- Follow `AGENTS.md`: 500 lines a file, strict lint, no fallback that hides a
  failure, one shared function behind a route, an MCP tool and a worker tool.
- Every read that enters a run's context feeds the `ConsumedSourceSink` in
  the same change.
- Intent is judged by a model. Code acts on structural facts only: ids,
  enums, URL hosts, counts, authorship.
- A new builtin declares its `category`. A new Clients tool is added to
  `worker/test/clients-reply-toolset.test.ts`.
- A migration is a new directory. Never edit an existing one. Use the
  timestamp your part is given.
- Add each user-visible admin string in all seven admin locales
  (`cs de en-GB en-US es fr it`) and keep `scripts/lint-translations.mjs`
  green. Website docs text is written once, in English, by the last wave.
- Update the standards your part changes in the same commit.
- Write the tests your part names. Run what you can and report, for each
  check, the command, the machine and the result. Report a check you could
  not run as not run.
- Tool descriptions and prompt sentences are reviewed by the orchestrator
  before integration. Write them as plain, short sentences in the style of
  the neighbouring tools.

## 1. Skills: load the index, read pages when needed

**Decision.** An always-loaded skill gives the run its `SKILL.md` in full and
nothing else. The 80,000-character cap counts roots only. A one-file skill
behaves as before. There is no per-skill mode.

- `loadAgentAlwaysSkills` stops following links and returns each root's
  `references`.
- The supplemental message keeps its shape and gains `pages` per root: every
  linked page path, at most 50.
- When the run holds `skills_list` and `skill_read`, the system prompt gains
  one sentence: "A skill loaded at the start of the task gives you only its
  SKILL.md. Its other pages are listed under `pages`. When the task needs
  one, read it with skill_read, using that skillId and the page's path."
- When the run does not hold the skill tools (website chat, an untrusted
  wake without `knowledge`), `pages` and the sentence are left out.
- Check the imported `unslop` skill, the one skill that is always-loaded by
  default. If it depends on linked pages on every task, report it. Do not
  add a mode.

Owns: `packages/knowledge/src/agent-skill-policy.ts`,
`worker/src/run/execute/run-skill-admission.ts`, the `alwaysSkillDocuments`
type in `worker/src/run/execute/types.ts`, the skill parts of
`worker/src/run/execute/prompt.ts`, their tests, and
`docs/standards/platform-skills.md`.

Tests: the root loads and the linked page does not; a root that links to more
than 80,000 characters of pages loads; a root over the cap is still refused;
the prompt carries `pages` and the sentence only when the skill tools are
held; receipts name the root only.

## 2. Clients: an agent reads what it is on

**Decisions.**

- An agent's Clients access is its channel rows. A new lowest role,
  `read` ("Reads only"), sees the channel and never answers, prepares or
  proposes. The existing roles read too and keep their writes.
- Reading needs any valid row in the run's team and a run that is not a
  customer wake or an untrusted event wake. That is one predicate,
  `resolveAgentClientsAccess(run)`, returning `none`, `read` or `write`.
  Every read tool below is `safe`, needs no live person, and is withheld only
  when the answer is `none`.
- Scope stays per channel: conversations, Outbox items and batches on the
  channels the agent has rows on, plus the Outbox requests it made itself.
- Every team member may read the Outbox, as they may read the Inbox. Send,
  Schedule, Send back and Skip keep needing a responder or manager grant.
  This aligns the person's rule with the `team` scope an agent's Outbox read
  already stamps.
- Client records and next steps are read in a scheduled run as the person
  the run carries: the schedule's creator, with their UOA authority verified
  again on every call. A creator who lost access is refused and the trigger
  moves to `needs_reauthorization`. Writes keep needing a live person.
- A record read keeps stamping `user:<person>`, so a reply built from it
  stays restricted in a room with other readers. That rule does not change.

**Tools.**

| Tool | Change |
| --- | --- |
| `clients_list` | Adds `cursor`, `since`, `until`, `view`, `assignee`, `onlyUnreplied`, `search`; `limit` up to 100. |
| `clients_outbox_read` | Adds `view` (`with_agent` default, `to_review`, `scheduled`, `sent`, `skipped`), `requestId`, `conversationId`, `since`, `until`, `cursor`, `limit`. A sent item shows delivery state, delivered and read times, and whether an inbound message arrived after it. |
| `clients_outreach_read` | New. `batch_list`, `batch_get`, `recipients_list`, `settings_get`. |
| `clients_crm_read` | `safe`; no live person needed; carried person accepted for reads. |
| `clients_tasks_read` | New. Search, list, read, assignable people. `clients_tasks` keeps the writes. |

- Move the conversation where-builders, ordering and cursor helpers from
  `api/src/services/comms/conversation-query.ts` to `@nessie/team-admin`, add
  the date criterion there, and have the API, the MCP server and the worker
  import one definition.
- Make the Outbox readable predicate a parameter of the existing list
  function. Do not copy `listOutboxItems`.
- Add an MCP Outbox read tool that calls the same function.
- A `read` role must be refused by every write: reply, draft, prepare,
  revise, batch propose, first text, handover and service request. Refuse it
  in the shared authority function, and test each tool.

Owns: `packages/runtime/src/builtin-clients-tools.ts`,
`builtin-clients-outbox-tools.ts`, `builtin-clients-management-tools.ts`,
`packages/schemas/src/outbox-tools.ts`, `clients-management.ts`,
`customer-comms-agents.ts` (the role enum only),
`packages/team-admin/src/outbox/*`, `outreach/*`, the new
`comms-conversation-query.ts`, `comms-agent-endpoint-authority.ts`,
`worker/src/run/execute/run-tool-admission.ts`,
`worker/src/run/pa-tools/clients-{outbox-tool,tools,management,identity-tool}.ts`,
the list functions of `clients-conversations.ts`,
`api/src/services/comms/{clients-management,conversation-query,conversation-list}.ts`,
`api/src/services/comms/contacts/agent-operations.ts`, the MCP Clients read
tools, the role label in the admin channel agent picker, and the standards
`clients-outbox.md`, `outreach.md`, `clients-crm-records.md`,
`client-next-steps.md`, `clients-meta-channels.md`, `paired-agents.md`.

Shared with part 3, which merges first:
`api/src/services/comms/clients-management-authority.ts`. Part 2 adds only
the carried-person arm for reads.

Migration: `20261116200000_clients_agent_read_role`.

Tests: a scheduled run reads conversations, the Outbox in every view,
batches, records and next steps as its creator; a creator without access is
refused and the trigger needs reauthorisation; a customer wake and an
untrusted wake hold none of the read tools; every write refuses a `read`
role and an unattended run; a team member without a grant reads the Outbox
and cannot send.

## 3. Direct conversations

**Decision.** A write from a private room is allowed when one of these holds:
the destination keeps the run's basis, so its readers are filtered; the
destination's only reader is the person asking; or every private source was
written by the live person asking and they asked for exactly this. Anything
else is refused as today. A private channel with several authors keeps its
limits.

- Add one predicate, `requesterOwnsPrivateSources(context, requesterUserId)`:
  sources exist, none has an unknown author, every author is the live
  requester on their own turn. Use it in place of the four separate copies.
- `kb_publish_request` leaves the refused list. Its handler already declines
  to copy private details.
- Client record tools and record watches are admitted in the person's own
  direct conversation with a shared agent of their team. Writes stay behind
  the existing exact-request check.
- Research starts from a direct conversation when the person wrote every
  source. The report keeps its source restrictions.
- The exact-request permit covers `clients_tasks` writes, `ticket_create`,
  `ticket_update` and document comments. Without the permit each stays
  refused. `email_send` and `mailbox_send` stay refused: their approval card
  goes to the mailbox's steward, who may be someone else, before the permit
  could judge the request.
- Close two gaps: `clients_message_prepare` and `clients_message_revise`
  from a private room need the same permit, and a `schedule_task` created
  from a private room either carries its private sources or may only post
  back to that room. Trace the fire path before choosing.
- Newsletter writes, customer replies, public comment replies, the team
  browser session and workflow writes stay refused.

Owns: `worker/src/run/execute/private-conversation-write-gate.ts`,
`crm-write-disclosure.ts`, `disclosure-share-authorization.ts`,
`worker/src/run/mcp-private-destination.ts`, `mcp-toolset.ts` (the DeepWater
target check), `research-routing.ts`, `worker/src/run/schedule-tools.ts`,
`api/src/services/comms/clients-management-authority.ts`,
`client-task-agent-authority.ts`, the private-source check in
`worker/src/run/pa-tools/clients-outbox-tool.ts`, and the standards
`disclosure-boundaries.md`, `deepwater.md`, `deepcrm.md`,
`crm-record-watches.md`, `personal-assistant-tools.md`, `clients-outbox.md`
(source admission).

Tests: the person's own direct conversation is admitted, another person's is
refused, a second member refuses, a private channel non-member refuses; a
second or unknown author refuses every permit; a replayed turn refuses;
research launches from a sole-author conversation and refuses with another
author's source; an Outbox message prepared from another author's words is
refused.

Do not remove a check unless the test shows what else enforces the boundary.

## 4. Channel instructions and the agent's channels

**Decisions.**

- Instructions belong to the pair of agent and channel:
  `CommsEndpointAgentAccess.instructions`, at most 4,000 characters, on every
  kind of Clients channel. A change advances the conversations' send fence.
- The kickoff renders them under the line "Instructions for this channel,
  written by the team that runs it:". They are trusted text and stay apart
  from the customer's words.
- The kickoff of a website chat run also names the page the visitor started
  on: origin and path only, no query or fragment, only when the origin is one
  of the widget's allowed websites, at most 200 characters, labelled as
  something the visitor's browser reported.
- The website chat's "Who answers" step shows the instructions box under the
  chosen agent. The status pill says when no agent answers.
- The agent's Access tab gains "Clients channels": each channel, its kind,
  the role, whether instructions are set, and for a website chat the folders
  it answers from and its daily limit. Each row links to the channel's page.
  One sentence says that a visitor's run holds only the reply tools and those
  folders. A new route lists them for the selected team.
- When a reply run starts on a website chat, emit the widget's existing
  typing event. If nothing can emit it without a new transport, report that
  and leave it.
- MCP tools mirror the UI: set and remove a channel's agent, role and
  instructions, and list an agent's channels.

Owns: `packages/team-admin/src/comms-endpoint-agents.ts`,
`packages/schemas/src/customer-comms-agents.ts` (the instructions field
only), `api/src/routes/customer-comms-endpoint-agents.ts`,
`worker/src/control/clients-reply-kickoff.ts`,
`admin/src/pages/comms/WebsiteChat*.tsx`, `ChannelAgentsSection.tsx`,
`AgentAccessTab.tsx` and a new section component, the MCP channel tools,
admin locale files `comms.json`, `websiteChat.json`, `agentPage.json`, and
the website chat plan documents and `clients-meta-channels.md`.

Migration: `20261116201000_clients_channel_agent_instructions`.

Tests: instructions are stored, team-scoped and advance the fence; the
kickoff renders them, in a non-English fixture too; the page line is dropped
for an origin outside the allowed websites and for a query string; the route
lists only the selected team's channels.

## 5. Customer runs: a closed form, applied by code

**The boundary.** The run that reads a customer's words holds no acting tool.
It may fill a closed form. Code checks the form and applies it. No model
reads the form's text on the way. A classifier adds caution and never
removes it.

**The form: `clients_record`**, held by a customer wake on every channel
kind, website chat included. One call carries one entry of one kind:

| Kind | Fields | Applied |
| --- | --- | --- |
| `outcome` | one of `interested`, `not_now`, `not_a_fit`, `wants_a_call`, `won`, `complaint`, `spam`, `other` | At once, as Nessie's own row on the conversation. |
| `note` | text up to 500 characters | At once, as an internal note. Shown to a later run between the untrusted-text markers. |
| `return_at` | a time within 30 days | At once. Queues this conversation's own wake, with the same confined tools and no text. |
| `notify` | one of `hot_lead`, `complaint`, `needs_review` | At once. An attention alert that does not pause automatic replies. |
| `stage` | one of the team's live stages | An approval card in the conversation. The person who approves applies it as themself. |
| `follow_up` | assignee from the channel's grant holders, due date, title up to 120 characters | The same approval card. |

- The customer, the conversation and the record come from the stream and the
  read token, never from the arguments.
- One entry per conversation, inbound message and kind. Limits per customer
  a day and per channel an hour, as customer services have.
- `return_at` respects the channel's window: on Facebook and Instagram the
  wake is dropped when the 24 hours have passed.
- Agent-written notes, handover reasons included, are rendered between the
  markers when a later run reads them.

**Screening.** A job per inbound message runs the existing structural
detectors and one decision-model question with the outcomes `ordinary`,
`instruction_to_agent`, `exfiltration`, `credential_phishing`, `link_lure`
and `uncertain`. The verdict is stored per message. Any verdict other than
`ordinary`, with `ordinary` needing a probability of 0.99, has these effects
and no others: an automatic reply becomes a draft; `stage` and `follow_up`
entries for that message are refused; the conversation gets one attention
alert. An automatic reply needs a finished, confident `ordinary` for every
message it answers: a screening still running is waited for at most about 8
seconds, then the reply is a draft; an unavailable or failed one is a draft at
once; the send's claim checks again. A missing or late verdict also refuses
`stage` and `follow_up`. Screening asks nothing when no automatic reply can
follow, and stops at a daily cap per channel, which alerts once a day. Test fixtures include Czech, German, Spanish and
Japanese text, SMS slang, misspellings, homoglyphs, zero-width characters
and harmless messages that mention instructions.

**Links.** Hosts are read with the URL parser; a link with no single
readable host is a draft. An automatic reply may link only to the team's
verified email domains, the website chat's allowed websites and the hosts of links in the
documents the run read. A reply with any other host becomes a draft with the
reason `unlisted_link`. If reading link hosts from the consumed documents is
not possible, ship the first two and report it.

**Reading the outcomes.** `clients_outcomes_read`, a safe read under the
part 2 rule: counts by outcome, channel and period, and the list behind a
count. This is what the weekly review measures.

Owns: `packages/schemas/src/customer-comms-records.ts` (new), the tool
definitions for `clients_record` and `clients_outcomes_read`,
`worker/src/run/pa-tools/clients-record.ts` (new),
`worker/src/control/clients-record-apply.ts` (new),
`worker/src/control/comms-message-screening.ts` (new) and its queue calls,
`worker/src/run/execute/clients-send-gate.ts`, `social-comment-gate.ts`,
`clients-reply-setup.ts`, the note rendering in `clients-conversations.ts`,
the `return_at` wake in `worker/src/control/clients-reply-run.ts`, one line
in `clients-reply-kickoff.ts` after part 4 merges, the approval effect, the
approval card in the conversation timeline, its admin locale strings, and a
new standard `docs/standards/clients-records.md` with an `AGENTS.md`
signpost.

Migration: `20261116202000_clients_customer_run_records`.

Tests: schema refusals; one entry per message and kind; limits; a stale
token; a lost grant; approve applies as the presser; cancel and expiry; a
verdict never releases a draft; an unlisted host forces a draft; an injected
sentence in an agent note comes back between markers.

## 6. The Sales Director

**Decision.** Nessie ships the Sales Director as a definition in code. A
person hires it and it becomes an ordinary shared agent of their team, made
by `createAgentRecord`, as the website chat's Support agent is made from its
template. It is not a global agent: those cannot hold a Clients role, read
client records or own documents. It is not a store listing: a listing needs a
publishing team.

- Registry: `packages/team-admin/src/recruits/`. The instruction text is in
  `sales-director-instructions.ts` and is used as written.
- Hire: `POST /api/recruits/:key/hire`, with the authority of an agent store
  install. It creates a team-visible agent owned by the hirer, with the
  `sales-director` skill selected and read at the start of every task, and
  the ordinary default tools. Protected tools are never set by the hire.
  They are listed as needs.
- Hiring twice in one team opens the existing agent.
- Home: a "Provided by Nessie" shelf in the agent store, with the Sales
  Director card and a Hire button.
- Doorways: the empty state of a Clients channel's agent picker, and the
  website chat's "Who answers" step.
- After the hire, the agent's About page shows a setup list with live state
  and a link to each control: added to a project's channel; a role on a
  Clients channel; research granted; client records granted; the skill
  published (shown to platform superusers when it is still a draft).
- Hiring is a person's act in the admin. No paired-agent scope covers
  creating an agent, so there is no MCP tool for it.
- Use neutral keys (`recruits.*`). The hiring wording on
  `t3/hire-me-head-of-hr` is adopted when that branch merges.

Owns: `packages/team-admin/src/recruits/*` except the instruction file,
`api/src/routes/recruits.ts`, the agent store shelf, the setup list
component, a new admin locale namespace `recruits.json` in seven locales,
the two doorways (one link each in files part 4 owns: report the lines and
the orchestrator merges them), and a new standard
`docs/standards/nessie-recruits.md` with an `AGENTS.md` signpost.

Tests: the hire creates a team agent with the skill selection and no
protected key; another team gets 404; a person who may not create agents is
refused; a second hire returns the first agent; the setup list's state for
each row.

## 7. Skill pages

Written by the orchestrator after parts 1 to 6 merge: the skill may be read
at the start of every task; Clients reads and the scheduled review; direct
conversations; channel instructions; `clients_record` in the enquiry guide
and outcomes in the weekly review; a first Facebook or Instagram message
through the team's browser with a person present and their agreement to the
exact words; Kelpie for a page as a local visitor sees it.

## Verification

Builds, typechecks and suites run on Maxis. It was not answering when the
work started, so each part reports what it could not run, and the
orchestrator runs the focused gates on the integrated branch before the
hand-over. Five independent reviewers then read the whole change, each from
one angle: security and injection, disclosure and access, the sales method
and skill, the person's experience in the admin, and code quality against
`AGENTS.md`.

## Two releases

Production swaps builds blue-green, and an admin open in a browser tab or a
native app keeps the previous bundle until it reloads or updates. The previous
build rejects some values this work stores or sends, so the work ships as two
releases ([readers ship before writers](../standards/horizontal-scaling/overview.md)).

The first release holds every reader and writes none of those values. While
`NESSIE_CLIENTS_WRITERS` is off ([rollout switches](../deployment/configuration.md#rollout-switches)):
no agent can be given the Reads only role, because the previous build fails on
a stored `read` row; Outbox items do not carry `canChange`, because the
previous admin's strict reader fails on an unknown field, and the admin reads
its absence as the same as `canSend`; a customer's run is not offered
`clients_record` and its kickoff does not name it, which also holds back the
alerts, approvals and timed returns only that tool creates; a flagged message
is still screened and its reply still becomes a draft, but it raises no alert;
and a schedule stores no carried-authority digest, so unattended client-record
and next-step reads ask to be authorised again.

The second release is the branch `t3/sales-agent-writers`. It removes the
switch, offers Reads only in the admin and sends `canChange`. Deploy it only
after the first release is live everywhere and people have reloaded.

After the second release, two things are done by hand: publish the
`sales-director` skill and the ten `sales-director-…` skills that hold its
pages, then hire the Sales Director.
