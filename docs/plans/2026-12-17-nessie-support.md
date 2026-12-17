# Nessie Support: report a problem from any chat, get our reply back

Status: step 1 of the build order is built (17 December 2026). How it works
now is in [the standard](../standards/nessie-support.md); this page keeps
the design and what is still to come. Open [the mock-up](2026-12-17-nessie-support/mockups/flow.html)
in a browser to click through it.

Built differently from the design below, or not yet built:

- **Switches.** The tool exists only where `NESSIE_SUPPORT_TEAM_ID` names the
  team that answers, and while UnlikeOtherAuthenticator's
  `inline_customer_support` flag is not `false` (on by default).
- **The instruction** is one line in the agent behaviour prompt every agent
  carries. Voice calls, delegates and history lookups do not get it, because
  they cannot post a card.
- **No 24-hour hold** after **Not now**. The declined card stays in the
  conversation and the instruction says to offer once.
- **Alerts** ring for each report sent from a card, not for the person's later
  messages, which wait in **Needs reply**.
- **The CRM** is written as the support person who first answered, because
  Nessie never writes to a CRM as nobody; until someone answers, the reporter
  is only in the Inbox.
- **Not built yet:** the composer line "Jana sees this as Nessie Support", a
  Team column on the **Nessie customers** list, and steps 2 to 4 below.

When someone has a serious problem that is Nessie's fault, any agent can ask
"Would you like me to report this to the Nessie team for fixing?" on a card in
the chat. Yes opens the report, already written by the agent. Send puts it in
our Clients Inbox, with the person filed under **Nessie customers** and their
team shown. We reply from the Inbox, and they read it in their own team as
**Nessie Support**.

## What the person sees

1. **The offer.** The agent first does what it can: fixes it, or gives a way
   round it. Then it posts the card, with **Yes, report it** and **Not now**.
2. **The report.** Yes turns the same card into a text field holding the
   agent's description. The person edits it and presses **Send** or
   **Don't send**. Under the field the card lists everything that goes with
   it: name, email, team, company, the agent's name, device and Nessie version.
3. **Sent.** The card says **Reported to Nessie Support** and that they will
   reply as soon as possible. **Nessie Support** appears under Direct messages
   in that person's sidebar, with the report as its first message.
4. **The reply.** It arrives in that direct message as Nessie Support, with the
   usual unread badge and alert. The card changes to **They replied** with
   **Read the reply**. The person can write back there at any time.

**The Nessie Support direct message exists only for people who have reported a
problem.** Nobody else has it, and there is no way to open it ahead of a report.
It is created at the first Send and stays, holding the whole history in order:
every report, our replies and their answers. Each later report from any chat in
that team joins it.

**Not now** and **Don't send** leave one line: "Not reported. Ask Scout if you
change your mind." No agent offers again in that conversation for 24 hours
unless the person asks.

**Teammates in the same channel** never see the report or the buttons. They see
"Scout asked Jana whether to report this to the Nessie team", then "Jana
reported this to Nessie Support".

## When an agent offers it

The model decides; there are no keywords (`AGENTS.md`, "Natural-language
intent is model-judged"). One sentence is added next to
`SYSTEM_TOOL_FEEDBACK_INSTRUCTION` in the four places it already goes: the
agent behaviour prompt, voice context, delegates and history lookup. Draft:

> When something in Nessie has seriously failed someone on your team (wrong or
> lost data, work they cannot finish, the same failure again) or they ask to
> report it, fix it or give a way round it, then offer nessie_report_offer
> once. Grumbles, preferences and questions do not qualify.

- **Every agent can offer it**, predefined or made by the team. A fault in the
  agent's own work is fixed there, or with the Agent Designer, and is not
  reported. How a predefined agent behaves is ours, so that can be.
- **Only with a live team member.** Unattended runs and runs that talk to a
  team's own customers (`clients.reply`) never hold the tool.
- **The report states only what was said or seen in that chat.** The agent does
  not guess a cause or add events nobody mentioned.

## What we see

- **Clients Inbox.** The report is an ordinary conversation on a new channel,
  Nessie Support. Beside it: name, the **Internal contact** tag, team, company,
  email, and what came with the report.
- **Straight away.** Every new report, and every answer from the person, rings
  the bell and sends a push to the channel's managers, so we can reply as soon
  as possible.
- **Replying.** The composer says "Jana sees this as Nessie Support". Our Inbox
  keeps the name of whoever wrote it; the person never sees that name.
- **Nessie customers.** A contact list in Clients, one row per person, with the
  teams they have written from.
- **Getting it fixed.** **Create ticket** and the Support triage that merged
  on 16 December work on these conversations as they are
  ([conversation tickets](../standards/clients-conversation-tickets.md)).

## How it is built

| Part | Reuses | New |
| --- | --- | --- |
| Offer card | [Agent cards](../standards/agent-cards.md): prefilled text field, named respondents, alerts. A server-owned card from a dedicated tool, as `agent_portrait_offer` does. `presentAgentCard` already drops input blocks for everyone but the respondent on model-replacement cards. | `nessie_report_offer`; a card binding that moves offer → write → sent → replied without waking the agent |
| Intake | `Feedback` stays the record. Website chat's `intakeCommsWebMessage` is the model for storing the message. | One intake function, called by a queue job written in the same transaction as Send. `Feedback` gains team, agent, run and conversation links. |
| Our channel | Clients conversations, Inbox, tickets | `CommsEndpointProvider.nessie`, live only where `NESSIE_SUPPORT_TEAM_ID` names our team |
| Our reply | `sendCommsWebReply`: the same claim, limits and fences, with no outside provider to call | Delivery into the person's Nessie Support chat |
| Nessie Support direct message | The external-agent direct message (`externalAgentHomeKey`): private, one per person per team, no inference | A `nessie-support` entry, created by the intake at the first Send and never in advance, and a relay that takes what they type or attach to our Inbox without starting a run |
| CRM | `website-chat-crm-capture.ts`: find the person by email or create them, log the activity, link the contact. `addContactListMembers` for the list. | The **internal contact** mark (an `internal` choice on the CRM's `source` field, written the way `inbound` is), company affiliation and a team field, all by the same job; a Team column on the list |
| Alerts | `clients_attention` bell rows and the `pushClientsAttention` switch ([user alerts](../standards/user-alerts.md)) | A new cause: a Nessie Support report or answer waiting for us |

**One direct message per person per team is one thread in our Inbox.** A new
report while that conversation is open joins it. After **Resolve**, the next one
opens a new conversation on our side, while their direct message keeps the
whole history. Each report can still go to its own ticket, because triage works
on messages. Someone who writes from two teams is one customer with two
threads.

**The list requires marketing consent** (`consentRequired: true`), so a
newsletter cannot go to people who only reported a bug.

**The Feedback page and shake-to-report** send to the same place, and the
GitHub issue mirror (`NESSIE_GITHUB_*`) is removed. The same actions ship as
MCP and page tools. The text passes through the `system_tool_feedback` secret
scanner, and only error codes go with it, never tool output.

## Decisions

- **Our CRM keeps whatever the report brings** (decided 17 December). It is
  UnlikeOtherAI's own customer database, and these people are already our
  customers, so the identity rule about copies of sign-in profiles does not
  apply to it. Each person is marked as an **internal contact**. Nessie's own
  tables still keep only the UOA reference.
- **We reply as soon as possible.** No fixed time is promised.
- **Something now crosses between teams**, which `AGENTS.md` otherwise forbids.
  It crosses only when a person presses Send. Each side gets a copy of the
  message and neither can open the other's chats, files or tables. The
  exception is written into `AGENTS.md`'s team rule when this ships.

## Build order

Each step ships with its translations and nessie.works/docs section.

1. **The whole loop on Nessie Cloud:** card, intake, Nessie Support chat, our
   Inbox channel, reply, customer list. Checked end to end from a second
   organisation, with complaints in English, Czech, slang and misspelt text, and
   cases where no card should appear
   ([evaluation guide](../testing/agent-capability-evaluation-guide.md)).
2. **Feedback page and shake-to-report** on the same path, the GitHub mirror
   removed, MCP and page tools.
3. **Self-hosted installs**, through a support MCP on nessie.works that wraps
   the same intake. It proves who is writing with their UnlikeOtherAI sign-in,
   and the install polls for replies. Without that sign-in, reports stay on the
   install and no card is offered.
4. **Automatic triage.** Today a person has to start it. Letting it run by
   itself changes a security rule, so it gets its own decision.

## Review

A first-time user (a briefed agent) read every state at desktop and phone
width. Changed because of it: the card lists everything that is sent, the draft
no longer claims things nobody said, teammates' view is defined, the cards after
the offer say "Nessie Support" like the chat does, the sent card says when to
expect an answer, and the CSV is a file instead of a name in a sentence.

Not changed:

- **Show our person's name in the reply.** The brief is to reply as Nessie
  Support.
- **Link the reporter's table or file in our Inbox.** That would open their
  team's data to us. The person can attach a file in the chat.
- **Drop the customer tag.** Our Inbox also holds people who are not Nessie
  customers; the tag now reads **Internal contact**.
- **Conversation list and status in the Inbox.** They exist today; the mock-up
  shows only what is new.
