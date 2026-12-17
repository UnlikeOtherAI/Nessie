# Complaints, fixes and Nessie bug reports

Status: proposal, 17 December 2026. Nothing here is built.

When a person complains to an agent, the agent offers a fix. When the fault
is Nessie's, including how a Nessie-provided agent behaves, it offers to send
us a bug report. Reports from every Nessie team, on Nessie Cloud or a
self-hosted install, reach our own team on nessie.works and go through the
Support triage we already run.

## The short answer

Agent instructions and a support MCP are most of it. Four more pieces are
needed, all small and all built on code we have:

1. **One agent tool**, `report_to_nessie`. The person approves each report
   on the existing approval card, and it is stored as an ordinary `Feedback`
   row.
2. **The forwarder.** `createFeedback` stops filing GitHub issues and sends
   the report to the support MCP instead.
3. **A Clients channel for reports.** The support MCP turns each report into
   a conversation in our team, where the Support triage that merged on
   16 December takes over.
4. **Status back to the reporter.** The install asks the support MCP what
   happened and shows the answer on the Feedback page.

Triage, duplicate matching, board tickets, the CTO's technical assessment and
the path from ticket to pull request already exist.

## What we have

| Piece | What it does now | Gap for this work |
| --- | --- | --- |
| `Feedback` (`api/src/services/feedback.ts`, `/feedback`, shake-to-report with a screenshot) | A person writes a title, a body and one attachment. Stored, then filed as a GitHub issue in `UnlikeOtherAI/Nessie` when `NESSIE_GITHUB_TOKEN` is set. | No agent path. Only an install holding our token reaches us, and development has moved to Forgejo. Nothing comes back to the reporter. |
| `system_tool_feedback` ([standard](../standards/system-tool-feedback.md)) | Every agent reports confusing tool guidance. Stored in the install and read by its superusers under Admin → Advanced. | It stays inside the install and excludes user data on purpose. It is not a bug report. |
| Support technical triage ([standard](../standards/clients-conversation-tickets.md#support-handoff)) | The Support agent's `clients_support_report` compares a report with a board's tickets, then attaches, creates or dismisses. "Technical triage for Support" wakes the CTO. The Inbox shows the status. | This is the receiving pipeline. It needs a Clients channel that reports land in. |
| Predefined agents | `Agent.systemSlug`: Personal Assistant, Agent Designer, Dashboard Designer, Delivery Manager, Project Manager, CFO. `Agent.recruitKey`: Sales Director, Advertising agent, family recruits. The website chat Support template. | They are structural facts, so code can tell these agents apart from the rest. |
| Ways to fix | `agent_handoff` to the Agent Designer (on by default), `memory_save`, team practice, and standing instructions a person edits on About. | Agents do not offer them when someone complains. |
| UOA delegated identity (`packages/runtime/src/uoa-delegated-identity.ts`) | How an install proves who it is to Ledger, DeepWater and DeepCRM. | The support MCP verifies callers the same way. |

## What an agent does when someone complains

Whether a message is a complaint is the model's call. No keywords
(`AGENTS.md`, "Natural-language intent is model-judged"). The behaviour is
one sentence in `AGENT_BEHAVIOR_INSTRUCTIONS`
(`worker/src/run/execute/agent-behavior-prompt.ts`), plus the voice context and
the delegate and history-lookup prompts, which are the places
`SYSTEM_TOOL_FEEDBACK_INSTRUCTION` already goes. The anchor must not depend on
the run's tools (prompt caching), so the sentence is the same everywhere:

> When someone on your team is unhappy with something, say what you can do
> about it. If it is your own work, fix it or offer the fix: redo it, save
> the lesson, or name the setting or instruction to change and where. If
> Nessie itself is at fault, including how a Nessie-provided agent behaves,
> offer to send Nessie a bug report with report_to_nessie. Offer once, and
> send nothing without their yes.

Who caused the problem decides what the agent offers:

- **The agent's own work.** The agent fixes it now if it can, then offers
  to make the fix last. A lesson goes to memory. Tools or the model go to
  the Agent Designer through `agent_handoff`. For standing instructions it
  gives the exact text and a link to the agent's About page, because only a
  person can change those.
- **Nessie itself:** a screen, a tool, or a predefined agent's behaviour.
  The agent offers a bug report, plus a workaround when there is one. A
  global agent cannot change its own instructions (`systemManaged`), so for
  global agents a complaint about their behaviour is always a Nessie bug. A
  hired recruit is the team's agent: it offers the local fix and also offers
  the report, because the recruit's instructions are ours.
- **Someone else's app, or another team's agent.** The agent says who
  owns it and sends no Nessie report. Confusing tool setup guidance still
  goes to `system_tool_feedback`.

A team's own customers are not "someone on your team". A customer who
complains in a website chat is the team's to handle, through the team's own
Support handoff. Customer runs (`clients.reply`) never hold
`report_to_nessie`.

## Sending: `report_to_nessie`

A builtin in `@nessie/runtime`, on for every agent:

- `requiresLiveRequester: true` and `requiresApproval: true`. Every report
  goes through the existing approval card, which shows exactly what leaves
  the organisation. No standing consent or auto-review applies to it.
  Unattended runs and customer runs never hold it.
- **Input:** `kind` (`bug` | `agent_behaviour` | `missing`), `title`,
  `happened`, `expected`, optional `steps`, and attachment IDs the person
  can read in this conversation.
- **Nessie adds the provenance, the model does not:** install version, the
  agent's `systemSlug` or `recruitKey` (never a team agent's instructions),
  the run ID, the error codes of this run's failed tool calls (codes, not
  bodies), and a Sentry event ID when there is one. The model summarises.
  No transcript is copied. The `system_tool_feedback` secret scanner redacts
  the text before it is stored.
- **Writes one `Feedback` row**, so the Feedback page stays the one home. New
  columns: `teamId`, `agentId`, `runId`, `source` (`person` | `agent`),
  `kind`, `provenance`, `intakeReportId`, `intakeStatus`, `intakeStatusAt`,
  `intakeReply`. The chat card is the doorway in the conversation. Shake and
  the page remain the doorways for a person.
- **Program parity:** `nessie_feedback_submit` and `nessie_feedback_list` in a
  paired-agent MCP section, and page tools on `/feedback`.

## Forwarding

- `createFeedback` writes the row and a `feedback.forward` job in one
  transaction. The job calls `support_report_submit` with the submitter's UOA
  delegated identity (scope `support.report`, audience
  `NESSIE_SUPPORT_INTAKE_URL`, default `https://api.nessie.works/support/mcp`).
  It retries with backoff and keeps the row whatever happens.
- Nessie Cloud uses the same path. The report crosses from the reporter's
  organisation into ours, so it goes through the support MCP, never through
  a direct database write (Rule zero, check 2).
- An install with no UnlikeOtherAI sign-in cannot prove who is reporting.
  Its reports stay on the Feedback page, and the card says so before the
  person approves.
- The GitHub mirror and `NESSIE_GITHUB_*` are removed. Existing issue links
  stay readable on old rows.

## Receiving, on nessie.works

**The support MCP** is served at `/support/mcp` by the same API, and is
live only when `NESSIE_SUPPORT_INTAKE_ENDPOINT_ID` names our channel. A
self-hosted install ships the code switched off, the same way as
`NESSIE_GLAMA_CLAIM`. Installs and outside agents (Claude Code, for
example) use the same tools:

- `support_report_submit`: one report, idempotent on the reporting install's
  feedback ID. It returns `reportId`.
- `support_report_status`: status and our latest reply for the reporter's
  own reports.
- `support_report_add`: the reporter's answer to a question from us.

It verifies the UOA token (organisation, team, subject), caps reports per
organisation and per person per day, and caps size and attachments. It
stores the reporter as UOA references only. Names come from UOA when someone
reads them.

**Reports become Clients conversations.** A new
`CommsEndpointProvider.nessie` channel ("Nessie reports") in our team. Each
report is one conversation and its contact is the reporting organisation.
`support_report_add` appends to it. The provider has no outside service to
sync with. Inbound comes from the MCP, and outbound replies are stored for
`support_report_status` to read.

**From there it is the existing pipeline.** The shared Support agent on
that channel compares, attaches or creates on our Nessie bugs board with
`clients_support_report`. Fifty teams hitting one bug make one ticket with
fifty linked reports and their impact count. "Technical triage for Support"
wakes the CTO for the assessment. Starting engineering work still needs its
own approval, and then ticket work, Dev and the pull request follow.

**Who starts triage.** `clients_support_report` needs a live person today.
In the first release one of us asks the Support agent to triage in the
internal room. Making triage automatic means letting an unattended run call
it for this channel under a standing grant from the channel's manager, the
way Clients services work. That is a change to a security rule, so it is a
separate slice with its own review.

## Status back to the reporter

- The install's worker calls `support_report_status` for open reports:
  hourly on the first day, then daily, and it stops at a closed state or
  after 90 days. Polling works for a self-hosted install behind NAT, and
  nothing has to call into an install.
- The status is worked out on our side from the report's triage link
  (`comms_conversation_tickets`, states `pending`, `needs_info`,
  `assessed`, `dismissed`, `removed`) and its ticket: **Received** (no link
  yet, or `pending`), **Known issue** (`assessed`), **Being fixed**
  (engineering started on the ticket), **Fixed** (ticket done), **Closed**
  (`dismissed`, with the reason) or **Needs your answer** (`needs_info`, or
  our last reply asks something).
- The Feedback page shows the status and our reply. The reporter can answer
  there, which calls `support_report_add`. A change to Fixed or Needs your
  answer raises a user alert ([user alerts](../standards/user-alerts.md)).
  An agent answers "what happened to my report?" through
  `nessie_feedback_list`.

## Privacy

- A report leaves the organisation only after the person approves the card,
  and the card shows the exact payload.
- No transcripts, no customer records, no secrets. Files go only when the
  person attached them and approved them on the card.
- Our side keeps UOA references, not copied names or emails. That follows
  the UOA identity rule. The organisation as our customer may have a DeepCRM
  record like any other client.
- How long we keep reports is not decided here. Today a triage link
  outlives its ticket as `removed` until the conversation is deleted.

## Build order

Each slice ships with its UI, translations and nessie.works/docs section.

1. **Complaint behaviour and local reports.** The prompt sentence,
   `report_to_nessie`, the new `Feedback` columns, agent-filed reports on the
   Feedback page, and MCP and page-tool parity. Verified in real
   conversations: complaints in English, Czech, slang and misspelt text, plus
   cases where the agent should offer nothing (venting about a customer,
   about the weather). Evals follow
   [the agent capability evaluation guide](../testing/agent-capability-evaluation-guide.md).
2. **Intake on nessie.works.** The support MCP, the `nessie` Clients
   provider, and our team set up with its channel, Support agent, board and
   CTO trigger. Verified end to end from a second organisation.
3. **Forwarder.** It replaces the GitHub mirror. Verified from Nessie Cloud
   and from a self-hosted install.
4. **Status back.** Polling, the statuses, replies and alerts.
5. **Automatic triage** under a standing grant, as a separate decision.

## Defaults chosen; say if you want otherwise

- **Every agent can report Nessie bugs**, not only predefined ones. A
  team-made agent hits a broken Nessie tool just as often, and it cannot fix
  that itself. Predefined agents also treat complaints about their own
  behaviour as Nessie bugs.
- **The GitHub mirror goes.** Reports land on our board instead.
- **An install without an UnlikeOtherAI sign-in keeps its reports locally.**
  Accepting anonymous reports would open the intake to spam.
