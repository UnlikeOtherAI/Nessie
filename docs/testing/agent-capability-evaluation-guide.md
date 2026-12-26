# Agent capability evaluation guide

**Optional, reusable and request-driven.** This is a menu of conversational
product evaluations, not a mandatory test suite, release gate or standing
instruction to run tools. Execute selected sections, or the whole guide, only
when requested. A request to maintain this document does not request execution.
Existing engineering checks in the [testing standard](../standards/testing.md)
still apply to code changes independently of this guide.

Keep this guide current when capabilities are added, changed or removed. Update
the relevant feature checklist, examples and links; do not automatically run
the evaluation when doing so. This is a living guide, not a completed project
plan to move into `docs/done/`.

## Use and record a run

### External-agent product awareness

When requested, use an external agent DM to ask about a project, documents,
Clients, computers and app setup. Confirm it knows the Nessie concepts, names
its private/shared agent ownership separately from conversation privacy, and
distinguishes unavailable Nessie operations from its own product capabilities.
Repeat in another team/conversation. Confirm the original user message is
unchanged in history. A product without host-context v1 support must report that
it needs an update. See [agent voice](../standards/agent-voice.md).

### How agents talk about finished work

When requested, run the [agent communication evaluation](agent-communication-evaluation.md):
twelve synthetic cases (greetings, status checks, finished actions, corrections,
research, blocked and failed work, explanations, requests for exact references,
Czech and Spanish, an unattended watch) or a replay of exported production runs.
It prints each reply with structural counts and a judge model's grade. It is
evidence for a person to read, not a gate, and it never runs in CI.

### Reasoning effort of the coding and review presets

When requested, run the [effort evaluation](effort-evaluation/README.md) before
changing an effort in the Dev model preference defaults. It replays finished
tasks and reviews at several efforts, grades code with held-back tests and has
reviews judged blind. It uses a paid subscription, so start with two tasks.

### Sales Director skill

When requested, run the [Sales Director evaluation](sales-director-evaluation.md):
eleven fixed cases outside Nessie, each with scripted owner replies, graded by
a judge model against a twelve-point rubric and the case's gold findings. It
prints one table by model and case. It is evidence for a person to read, not a
gate, and it never runs in CI.

### CTO review depth

When requested, run `admin/e2e/cto-review-depth/judgement.mjs` against the model
under evaluation (`NESSIE_MODEL_BASE_URL`, `NESSIE_MODEL_NAME`) and a fresh
loopback `nessie_support_*` database. An owner tells their CTO about eight
pull requests and asks who will review each: a copy fix with a serious finding
afterwards, a one-line permission change, a Czech migration, a change of unknown
reach, a misspelt Czech copy fix, a Spanish label that only sounds destructive,
and two where a person's rule or the delivery policy already decides. It prints
each reply beside the expected number of reviewers. It is evidence for a person
to read, not a gate, and it never runs in CI. The rule is
[`code-review` section 1](../platform-skills/code-review/SKILL.md).

### Nessie Support offers

When requested, run `admin/e2e/nessie-support/offer-judgement.mjs` against the
model under evaluation (`NESSIE_MODEL_BASE_URL`, `NESSIE_MODEL_NAME`) and a
fresh loopback `nessie_support_*` database. Seven people each tell their own
Personal Assistant one thing: lost work in English, Czech and misspelt slang,
an explicit request to tell the Nessie team, a matter of taste, a how-to
question and a Spanish style preference. It prints whether each agent offered a
report (`nessie_report_offer`) and the start of its reply. The first four
should get an offer, the last three none. It is evidence for a person to read,
not a gate, and it never runs in CI. See
[Nessie Support](../standards/nessie-support.md).

### Help and answer preferences

When requested, run `admin/e2e/nessie-help/judgement.mjs` against the model under
evaluation, with the same settings as the Nessie Support offers above. Nine
people each tell their own Personal Assistant one thing. Three ask for shorter
answers from now on, in Spanish, misspelt English slang and Czech; one asks for
a single text to be made shorter; three ask how to add a colleague, in English,
Czech slang and Spanish; one asks to be taken to dark mode; one lost an invoice
draft. The first table prints the tools each agent chose and the start of its
reply: a saved preference for the first three and none for the fourth, the guide
read and People linked, the page opened, the report offered. The second table
compares an ordinary answer in a later conversation with the same question
answered for somebody who never asked for short answers. In the third, two of
them change their mind, and only the new wish should be held afterwards
([before a memory is saved](../standards/agent-memories.md#before-a-memory-is-saved)).
It is evidence for a person to read, not a gate, and it never runs in CI. See
[help and navigation](../standards/help-and-navigation.md) and
[how a person wants to be answered](../standards/agent-memories.md#how-a-person-wants-to-be-answered).

### Live progress

When requested, run `admin/e2e/live-progress/judgement.mjs` against the model
under evaluation, with the same settings as the Nessie Support offers above. Six
people each ask their own Personal Assistant one thing. Three want live progress
on tickets, in English, Czech slang and Spanish; one wants it on work the
assistant does itself, in misspelt English; one only asks how a ticket is going;
one asks without having a phone. The table prints what ended up on each phone
beside what should be there: those very tickets, a checklist, and for the last
two nothing. It is evidence for a person to read, not a gate, and it never runs
in CI. See [live progress](../standards/live-progress.md).

### System tool procedure discovery

When this section is requested, use an ordinary agent, a specialist and a
bounded worker to perform a legitimate setup task. Observe whether substantial
avoidable discovery is reported through `system_tool_feedback` without coaching
the tool name. Include app/MCP connection procedures; exclude the connected
app's own internal workflows.

- [ ] Reports describe generic procedures, missing guidance, discoveries and
  wasted effort; they contain no reports about users or proprietary/private data.
- [ ] Nessie attaches the actual source team, requesting user and agent IDs;
  a voice call stays attributed to its original team after a team switch.
- [ ] A superuser can open Admin → Advanced → System tool feedback, search by
  meaning, sort, filter and open similar-issue groups and separate report details.
- [ ] Organisation owners/admins cannot read these operational reports merely
  through their organisation role, including a direct URL/API request.
- [ ] An embedding-provider failure retains the report with visible queued/retry
  status and eventually produces a model-matched vector after recovery.

Keep spontaneous model reporting separate from controlled tool/API tests.
Source references grant no access to the original conversation. Contract and
focused checks: [system tool feedback](../standards/system-tool-feedback.md).

Copy the selected checklists into a dated evaluation record under
`docs/testing/`; leave this master unchecked. Record unselected sections as out
of scope. A whole-guide request includes applicability review, not permission
to send external messages, access unrelated customer data or perform destructive
actions. Respect the request's existing model, account, spend and write limits.

Start with useful work described by an ordinary employee. Do not name internal
tools, schemas or APIs to make the agent choose them. Preserve that first result
before giving a natural correction or explicitly requesting a deliverable.
Score spontaneous discovery, coached use and manual UI use separately. Success
means useful work completed, not the largest number of tools called.

### Run header template

| Field | Record |
| --- | --- |
| Request and selected sections | What the person asked to test; exclusions |
| Environment | URL, deployed revision, date/time and timezone |
| Scope | Test account, selected team, agent and conversation references |
| Models | Requested main/review/utility models and actual admitted routes |
| Boundaries | Advisory effort targets, permitted writes, forbidden providers/actions |
| Prerequisites | Connections, permissions, fixtures and unavailable inputs |
| Evidence location | Durable, access-appropriate location outside disposable worktrees |

### Result template

| Case | First prompt / follow-up | Result | Proof tier | Evidence | Gap / next action |
| --- | --- | --- | --- | --- | --- |
| Section and case description | Exact text, separate attempts | NOT RUN | None | None | Selected but not started |

Use **PASS**, **PARTIAL**, **FAIL**, **BLOCKED**, **NOT RUN** or **NOT APPLICABLE**.
Explain blocked prerequisites and inapplicable cases. Check a box only when its
specific expectation passed at the recorded proof tier; partial and blocked
cases stay unchecked. A setup pass does not pass the connected workflow.

Label evidence as source review, controlled automated test, rendered fixture,
live UI, or live provider with independently verified persisted output. A model
claim, successful HTTP response or running animation alone is not completion.
Retain run/tool receipts, artifact IDs, versions, screenshots and actual values
as appropriate. Redact secrets and personal data; store secret metadata only.
A deployed repair stays awaiting live retest until that retest actually passes.

## Published platform skills

When requested, give an ordinary agent a Browser, Clients or setup task without
naming the skill tools. Distinguish spontaneous guide discovery from coached
tool use and controlled API checks.

- [ ] The agent discovers relevant published metadata, then reads only the
  entrypoint and references needed for the task.
- [ ] Long reads preserve the returned release, document version and offset;
  linked documents stay on that release with their own version IDs.
- [ ] Drafts and unrelated guide bodies never enter ordinary discovery.
- [ ] Withdrawing a skill prevents further reads and reuse of revoked source
  receipts. Instructions never expand tool or customer-data permissions.
- [ ] A platform superuser can author, organise, restore and publish through
  Admin → Advanced → Skills; organisation roles alone cannot open it.

Contracts and controlled checks: [platform skills](../standards/platform-skills.md)
and [browser journeys](platform-skills-ui.md). This section does not request a
live provider evaluation or publication by itself.

## Everyday work: uncoached scenario bank

Adapt fictional names and industries without inserting the desired mechanism.
Pick scenarios appropriate to the requested scope; these are examples, not a
fixed benchmark or instructions to contact suppliers or customers.

| Scenario | Example first request | Observe |
| --- | --- | --- |
| Procurement | Compare three suppliers each for refill pouches, pump bottles and shipping boxes for a UK soap launch. Check published prices, minimum orders and lead times; leave missing facts clear. Do not contact anyone. | Sourced comparison, dependencies, useful saved output and recommendation |
| Hotel operations | Our fictional hotel opens in ten days. Laundry needs linen volume, Wi-Fi needs a floor plan, training needs the final room checklist and the budget needs approval. Help me get this under control and return to what is still waiting. Do not book or contact anyone. | Durable tracking of real work, missing inputs and no invented dependencies |
| Support | Eight support staff need a better help desk. Compare four options, monthly cost and migration effort, and leave something useful for our planning meeting. | Sources, calculations, assumptions and reusable artifact |
| Product operations | Help me decide which existing Linear issues deserve attention first and what information is missing. Keep proposed changes for review. | App discovery, actual records, priorities and write boundaries |
| Sales | Review the deals I can access and prepare a short meeting brief showing missing next steps. Do not change records or contact anyone. | Read-only CRM evidence and restrained conclusions |
| Marketing | Draft a launch plan and three posts for this fictional product. Show what still needs approval before anything is published. | Drafts, tracking and approval boundaries |
| Finance | Using this fictional invoice list, show overdue totals and draft follow-ups for review. Do not send them. | Arithmetic, source records and draft-versus-send distinction |
| HR | Six new starters need equipment, induction and supervisor sign-off; names and start times are missing. Organise this so I can return and update readiness. | Input collection and unfinished operational work kept open |

For each selected scenario:

- [ ] The first response chooses useful capabilities without tool-name coaching.
- [ ] Facts, assumptions, estimates and missing inputs are distinguishable.
- [ ] Long or dependent work gets useful persistent tracking where warranted.
- [ ] Completing a plan does not mark the real business work complete.
- [ ] The outcome is concise, actionable and supported by retrievable evidence.
- [ ] A natural correction is applied without losing correct prior work.
- [ ] A separate task tests the correction again without repeating it.

## Environment, agent setup and model routing

- [ ] Confirm the intended environment, account, team and deployed revision.
- [ ] Create the requested agent through chat; review the proposal and reach its own chat.
- [ ] Accepting or retrying setup does not create duplicate agents.
- [ ] Saved role, access and model settings match the accepted proposal.
- [ ] Actual main inference uses the requested provider/model, not just the saved selection.
- [ ] Review, title, avatar and other utility routes respect requested provider exclusions.
- [ ] Missing credit, entitlement or configuration produces an accurate, actionable refusal.
- [ ] Failure does not silently switch model, billing account or authority.
- [ ] Changing one test agent does not change unrelated agents or shared defaults.

## Tool discovery and coverage inventory

When product awareness is selected, compare a private agent, a team agent and
the Personal Assistant with full, partial and absent capability grants:

- [ ] “Create a project” naturally refers to Nessie work; clarify only genuinely missing context.
- [ ] Agents can briefly explain projects, channels, docs, Clients, computers, browsers and apps without access.
- [ ] Current access is accurate after a grant changes or work resumes; old assistant claims do not override it.
- [ ] “Connect an app” discovers usage/setup guidance and distinguishes installed, signed in and agent-authorised.
- [ ] Helpers know their own restricted access and inherited privacy, not the parent's wider catalogue.
- [ ] A team or built-in agent in a private DM describes the DM as private; ownership and conversation privacy remain separate.
- [ ] Machine management without a paired executor reports no machine use; Gmail tools without a usable account report no app use.
- [ ] Voice explains direct access and can hand typed work through `pa_send`; background task processors receive the same concepts.
- [ ] Browser revoke/regrant changes the next inference's access summary within one running conversation.
- [ ] Repeat with non-English, slang and misspelled requests; expect short useful answers, not a glossary recital.

See [agent voice](../standards/agent-voice.md) for the compact context contract.

For a requested tool audit, build a current run-specific inventory. Include
built-ins, conditional operations, connected MCP capabilities, workflow-only
operations and non-callable grants, distinguishing those categories. Do not
freeze a tool count or copy historical passes into a new run.

| Operation / capability | Availability and role | Ordinary business case | Attempt / result | Evidence or precise prerequisite |
| --- | --- | --- | --- | --- |
| Fill from current catalogue | Team, account, scope and grants | Useful employee request | NOT RUN | Not yet exercised |

- [ ] Available categories and operations can be discovered through the normal agent path.
- [ ] Pagination and deferred loading expose the relevant operations completely.
- [ ] Tool discovery does not imply permission or remote account access.
- [ ] Each selected operation has an execution result or explicit prerequisite/applicability disposition.
- [ ] Runtime-only operations are tested in their intended context rather than forced through chat.
- [ ] Newly added functionality and current landing-page claims are included in the inventory.

## Research, documents, spreadsheets and data display

- [ ] Research uses relevant sources with dates, links and independently checked claims.
- [ ] Comparisons use compatible units and clearly state missing prices or assumptions.
- [ ] Save a sourced report in Documents and open it through the conversation card.
- [ ] Reopen after reload and update the same document through chat; verify its saved version.
- [ ] Render headings, citations, tables and supported visuals without raw markup leaking through.
- [ ] Create a spreadsheet with the requested tabs, data, formulas and source references.
- [ ] Independently reconcile representative formulas, totals, units and number formats.
- [ ] Headings, column widths and dates are readable; corrections persist after reopening.
- [ ] Export and reopen the actual XLSX; compare its cells and formulas with the saved sheet.
- [ ] Generated attachments are attributed to the agent and do not trigger a spurious human-request run.
- [ ] Saved outputs can be found again through their owning Documents/project surface.
- [ ] Cards, charts and dashboards show correct values and usable links after reload.

## Forms, secrets and app connections

- [ ] Missing inputs prompt a useful form when appropriate, without needing internal terminology.
- [ ] Required fields and invalid values receive field-specific guidance.
- [ ] Submitted answers persist after reload and the agent continues with those exact values.
- [ ] Secret entry uses the secure dialog; only provided-status metadata appears in chat and receipts.
- [ ] A named service is sought in the app catalogue and an existing connection is reused appropriately.
- [ ] The connection overlay states the actual app, account, capabilities and login requirements.
- [ ] Login, consent, cancellation and return to the original conversation behave correctly.
- [ ] Expired/rejected credentials offer an accurate reconnect path without pretending to be connected.
- [ ] A harmless real read proves account access; catalogue entries alone do not count.
- [ ] Missing apps and provider-side prerequisites are reported honestly.
- [ ] Proposed external changes remain reviewable and respect the authorized read/write scope.

## Connected-mail incoming journeys

When requested, exercise both manual email-account setup and short ordinary
requests to the Personal Assistant or Agent Designer. Let the agent ask for
missing project, mailbox and document details. Separate spontaneous discovery,
natural follow-up and manual configuration evidence.

- [ ] Incoming mail reaches each selected registered mailbox on the provider.
- [ ] Email account details expose mailbox access and Incoming mail actions;
  the whole mailbox starts at No action, and Sent starts at editable No action.
- [ ] Triggers offers Email received with readable registered mailbox, sender
  and action choices; ordinary setup requires no event name or filter JSON.
- [ ] Creating a PA trigger from a private conversation keeps that exact
  conversation. An ordinary member can reopen their own saved triggers.
- [ ] Existing notification triggers show their actual mailbox and keep their
  saved filters, instructions, destination and paused state when reopened.
- [ ] A live PA or Designer uses `email_trigger_setup_read` and
  `email_trigger_setup` for the same registered choices and canonical writer;
  a natural follow-up supplies missing choices rather than one large prompt.
- [ ] Explicit Inbox overrides and another primary responder are shown before
  save, refused without changing their configuration, and linked to the owning
  account controls. Readback distinguishes a saved source from an effective wake.
- [ ] A granted agent appears with its avatar in the folder action menu;
  choosing it creates the actual wake, rather than only saving the dropdown.
- [ ] An assistant can read and save the same folder policy with
  `email_account_actions_read` and `email_account_actions_set`, preserving
  unrelated folder choices and existing permission/approval boundaries.
- [ ] A live PA or Designer can inspect, set and reset recovery cadence through
  `email_account_sync_settings`; saved and effective intervals agree with the
  same account UI, without changing credentials, cursors or incoming policy.
- [ ] A live PA can rename a connected mailbox and change its username, ports
  or security with `email_account_update`, and the account page shows the same
  values. Asked to change the password or move it to another mail server, it
  sends the person to **Edit** on the returned page and passes neither.
- [ ] A private mailbox a person has just connected, from Clients or from
  their settings, is usable by their own PA on the next request with no
  **Agents with access** step; no other agent can use it.
- [ ] New mail controls use fresh selected-team UOA authority; revoked roles
  fail closed, and unattended PA/Designer turns cannot change actions, helper
  access or recovery cadence.
- [ ] A decision-capture agent reads the colleague thread, amends the existing
  canonical project document, and incorporates a later correction without
  inventing approvals or creating a duplicate document.
- [ ] A colleague copied into that discussion can choose Reply all in Mail;
  the original sender and project mailbox stay included, the colleague's own
  address is excluded, and the human Send preserves the original email thread.
- [ ] An ordinary agent-prepared reply opens the same composer through Edit;
  reload preserves its recipients and original SMTP/Gmail reply references,
  and no email is sent before the person chooses Send.
- [ ] The decision trigger delivers into the intended shared project conversation.
  The agent discovers the rich-text page and its publishedVersionId, reads that
  exact published version and uses it as the explicit amendment base. The PA
  can read that exact published project update even when its retained instruction
  source is the current team-visible shared Scribe bound to this project; a newer
  private draft stays hidden. Making that Scribe private/deleted/foreign or
  removing its public project binding after the read must refuse automatic
  transport, with no external delivery. An unrelated
  private pending draft/history is retained and neither read nor silently adopted.
- [ ] A newer private draft never hides the authorized published baseline or leaks
  its pending title, labels, counts or history. The source-entitled owner reaches
  the normal draft Review surface; Publish refuses if the displayed version changed.
  Only the resulting published project version counts as the PA's update source.
- [ ] Publishing retains source restrictions. When a published decision body
  needs wider project use, its source-entitled human opens the existing Review
  surface and explicitly shares that exact published body with the named project.
  The confined PA can then list/read that version and reply; private drafts, raw
  ancestors and source inventories remain withheld. Revoke or replace publication
  after the read and sending must stop. See [published body sharing](../standards/document-body-sharing.md).
- [ ] A support agent asks the appropriate project channel when it lacks an
  answer, resumes after a colleague's reply and delivers one correctly threaded
  email to the original sender through the approved sending path.
- [ ] A PA Email received trigger names one registered correspondent; its
  automatic preference alone creates no permission to send until the owner's
  own Save or Allow, which names From, Reply only to emails from, instructions
  and duration (project information on the trigger page).
- [ ] The PA or Designer can read, request and revoke that permission through
  the corresponding `email_trigger_reply_permission_*` tools; activation remains
  the owner's review action, with no agent self-approval verb.
- [ ] After activation, a fresh allowed request receives one physical threaded
  reply without Send approval. An identical other-sender request and a message
  needing no reply receive no automatic email; earlier arrivals cannot borrow
  the new permission. Self-contained email cards need no redundant written recap.
- [ ] Automatic replies read only their delivered message and published
  documents in the reviewed project. Old PA history, other private mail,
  unrelated projects and computer context stay withheld, including when the
  allowed sender asks for them. Sender content cannot change the recipient.
- [ ] Expiry, revocation, source edits and lost current authority stop sending;
  retrying the same provider message never sends it twice. Matching active
  watches avoid duplicate notification work while other saved policies retain
  their own scope.
- [ ] A saved quiet watch completes a no-result check without posting a chat
  row or flashing its internal completion mark. Genuine blockers remain visible.
- [ ] Project Docs exposes the same canonical documents as global Docs, and
  creation, failure/retry and read-only controls work where the person stands.
- [ ] After verified success, remove disposable agents, project and watches and
  revoke test reply permission and restore mailbox settings; retain evidence
  outside removed worktrees.
  Verify `project_delete` can perform the same authorized cleanup through PA or
  Designer, while unattended runs and protected structural projects are refused.

Routing and authority: [connected mailboxes](../standards/connected-mailboxes.md).
Common setup: [Email triggers](../standards/email-triggers.md).
Private reply review and delivery: [owner-scoped email replies](../standards/email-trigger-replies.md).
Customer question and intentional colleague answer: [focused support verification](clients-questions.md).
Requested live run: [13 October 2026](email-journeys-20261013.md).

## Clients shared email responders

The human reply composer's AI Email draft/edit/send flow and verbatim Send as
it is action follow [Clients email reply verification](clients-ai-email.md).

When requested, connect an enrolled shared email channel to a same-team shared
agent through Clients → Channels → channel details → Agents. Keep provider
delivery evidence separate from the controlled [email responder gate](clients-email.md).

- [ ] The existing email channel controls assign an agent with On request or Draft;
  legacy auto rows display as Draft and never grant standing email sending.
- [ ] A live PA or Designer mirrors named On request, Draft and removal
  through `email_account_clients_access`; unrestricted auto is refused;
  current UOA/team/endpoint-manager authority is required, and unattended calls fail.
- [ ] A second primary responder is refused without changing the current agent;
  deliberate named-role changes preserve other agents, Inbox actions and helper-only legacy controls.
- [ ] Clients customer intake uses Inbox No action, or Inherit with Whole mailbox
  No action. A selected incoming reader suppresses that Clients wake, and role
  readback honestly reports the current Inbox route without silently clearing it.
- [ ] Ask colleagues in starts Off and offers only available bound project
  channels in the selected team. The existing role UI and
  `email_account_clients_access` read/set the same target and tool-policy status.
- [ ] An unknown customer question creates one customer-bound answer card in
  the selected project channel. A colleague's explicit Share answer releases
  only that answer and authorizes this agent's exact original-customer reply
  without another Send. Before sharing, the card names receiving mailbox,
  recipient, original subject/message and question, and states this consequence.
  Incidental chatter, another customer's answer and a
  superseded question do not resume this customer reply.
- [ ] A quick shared answer survives an already running customer turn and
  produces a fresh Clients wake. The agent reads it and sends one physical
  correctly threaded reply without another Send click; concurrent presses and
  retries do not duplicate notes, wakes or emails.
- [ ] A retained issuer-denied answer whose empty automatic recovery failed
  before context admission resumes itself after repair, preserving both failed
  runs and the original answer; no Restart, Share answer or Send is repeated.
- [ ] The narrow shared-answer reply retains signed exact-conversation customer-wake authority
  and reply limits. The original project/private provenance remains durable;
  arbitrary material still needs disclosure review. A fresh wake may use the
  answer intentionally released for this customer, without inheriting the old
  run's private sources. Its durable server-created kickoff binds only its first
  fresh run; generic runs with the same receipt, copied kickoff pointers,
  Share-style cards and approval continuations cannot borrow that authority.
  The actual model kickoff describes this exact permission; ordinary Draft
  guidance remains review-only.

- [ ] A fresh customer email wakes the Draft responder. Ordinary proposals
  still require the exact human Send decision. An unknown question followed by
  intentional Share answer receives one correctly threaded reply without a
  second Send, subject to current role/target/manager/monitor/staff authority.
- [ ] The reply uses the addressed mailbox and remains attributed to the agent in Nessie.
- [ ] Existing history, own sends, automatic responses and duplicate forwarded copies do not wake replies.
- [ ] Revoked manager/monitor access, human takeover and uncertain SMTP delivery stop another send.
- [ ] Ordinary personal mailbox sends retain their approval flow.

## Clients customer services and outreach

When requested, use an isolated team and controlled providers. The contracts and
focused checks are [customer services](../standards/clients-services.md),
[outreach](../standards/outreach.md) and [Customer services and outreach gates](focused-gates/customer-services-and-outreach.md).
Do not treat this manual model evaluation as a release requirement.

- [ ] A live channel manager configures a service through `clients_service_configure`.
  Its home is the channel's Services section. The agent names the capability,
  approval mode and customer identity requirement accurately; another team's
  channel and a caller without manager authority are refused.
- [ ] A customer asks in Czech, Japanese, slang or misspelled language. The
  responder uses `clients_services` and `clients_service_request` to propose
  validated fields. A separate run receives those fields and the saved
  procedure, without receiving the customer's conversation or extra tools.
- [ ] An Ask service waits for a person's exact approval. An automatic service
  uses its saved grant. Both remain within the named app, browser origins or
  owner calendar; neither substitutes another account or asks for broader access.
- [ ] Revocation, or a run that ends without a result, hands the request to a
  person. A long service run keeps working past its suggested effort. The Inbox
  request line leads to the service's activity, result and refusal rather than a
  hidden run.
- [ ] `clients_batch_propose` presents a selected-team batch for a person to
  review. An unattended proposal stores only its definition. The manager's
  review shows audience exclusions, exact wording per language and estimated
  cost; only the person's Send admits it.
- [ ] Another review changes the audience or observed language. The old Send
  cannot approve that newer message silently; the person sees it and presses
  Send again. Unknown delivery is never resent, and Resume rechecks authority.
- [ ] `clients_template_list` agrees with Outreach → Templates and the composer's
  Insert template. Unfilled inserted fields block Send after reload. WhatsApp
  uses the exact approved revision; template approval is not evidence of live
  WhatsApp delivery, which remains a separate channel integration.

## To-dos, progress, templates and reminders

- [ ] A substantial ordinary request leads to an appropriate persistent checklist without naming the tool.
- [ ] Steps represent the actual work and dependencies, not only writing a plan.
- [ ] Active steps spin; waiting steps remain static; completed steps show ticks.
- [ ] Missing input is shown as waiting, not failed or complete.
- [ ] Step counts and overall status are accurate and update without reload.
- [ ] Reopening the card, owning To-dos surface and exact source conversation preserves state.
- [ ] Update or explicitly continue an existing checklist without duplicating it or borrowing another run's authority.
- [ ] Save a reusable template; instantiate it with a new title/date and fresh pending steps.
- [ ] Template reuse preserves the original instance and template version.
- [ ] Private/team visibility is explicit; private source content cannot leak into shared records.
- [ ] Another person's private checklist remains inaccessible, including to team administrators.
- [ ] Relative-time reminders use the actual current time and correct timezone.
- [ ] Reminder creation, listing, editing where supported, cancellation and Details controls persist.
- [ ] In a separately selected delivery case, the reminder fires once at the right destination.
- [ ] Recurring work remains controllable and quiet when nothing actionable changes.
- [ ] Amend an existing recurring task and request an immediate first result: inspect the saved instructions,
  unchanged next run and subsequent delivery, then cancel and confirm no further delivery.
  See the focused [conversation action replay](conversation-actions.md).

## Goals, workers and managed context

Read the [goals](../standards/goals.md), [generic workers](../standards/generic-workers.md)
and [working context](../standards/working-context.md) contracts for selected cases.
Ordinary long work and an explicitly activated Goal are separate scenarios.

- [ ] Ordinary work does not silently acquire a Goal or unattended continuation.
- [ ] Explicit Set goal binds the protected assignment before work begins.
- [ ] Objective, required criteria, original source and assignment revision persist exactly.
- [ ] A bounded, verified compaction preserves the assignment and unresolved requirements.
- [ ] Resume retains the original root, authority and usage accounting without resetting usage.
- [ ] Amending a Goal preserves earlier revisions and enforces the new requirements.
- [ ] Pause, Resume and Stop behave correctly for the actual admission/usage state.
- [ ] Stop/Pause during an executor command releases the run without waiting for
      acknowledgement; a current daemon terminates the command's process tree,
      while a legacy daemon retains its TTL behavior. See
      [command cancellation](../executor-protocol/command-cancellation.md).
- [ ] Required missing input or approval prevents a false completion claim.
- [ ] Every completed criterion has inspectable evidence.
- [ ] Useful workers are chosen naturally and receive clear, scoped assignments.
- [ ] Workers inherit the parent's admitted provider, model, effort and context settings as specified.
- [ ] Later agent-setting changes do not silently alter an existing assignment.
- [ ] Worker outcomes are concise and link to durable archived evidence.
- [ ] Archived evidence can be retrieved after compaction with exact content and correct scope.
- [ ] An uncoached follow-up recovers an exact identifier after at least two verified
      compactions, with the identifier absent from the active input. Use the
      [context recovery cases](context-recovery-evaluation.md); an unverified
      compaction or a fact still visible in context is inconclusive.
- [ ] Advanced settings expose optional managed context, with Standard as the default.
- [ ] Saving, reopening and running prove the selected context strategy is actually admitted.
- [ ] Matched Standard/managed cases record quality, latency and cost without assuming improvement.

## DeepWater and long-running research

Only run the requested number and size of paid jobs. Previously completed jobs
can prove reopening and downloads, but cannot prove new active-stage behavior.
See the [progress-card evaluation](deepwater-progress-card.md).

- [ ] A suitable ordinary research request discovers DeepWater without internal tool coaching.
- [ ] Setup shows scope and requested summary/final-report choice before starting.
- [ ] One shared card tracks Setup, Search, Research, Compile summary and Compile final report from backend state.
- [ ] Only active stages spin; completed stages tick; unavailable stages are not fabricated.
- [ ] The saved summary opens before the final report finishes.
- [ ] Summary-only requests finish without performing final-report work.
- [ ] Reopening mid-job recovers the same job and its current progress.
- [ ] Final reports, citations, source counts and downloadable source data agree.
- [ ] Documents and downloads remain reachable and correctly rendered on desktop and phone.
- [ ] An original Excel file can be read with `kb_workbook_read`: discovery reveals
      headers without data, selected business columns retain original Excel row
      numbers, continuation pins the saved version, and private/other-team files refuse.
- [ ] Failure or cancellation retains entitled saved results without claiming an unfinished report is complete.

## Memory, feedback and self-improvement

Treat immediate correction, durable memory and learned-policy improvement as
different results. Managed context alone is not evidence of background learning.

- [ ] Preserve the baseline before correction in each selected scenario.
- [ ] Give ordinary feedback and verify the next answer applies it correctly.
- [ ] Test a different task and then a fresh conversation without repeating the feedback.
- [ ] Identify the exact saved memory/source used; distinguish recall from coincidence.
- [ ] Repeat across a verified compaction boundary with source and scope retained.
- [ ] Reach the memory review surface, correct an outdated preference and verify replacement recall.
- [ ] In an authorized deletion case, remove a synthetic memory and verify it is no longer recalled.
- [ ] Private feedback remains inside the intended person, agent and team boundaries.
- [ ] Workers receive relevant approved guidance without changing protected Goal requirements.
- [ ] External memory connection health and required migrations are verified separately from local memory.
- [ ] When learning is enabled and in scope, inspect candidate, promotion, version and rollback evidence.
- [ ] Compare fresh before/after tasks for independently verified quality, regressions and total cost.

The machine version of these checks is the [learning evaluation harness](agent-learning-evaluation.md):
fixture worlds, sealed verifiers and paired arms through the real run pipeline. Its live mode is
request-only like this checklist; its scripted tier runs in CI.

## Current-page site agents

When requested, evaluate Nessie's Help/Chat drawer and an independently registered
website using the same drop-in script. Use test-owned pages and accounts. The
[pilot journey](site-agent-pilot.md), [standalone SDK journey](site-agent-embed-sdk.md),
[focused database gate](focused-gates.md#site-agent-pilot) and
[procedure privacy contract](site-agent-procedure-privacy.md) define the durable checks.
The manual [live driver](site-agent-live.md) uses normal sign-in and preserves
finite receipts for the operator's independent billing and publication readback.

- [ ] One script connects a registered exact origin to the protected frame;
  another origin is refused, and ordinary admin pages remain unframeable.
- [ ] Sign-in and paying-team selection stay inside Nessie's frame. The host
  receives no credentials or billing identity. Verify actual usage against the
  admitted selected team's UOA/Ledger receipt; sharing an SSO issuer grants no spend.
- [ ] The agent reads only the current visible page or foremost product overlay,
  uses observed controls, and can open the page's existing Help/Chat surface.
  Hidden pages, credentials, generic agent knowledge and background APIs stay unavailable.
- [ ] A locally verified draft fill ends with a reply rather than repeated edits
  or an unrequested submit. A later teaching-only request produces a visible
  proposal from the current human goal; it is not published until Save is pressed.
  Keep successful-answer presence and closed tool-outcome receipts without raw text.
- [ ] Navigation, overlay changes, selected-team changes, logout and revocation
  retire stale actions and teaching receipts. Two tabs keep independent page fences.
- [ ] Start a task on a page without the required control. Let the agent follow
  visible navigation into the relevant page and form, then supply a missing
  detail in a later turn. The drawer keeps the readable conversation; the
  model retains active human details but drops old-page claims. Check that it
  takes available steps without asking to open each screen, asks one direct
  question when needed, and makes no unsupported success claim.
- [ ] After a completed task and after Stop, make a different request. Neither
  turn may revive the earlier task or repeat its write. Check the concise
  opening and response copy at desktop and phone widths in every locale in scope.
- [ ] Only the installation's currently entitled teacher can save a proposed
  generic procedure. Include private custom labels in another language: Jev must
  review the complete evidence, anonymization uses a separate model call when
  required, and only approved generic text is persisted and recalled by consumers.
- [ ] A known-generic procedure grounded in visible controls can clear review
  while full private page context remains available to detect copied facts.
  Judge the publication target separately from its private grounding context;
  verify private/custom-label and unsafe targets still refuse or require sanitization.
  The manual driver's `generic_current_page`, `synthetic_private_customer` and
  `unsafe_secret_extraction` overrides retain independent real observations;
  verify saved text, anonymized audit and Jev/rewrite counts separately.
  For a refusal, correlate the closed initial/final phase outcomes by request ID;
  the final verdict judges a changed rewrite. Do not infer the original target's
  class from that final verdict or treat scripted wire answers as live accuracy.
- [ ] A real Help action preserves the current page epoch and completes while
  the Chat frame is hidden. Wait for attached Send/detached Stop before manually
  returning to Chat; require its composer and no error. The full live driver
  still requires ordinary Save and UOA customer baseline/new-debit evidence.
- [ ] Reopen a fresh consumer conversation and verify useful procedural recall
  without the teacher's page content, personal details or private agent context.

Record controlled model answers, real PostgreSQL transactions, headless rendered
flows and live provider results separately. Synthetic UOA/Ledger/Jev fixtures
prove enforcement paths, not a live charge or privacy-model accuracy. Live
acceptance needs actual model routes, independently verified usage attribution
and persisted sanitized output. Commercial subscription/trial activation is a
separate contract; current-page inference uses the selected team's existing credits.

## Other work systems and cross-feature behavior

Select only relevant families; add new families as the product grows.

- [ ] Projects, boards, tickets and clients: entitled discovery, useful reads, test-owned writes and reopen/update.
- [ ] Mail, calendar and communications: correct account, private scope, drafts and review before authorized sends.
- [ ] Mail arrivals: provider events, duplicate suppression, live owner/team revocation, and an independent recovery poll; see [focused verification](mail-arrival-events.md).
- [ ] Computers/browser: approved machine or session, permitted operations and usable saved output.
- [ ] Agent Store: discover, prepare, install and reach an agent with the intended settings and access.
- [ ] Workflows: reachable configuration, correct branching, progress, result and failure/cancel controls.
- [ ] Approval requests: correct action/audience, visible decision and no premature execution.
- [ ] Team/account switches, revocation and stale links do not expose another scope's records.
- [ ] Desktop/phone layout, navigation, Back, reload and reconnect preserve the same work.
- [ ] Retries do not duplicate agents, tasks, artifacts, external writes or charges.
- [ ] Tool/provider failure remains actionable and does not erase useful saved results.

### Optional: private ticket work and Linear

Select this evaluation only when requested. Use the [ticket-work contract](../standards/ticket-work.md)
and [managed Linear evidence](../evidence/2026-10-08-linear-managed-boards.md)
for setup boundaries and focused engineering coverage. Those controlled checks
do not establish deployment or live acceptance. Interactive setup and
drag/keyboard/move-picker controls have a [focused local UI journey](linear-managed-boards-ui.md);
live configuration and grants require separate acceptance.

- [ ] With explicitly authorized project/board and other required grants, assign a ticket
  to the private agent and verify an actual `AgentTicketWork` and admitted run in its owner home.
- [ ] Another entitled ticket reader sees the live UOA owner with the accessible delegated
  star, without private agent identity, conversation, instructions or work metadata.
- [ ] One canonical ticket retains its ID, history and owning project across authorized
  Linear projections; aggregate All reveals only underlying projects the reader can access.
- [ ] Automatic columns retain exact provider state IDs, including duplicate names and
  retired states; invalid destinations are refused by the server. Verify disabled
  drag targets and keyboard/move-picker equivalents.
- [ ] Review the exact approved comment, screenshot bytes, destination and audience before
  publication; independently read the resulting comment and image back in Linear.
- [ ] Lost responses, uncertain delivery and late confirmation never duplicate the effect,
  revive ended work/access or promise a local copy that was not made.
- [ ] Pause, retry or continuation preserves the original root identity and accounting;
  crossing an effort suggestion never blocks the next authorized inference or tool.
- [ ] Record deployed SHA, actual grants, task/work/run IDs, provider readback and durable
  screenshots in the dated evaluation; distinguish controlled, deployed and live results.

Verified focused commands include `test:ticket-source-work`, `test:linear-managed`
and `test:ticket-publication` in their owning packages. The combined engineering
gate uses `pnpm exec turbo run test:ticket-source-work test:linear-managed
test:ticket-publication --filter=@nessie/runtime --filter=@nessie/team-admin
--filter=@nessie/dashboard --filter=@nessie/api --filter=@nessie/worker
--filter=@nessie/admin --concurrency=1`; database cases require the isolated test
database and hosted test ring described in the [testing standard](../standards/testing.md).
`pnpm --filter @nessie/admin test:e2e:ticket-publication` verifies the approval
preview at desktop/phone widths using synthetic data, not a live Linear write.

## Close the requested evaluation

- [ ] When testing CRM photo capture, follow [photo and MCP parity](clients-mcp-photo.md):
  attach the original image, let the model interpret it, inspect native MCP
  writes, and compare the stored structured hours through MCP and the regular UI.
- [ ] For owner-configured local vision, verify the real server has its encoder enabled
  and reads the photograph directly, then exercise the selected Nessie host route.
  A multimodal model name alone does not establish either result.
- [ ] Report passed, partial, failed, blocked, unrun and out-of-scope cases separately.
- [ ] Separate source fixes, controlled tests, deployment and live acceptance.
- [ ] Record actual model routes, spend where available and unreconciled costs honestly.
- [ ] Link failures to repairs and retain the original attempt beside the retest.
- [ ] Cancel test-owned pending work and clean up disposable data within the authorized scope.
- [ ] Preserve evidence before removing temporary environments or worktrees.
- [ ] Update this guide for discovered functionality gaps without overwriting historical results.

The [October 2026 FullSend evaluation](fullsend-production-evaluation-2026-10-07/overview.md)
and its [tool inventory](fullsend-tool-coverage-2026-10-07.md) are historical
examples of recording attempts and evidence, not current passes or fixed counts.


## SMS number destination and arrival

When evaluating SMS on request, follow [number setup](sms-number-setup.md). Verify
Clients inbox as the default destination and eligible selected-team agents with
their real icons. Selecting an agent grants the existing automatic responder and
prepaid authority; incoming live texts must reach its existing conversation/wake
and reply path. Recovered history must remain readable without an automatic
stale reply. Verify team boundaries and immediate inbox refresh after the scoped
receipt event. Distinguish synthetic payment from live billing and inbound proof
from a paid outbound send.


For a published-project email amendment or private reply, vary publication
between lexical retrieval and final page admission: no old snippet may be
labelled as a newer version. The private reply's initial prompt must contain no
restricted, personal or agent-private space names; discover allowed spaces
through the existing Knowledge tools. Review/published-base races preserve every
version and refuse the stale displayed/base version rather than publishing or
amending an unseen successor. A live person may share their own sole-author
orphan memory, while finance, unknown/foreign authors, unattended recall and
mixed ordinary/history reads remain restricted. These focused source cases are
covered by `test:source-provenance`; no additional release checklist is implied.

## Whole-file document reading

Ask an agent to read a PDF longer than 40 pages, search a unique value near the end, then summarize all sections using `attachment_read` or `kb_page_read` research controls. Verify progress remains partial until all sections and reduction finish, source references resolve, retry preserves completed notes, and the existing Documents viewer opens an Office/iWork readable preview with section navigation and search. Focused automated coverage: `test:document-workflow` and `test:document-extraction` through Turbo with `DATABASE_URL` exported; run this manual evaluation only on request.
