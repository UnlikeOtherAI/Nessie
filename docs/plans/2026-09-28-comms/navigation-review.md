# Navigation and user-work review

Reviewed 28 September 2026 following the user's direction to remove navigation that explains the planning prompt instead of supporting real work.
The baseline is the plan merged in PR #873 and its first interactive sketch.
This review changes the proposed interface; it does not claim the Clients product has shipped.

## Implementation direction after review

The user subsequently requested implementation through parallel Sol agents and made the desktop structure explicit: resemble Respond.io closely while keeping the section menu in the same first column after the global rail as Channels, Admin and Projects.
That direction supersedes this review's recommendation to collapse the menu when customer context opens. Keep the shared section menu persistent; use a context overlay or nested screen when all columns cannot fit.
Inbox ownership and saved views belong in its contextual menu children; the queue owns search, sort and state/account filters. The historical review findings below remain the record of the earlier proposal, with the [interface](interface.md) and [implementation record](implementation.md) controlling current delivery.

## Audit findings and decisions

| Finding in the first draft | Why it fails a person at work | Revised decision |
| --- | --- | --- |
| Nine menu items grouped under Work, Improve and Manage | Turns requested subsystems into a navigation taxonomy, with everyday and rare actions competing | Inbox, Customers, Broadcasts, Mailboxes and Reports; one footer Settings doorway |
| Separate Knowledge and Automations applications inside Clients | Repeats existing Docs, Agent Designer and workflow homes | Saved replies in the composer, Sources on a reply, guide updates on a staff answer; setup reuses existing controls |
| Integration cards display Respond audit status and planned Nessie capabilities | Staff are made to read our migration/implementation notes to connect an account | Account state and concrete recovery actions only; complete catalog stays in research/delivery docs |
| CRM authority and Change CRM mode foregrounded on customer pages | Configuration of the entire data system interrupts editing one customer's details | Administrator setup under Connected apps; a discreet source/edit link when useful |
| Customer context hides the desktop queue while keeping the wide menu | Removes the next piece of work to preserve setup navigation | Collapse menu first, preserve queue and reader, adapt context at smaller widths |
| Large agent explanation card between message and composer | Repeats the brief and pushes the reply controls away | Compact agent status plus Take over; sources and run detail on demand |
| Mine, Collaborating and Team work mixed in one selector | Mixes assignment, subscriptions and a different page type | Ownership views separate from state/account/team filters; Workload is a supervisor action |
| Report bars restate overlapping queue counts | Adds another page without supporting a different decision | Trends and comparisons with definitions and exact drill-through; queue counts stay in Inbox |
| Better-developed setup screens than New message, attachments or follow-up | Demonstrates the architecture while staff still cannot finish basic communication | Prove core message, media, handoff, follow-up and next-conversation journeys first |
| Buttons explain where a future feature would open | A click performs no useful user action and creates false confidence in the prototype | Real local prototype transitions for the demonstrated jobs; unimplemented external integration actions are not presented as working controls |
| Draft stored globally across conversations/modes | Navigation or live rerenders can lose text or carry a note into an external reply | Draft keys include conversation, mode and outbound identity; verify restoration and isolation |

## Product copy rules

Use the words a person needs to decide what to do. Engineering detail remains available in this plan and in scoped technical diagnostics.

| Avoid in ordinary staff screens | Use at the relevant moment |
| --- | --- |
| Automatic within policy | Reply automatically in setup; Auto replies on in the conversation |
| Record authority / native customer projection | Customer details; Open in HubSpot where relevant |
| Reply guidance and snippets retrieval | Saved replies |
| Evidence-backed learning pipeline | Suggest guide update on an answer; a normal document revision |
| Observation connector exists / shared ingestion planned | An available mailbox or a specific unsupported action; no roadmap tile |
| Source basis / disclosure lineage | Sources; a clear access explanation only when access blocks the action |
| Agent orchestration activity | Alex is replying; Waiting for Maya; Open ticket |
| This uses the existing platform, not another editor | Open the actual shared editor with the right document and Back destination |

This is not a vocabulary blacklist enforced by code. Meaning and usefulness are reviewed in context.
Technical configuration may need precise terminology, but it belongs at the depth and role where somebody can act on it.
Do not replace every label with a long natural-language explanation; concise conventional controls usually communicate better.

## Navigation contract

- Inbox is the default; returning to Clients restores the last useful view and draft.
- Mailboxes remains permanently discoverable, preserving the original mailbox reachability requirement.
- Search and New message are reachable from Inbox without entering setup.
- A conversation exposes Reply, Internal note, Assign, Follow up and Resolve; agent takeover is beside the current response owner.
- Saved replies and provider templates are distinct actions with the correct source and account.
- Customers provides contact details and open work; customers are not another task queue.
- Reports serves service/campaign investigation rather than duplicating the Inbox landing page.
- Settings contains channel connection and routing work for entitled editors; global account, document and agent management remain canonical.
- Every moved capability retains an explicit home and at least one task-local doorway. Simplification is not hiding features.

## Task-based acceptance

Use fictional but representative POS/support scenarios, not just generic appointment examples.
Test with staff after implementation; this review and a prototype are not a substitute for observed usability.

1. Find a customer's earlier printer issue, answer on the correct WhatsApp number, attach the needed image and continue to the next waiting conversation.
2. Start a new permitted message, select/link the customer, choose the account and handle a provider template requirement without visiting unrelated settings.
3. Take over from the agent, write a private note, hand off, schedule a follow-up and confirm which person is responsible.
4. Move between two conversations, Reply and Internal note, Sources, customer context and queue filters; every draft returns to the correct audience and mode.
5. Use a saved reply, inspect an agent's source and propose a correction to the same maintained document without creating a separate learning inbox.
6. On desktop, inspect customer details while still seeing the work list and reader. On phone, Back returns to the same selection and text.
7. A manager investigates slower replies over time, drills into the exact matching conversations and changes staffing without confusing an overlapping snapshot count for a trend.
8. Connect or repair a supported account with a concrete next action; no staff screen displays Respond research notes, future connector claims or architecture narration.

## Independent review record

Only sanitized planning documents were supplied; raw customer conversations, credentials and account exports were excluded.
These are independent critiques of proposal text, not source-code tests or evidence that the proposed Clients features work.

| Reviewer | Verified execution | Input and result |
| --- | --- | --- |
| Claude Opus 5.5 | Fresh Claude Code session connected to the running ChatterBox through its documented Windows MAILBOX transport | Read all seven revised-plan files, posted its critique to the dedicated review board, acknowledged completion and exited successfully. Six high-priority findings and four improvements. |
| Kimi k3 | Installed kimix CLI executed on the Mac in a bounded read-only review directory | Read the seven-document prompt snapshot and produced eight findings; process exited successfully. Endorsed the five-destination menu plus Settings. |
| Claude Fable 5.1 | Separate direct Claude session connected through the same ChatterBox review board | Read seven plan files, posted ten findings and acknowledged completion. Actual model identity was verified as `claude-fable-5-1`. |

Opus and Kimi examined the self-audited revision before the corrections below; neither is claimed as approval of the final edited snapshot.
Fable started directly before the user's later suggestion to have Opus delegate it. No duplicate delegation was run.
Its reads occurred while corrections were being edited, from 12:37:35.758 to 12:37:52.186 UTC; the exact seven consumed file contents and SHA-256 manifest were preserved separately.
Fable therefore reviewed a recorded intermediate revision, not the final snapshot. Its findings received the same explicit disposition below.
The first failed Claude invocation was corrected before a model ran: the variadic MCP-config option needed a `--` separator before the prompt.

### Findings and dispositions

The issues identify defects in the proposal or prototype, not observed failures in a shipped Clients product.
Completing these planning corrections does not waive the implementation acceptance scenarios in Delivery.

| Finding and issue | Disposition in this revision |
| --- | --- |
| [Navigation and copy #876](https://github.com/UnlikeOtherAI/Nessie/issues/876) | Five user-job destinations plus Settings; Mine/Unassigned/All are ownership views, Following is a subscription filter. Remove planning prose from staff screens. |
| [Desktop context #877](https://github.com/UnlikeOtherAI/Nessie/issues/877) | Collapse section menu before queue; preserve the reader and draft while opening customer context. |
| [Core journeys and drafts #878](https://github.com/UnlikeOtherAI/Nessie/issues/878) | Search, New message, attachments, handoff, follow-up, Resolve/next and isolated reply/note drafts take priority over setup demonstrations. |
| [Reports #879](https://github.com/UnlikeOtherAI/Nessie/issues/879) | Defined comparisons and exact drill-through replace charts of overlapping Inbox counts. |
| [Shared-mail send paths #881](https://github.com/UnlikeOtherAI/Nessie/issues/881) | Enrolled mail remains reachable through Mailboxes; sends enter Clients and every server path obeys its dispatch fence. External-client sends are reconciled within actual provider coverage. |
| [Stable conversations and split routing #882](https://github.com/UnlikeOtherAI/Nessie/issues/882) | Conversation equals topic with a stable route. Ambiguity uses one monitored intake conversation, one obligation per message and explicit routing before automatic substantive replies. |
| [Responder precedence #883](https://github.com/UnlikeOtherAI/Nessie/issues/883) | One effective responder; human ownership wins; explicit Resume auto replies revalidates authority and context. |
| [Account cutover #884](https://github.com/UnlikeOtherAI/Nessie/issues/884) | Each sending account passes its required campaign parity before moving, not merely before final retirement. |
| [Pilot prerequisites #885](https://github.com/UnlikeOtherAI/Nessie/issues/885) | Real human and agent CRM paths, usable unlinked sender state and explicit project/board/report audience precede the operational pilot. |
| [CRM scope #886](https://github.com/UnlikeOtherAI/Nessie/issues/886) | One complete-profile authority per existing UOA organisation/team pair; preserve compound tenancy. Decline the suggestion to move authority to organisation-only scope. |
| [Verified customer link #887](https://github.com/UnlikeOtherAI/Nessie/issues/887) | Verify the exact customer-record/endpoint binding before disclosing private CRM or ticket facts; recheck at dispatch. |
| [Intake coverage #888](https://github.com/UnlikeOtherAI/Nessie/issues/888) | Named monitor, coverage and entitled notifications for unassigned work; existing preferences and native push apply. |
| [Closing parity #889](https://github.com/UnlikeOtherAI/Nessie/issues/889) | Explicit keep/change/drop verdict for idle closure, categories, summaries and collaboration; kept behavior receives implementation and tests. |
| [Calls and history #890](https://github.com/UnlikeOtherAI/Nessie/issues/890) | Establish actual call usage and live/fallback/history treatment before retirement; do not infer usage from a visible call control. |
| [Campaign replies #891](https://github.com/UnlikeOtherAI/Nessie/issues/891) | Exact provider references select a customer/account/campaign conversation; ambiguous messages need routing. No timing or keyword guess creates authority. |
| [CRM switching #892](https://github.com/UnlikeOtherAI/Nessie/issues/892) | Both modes are available at setup; populated-scope switching remains unavailable until its mapping, reconciliation and rollback gate ships. |
| [Operational pilot and dual running #894](https://github.com/UnlikeOtherAI/Nessie/issues/894) | Pilot means the first Phase 6 account cutover. Name staff, campaign dependencies, each sending system, legacy history limits and exit/rollback criteria. |
| [Automatic-sender eligibility #895](https://github.com/UnlikeOtherAI/Nessie/issues/895) | Validated transport flags and bounded send budgets prevent reply loops; model judgment determines meaning. No reply needed creates no response obligation. Reject sender-name or keyword intent heuristics. |
| [States and follow-up #896](https://github.com/UnlikeOtherAI/Nessie/issues/896) | One state/obligation table; Waiting on customer is explicit. Follow up is an internal reminder; scheduled customer sends and Task deadlines retain their separate contracts. |
| [CRM display projection #897](https://github.com/UnlikeOtherAI/Nessie/issues/897) | Minimal read-only, entitlement-aware display projection supports queue/search/lifecycle criteria without becoming a second profile authority or stale-access loophole. |
| [Correcting prior answers #898](https://github.com/UnlikeOtherAI/Nessie/issues/898) | Retain source-version links on agent answers; Affected conversations opens a filtered Inbox from the existing document revision, with normal human correction actions. |

Fable's remaining findings extend the existing issues rather than duplicating them: agent escalation maps to #883; verification evidence and person/company scope to #887; selected-mode versus both-mode release gates to #885; reopening, absence and cross-team handoff to #888; missing route/parent declarations to #876.
Agent-handled conversations use All and explicit assignee filters, not another permanent destination. Needs routing remains a normal durable conversation, not a second queue entity.
CRM write permission alone does not grant verification authority. Imported associations require evidence review; ordinary endpoint control cannot unlock every company record.
Both CRM modes must pass the product release gate independently; this workspace's pilot and retirement depend on its chosen mode.

### Prototype verification

The revised local-only sketch exercises conversation search, New message, assignment, takeover, Reply/Internal note, saved replies, attachments, follow-up, Resolve/next and report drill-through with fictional support data.
Headless Playwright verifies independent drafts through navigation, customer context and source inspection; wide desktop keeps queue and reader visible, and phone Back restores the conversation and draft.
Checks cover 1060, 736, 390 and 320-pixel viewports, named controls, runtime errors and horizontal overflow, with screenshots inspected visually.
This establishes prototype behavior only. Provider sends, CRM services, real-time multi-user races, notification delivery and native tab behavior still need the implementation tests in Delivery.

### ChatterBox instructions and tool findings

The current [client guide](https://github.com/UnlikeOtherAI/ChatterBox/blob/6a39aea195ee53ef013965ee3cac7f1a74841780/docs/connecting-clients.md) and [agent guide](https://github.com/UnlikeOtherAI/ChatterBox/blob/6a39aea195ee53ef013965ee3cac7f1a74841780/docs/agent-guide.md) explain the required connection, identity and acknowledgement contracts adequately.
Initial source rediscovery came from stale local checkouts and checking the installed app's actual capabilities; those local changes were left untouched.
Windows uses MAILBOX in the installed build; no unsupported live-delivery gate was overridden.
A bounded Windows Claude `--print` review recipe currently has to be assembled from several guides; [ChatterBox #8](https://github.com/UnlikeOtherAI/ChatterBox/issues/8) requests one complete example, including the prompt separator and completion acknowledgement.
No ChatterBox runtime defect was observed in the successful review.

The kimix help path emitted a missing-rg error on the Mac because its wrapper's guard assumed the executable existed in its noninteractive environment.
[max #1](https://github.com/UnlikeOtherAI/max/issues/1) records that concrete defect. The subsequent bounded Kimi review completed successfully.

Two inherited audit notes were also checked against current upstream source and filed separately: [Nessie #899](https://github.com/UnlikeOtherAI/Nessie/issues/899) covers Gmail's `message.created` events being filtered out by the arrival dispatcher, and [DeepCRM #2](https://github.com/UnlikeOtherAI/deepcrm.live/issues/2) covers its README still claiming no implementation despite the existing service code.
These runtime/documentation fixes remain open alongside ChatterBox #8 and max #1; revising this Clients proposal does not fix them or establish a production incident.
