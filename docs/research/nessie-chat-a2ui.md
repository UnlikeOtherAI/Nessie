# What Nessie chat needs to display

## Migration status

The authenticated chat feed uses a Nessie A2UI catalogue to select the parts of a message to display. A message surface identifies the thread and message. Nessie components resolve the underlying records and actions for the viewer through their existing presenters. The message keeps its stored text for search and history. Plain text messages need no surface.

The catalogue covers Nessie's chat components and uses a bounded set of Basic components. An entry labelled “Basic” in the inventory below is a proposed mapping. It does not establish support for the entire Basic catalogue, arbitrary third-party components or the same renderer in independent clients. The host still owns the composer, delivery state, navigation and protected dialogs. See [the six retired paths and their replacements](nessie-chat-card-triggers.md#what-changed).

### Message projection cost

On Maxis with Node 24.19.0, a 50-message fixture included ten each of agent forms, document lists, ten-ticket lists, integration results and ten-result searches. After five warm-up pages, the median time to construct a page of surfaces was 1.29 ms across 40 samples. The 95th percentile was 2.50 ms. Resolving the received graphs against their message metadata took 1.33 ms at the median and 2.70 ms at the 95th percentile. The 50 envelopes occupied 24,461 bytes of uncompressed JSON. These local timings exclude database queries, network transfer, viewer-specific presenter requests and rendering.

The worker keeps these graphs out of the model prompt. A per-viewer agent card still needs its authorised presenter. Changing that request pattern would need measurements of presenter latency and a check that revocation still takes effect while a conversation is open.

### Resolve a chat surface

Fetch `GET /api/agent-cards/catalog` on the viewer’s Nessie instance with their normal API credentials. Its `metadata.extensions.nessie_catalogs` maps each catalog ID to its definition. Fetch the upstream Basic definition without credentials. Follow the entry for `nessie.works:agentCard/v1` to read the nested presenter catalog. A component’s `@catalogId` selects its catalog explicitly. Other components use the surface’s `catalogId`.

Resolve `/source` against the enclosing projected message. The paginated thread feed at `GET /api/threads/{threadId}/messages` includes visible `TicketWorkEvent` system rows. The individual message endpoint at `GET /api/threads/{threadId}/messages/{messageId}` excludes system rows. For an agent card, the message holds the card reference and `GET /api/agent-cards/{cardId}` returns the viewer’s permitted presenter.

The nested catalog defines the product components and the shape of bound field values and action events under `$defs.PresenterDataModel` and `$defs.PresenterActionEvent`. Basic controls use the Basic catalog. The client checks every action against the current enabled control, and the server checks permission when applying the response.

### Read an unsupported card as a message

When the iPhone preview or web chat encounters an unsupported card, it can request a text version from `POST /api/threads/{threadId}/messages/{messageId}/card-text` with `{"locale":"en-GB"}`. The client sends the message reference and its language. The server reads the message with the viewer’s current access and selects the permitted model with the lowest estimated cost for the request. Clients display the returned prose beside any supported parts of the same message. When the response contains `{"data":{"text":null}}`, the original message and its available controls stay visible.

New card producers can supply `metadata.cardTextPresentation` with a title, visible lines, and labelled field values. For example, a delivery card can supply the previous date, new date and whether the recipient needs to act. Only include information everyone entitled to read that message may see. An approval or sign-in still goes through its own presenter when the person chooses it.

## Source inventory before migration

The tables below describe the transcript at `1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9` and propose where each part belongs in A2UI v1.0. Source links point to that revision, including readers removed during migration. The mapping targets the authenticated channel feed, DMs, conversations and replies. The last sections cover other transcript surfaces and the surrounding chat UI.

A single message can contribute several entries. For example, an approval, an attachment and a reply count can coexist. Conversely, several tool calls can produce the same visual. Count distinct rendering contracts and meaningful variants, rather than tool names, individual messages or every possible arrangement of blocks.

For the tools, settings and historical readers at the same revision, see [the source audit](nessie-chat-card-triggers.md#source-audit-before-migration).

## How to read the mapping

| Mapping | Meaning for Nessie |
| --- | --- |
| Basic | Compose the named components from the A2UI Basic Catalog. A Nessie adapter supplies labels, scoped data and permitted actions. |
| Custom | Register a Nessie component backed by the named existing presenter or viewer. The payload carries a typed reference or bounded display data. |
| Host | The chat client or native shell owns this UI. It can appear beside an A2UI surface. Agent messages cannot create it or assert its state. |

Negotiate the supported catalogue IDs and select the catalogue when creating the surface. Give each message contribution a stable surface identity across streaming, replay and reload. Update the bound data for the same surface when a run settles. Keep the persisted plain-text twin for search, older clients and model context. Display it once according to the existing renderer's replacement rules. [A2UI catalogues](https://a2ui.org/concepts/catalogs/) · [v1.0 protocol](https://a2ui.org/specification/v1.0-a2ui/) · [Basic components](https://a2ui.org/specification/v1.0-basic-catalog-implementation-guide/)

## Agent-authored card vocabulary

The message holds a card ID. Nessie fetches the presenter for the current viewer. Its status, allowed actions, responses, brand and sign-in state can change after posting. The current schema permits 12 blocks and four footer actions. [Schema](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/packages/schemas/src/agent-card.ts) · [Presenter](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/admin/src/components/features/channels/AgentCardMessage.tsx) · [Block renderer](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/admin/src/components/features/channels/AgentCardBlocks.tsx)

| Existing block or slot | A2UI mapping | Behavior to carry over |
| --- | --- | --- |
| Header, service mark, covering message, title, status, action footer | Basic Card, Column, Row, Icon, Text, Button with custom brand/identity rendering | Covering prose, open/resolved/expired/cancelled, viewer eligibility and answered/closed in chat. Preserve the hidden cancelled-mail case. |
| `text` | Custom Markdown | Retain the existing bounded prose and link policy. |
| `fields` | Basic List of Row and Text | Preserve label/value order. |
| `chips` | Basic Row of Text, with Nessie chip styling | Optional group label and ordered items. |
| `details` | Custom disclosure | Initially folded, one level, with text, fields, chips or link children. |
| `image` | Custom authenticated attachment image | Resolve attachment ID for this viewer, with alt, caption and unavailable state. |
| `link` | Basic Button with reviewed link action | External HTTPS destination. Same-app footer actions use the route framework. |
| `input` | Basic TextField, ChoicePicker, CheckBox, DateTimeInput | Text, multiline, number, single select, checkbox and date. Preserve defaults, required fields, validation, focus and settled display values. |
| `choice` | Basic ChoicePicker with custom quick-answer behavior | Single/multiple selection, optional one-line descriptions and own answer, one-press answer when eligible, stored answer labels. |
| `secret` | Custom secure capture | Open the existing host dialog. Render destination and provided state. Keep values out of surface updates, model data, action events and replay. |
| `diagram` | Custom TeamDiagram | Render typed agent/system/trigger nodes and delegation/read/write/sync/trigger edges. |
| `portrait` | Custom portrait presenter | Preserve available image and selection/actions from the presenter. |
| Browser sign-in, executor review, mail fields, client question | Custom presenter extensions | Use the existing protected flows and typed results. Refresh after a press. |
| Footer press, dismiss, link, collect-and-continue | Basic Button with a typed Nessie action | Preserve primary/secondary/danger, exactly-once claim, partial non-secret values on continuation, navigation-only links and terminal receipts. |

## Persisted channel and conversation messages

The owning dispatcher is [ChannelMessageBody](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/admin/src/components/features/channels/ChannelMessageBody.tsx). [ChannelMessageFeed](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/admin/src/components/features/channels/ChannelMessageFeed.tsx) also has branches that bypass it. Names in the first column identify renderers or metadata at this revision.

| Existing display | A2UI mapping | What the viewer sees or can do |
| --- | --- | --- |
| MessageMarkdown, CollapsibleMessageText | Custom Markdown | Paragraphs, headings, emphasis, lists, GFM tables and task lists, code, links, mentions, attachments and Mermaid diagrams. Keep expandable tables, folded long messages and the role-specific remote-image policy. |
| MessageRefChip, DocumentRefChip, AgentHandoffDoorway, ConversationCard | Custom reference buttons | Resolve the quoted message, document, handoff or conversation in its own context. Keep current identity, access checks and navigation. |
| ApprovalGate | Custom approval presenter | Show the actual pending request, actor, permitted duration, approve/reject or standing grant, loading, failure, retry and resolved receipt. |
| ApprovalGate specializations | Custom per existing approval presenter | Deep CRM, outreach, comms record, client question/reply, editable email or Gmail draft, mailbox send and ticket publication with attachment previews. Preserve review and readiness checks. |
| RestrictedMessageCard | Host disclosure | Withheld placeholder or shareable-source warning with allowed one-message/scope choices. Project visibility for each viewer before creating any surface data. |
| BillingRecoveryNotice, agent failure notice | Host notice | Display the authorized recovery action or localized failure text. |
| VoiceCallMessage | Custom call summary | Full or compacted call, transcript attachment and transcript dialog. Suppress the duplicate attachment pill. |
| MessageUiCards, AgentActivityTimeline | Basic Card, Column, Row, Text and Button with custom timeline | Product/status, title, summary, labeled fields, links and disabled actions. External assistant activity groups into a collapsed timeline. Legacy research launcher opens a prefilled brief at the card's origin. |
| EmbeddedWidget | Custom DashboardWidgetCard | Live stat, status, table, timeseries, bar, donut, gauge and scatter. Resolve embed ID for the viewer. Preserve skeleton, unavailable and empty states. |
| DashboardPresentation | Custom dashboard reference | Open the dashboard presentation in the context of its thread. |
| TaskPresentation, TaskListPresentation | Custom ticket reference/list | Open individual tickets from single or grouped presentations. Keep change labels, pagination, hidden count, original ordering, ticket dialog over chat and plain-text twin. |
| CommsConnectCard, EmailAccountConnectCard, ScopeRequestCard | Custom connection/permission prompt | Render eligible channels, accounts, provider scopes and connection routes. |
| AppSetupCard | Custom setup | Use the existing connection forms and own-app path. Keep credentials in the setup host. |
| AllowedByRuleCard | Custom rule receipt | Show the rule or confirmation-off label, the settings link and expandable operation details. |
| GmailDraftCard, MailSurfaceDoorwayChip / EmailChatCard | Custom mail presenter | Historical read-only Gmail draft, scoped mailbox thread or thread list, message previews and navigation. |
| RunStopContinue, RunRestart | Custom run control | Stop reason, permission to continue from checkpoint or restart, pending and resulting state. |
| AgentCardMessage | Custom viewer-scoped reference with Basic blocks | See the block and footer table above. |
| OutcomeJobMessage, SpecialistTeamMessage | Custom work and team presenters | Resolve job progress/result and specialist collaboration against the live record. |
| WebSearchResultsCard | Basic Card and List with custom source links | Render search query and available result metadata. Keep the prose fallback for clients without cards. |
| TodoProgressCard | Custom progress list | Live to-do state for the referenced work. |
| ResearchRunCard, ResearchNoticeActions | Custom research | Resolve live run, available results, supporting links and notice actions. |
| OutboxRequestCard | Custom outbox | Review the referenced communication and act through the existing outbox controls. |
| TableCard | Custom table reference | Live table, project-only, deleted, unavailable, refusal and loading forms. Preserve feature gating. |
| WorkflowRunCard, WorkflowPreviewCard | Custom workflow | Show recorded run status, failure/recovery or a preview of the proposed workflow. |
| MessageAttachments | Custom attachment pills/viewer | Authenticated image, PDF, text, audio, video and unsupported file. Keep retry, download/export, save to Docs and local preview paths. |
| TicketWorkEventRow | Custom work event | Dedicated system row with event glyph, label and message. |
| AnnouncementConfirmationControl | Host acknowledgment | Recipient confirmation and authorized author/admin status. Keep its reply/edit restrictions. |
| ChannelMessageActions, ReplySummaryBar, broadcast-root link | Host row actions | Copy, edit/save/cancel, delete/confirm, reactions, thought process, reply, participant avatars, latest/unread reply counts and return to originating thread. Respect read-only projections. |


## Feed states and UI supplied by the host

| Owner | Visible states and interactions | Mapping |
| --- | --- | --- |
| ChannelMessageRow | Human, agent, personal assistant/on behalf of a person, system/webhook sender, avatar, presence/status emoji, watch state, timestamp, edited and steering subline | Host identity and message chrome |
| ChannelMessageFeed, FeedDateDivider | Initial skeleton, read failure, no messages, earlier-history load/retry, collapsible dates, deleted placeholder, virtualized history | Host timeline |
| ChannelTransientMessageRows, ChannelLiveStreamTail | Optimistic sending/failed messages and streaming assistant text or placeholder | Host delivery state and custom Markdown |
| ThinkingBubble, AgentLivenessHint, ThoughtProcessDialog | Active agent and tool lines, thinking/loading, pause/stop, liveness hint, thought timeline with tool screenshots, read markers and steering input | Host run state and privileged detail |
| ChannelComposer and workspace overlays | Draft, attachment upload/preview, oversized paste as file, drop target, mentions/invites, emoji, announcements, thread broadcast, voice/dictation and local setup, sending restrictions, target document and streaming/leave confirmation | Host composer and dialogs |
| ChannelWorkspace and ChannelTabPanels | Conversation switcher, messages, files, to-dos, triggers, automations, agents, details/search, info drawers, reply panel, ticket/dashboard overlay, voice call and call failure, Conversations and Browser tool rail/dock/PiP | Host navigation with existing access and layout rules |
| TicketWorkEventRow and GoalControls | System events `woken`, `document_woken`, `stopped`, `reminder_cancelled`. Goal state, blocker, criteria and permitted pause/resume/stop | Custom work presentation and host controls |
| Search, setup and run variants | Related searches and previous/next results; OAuth, own client, API key, no-auth and resource selection; completed/failed workflow run with retry on failure; outcome setup, blocked work, artifacts, save/finish/stop | Bind the existing presenter and refresh the same card |
| IntegrationUiCard | `integration`, `deep_research`, `security_review`, `project_board`; idle, queued, running, needs_setup, completed, failed, warning; activity/result; link or legacy Deep Water launcher | Basic composition or custom activity timeline |
| Server references and compatibility | `uiCards`, `agentCard`, `agentCardResponse`, `workflowRun`, `workflowPreview`, `researchRunRef`, `deepWaterNotice`, `outboxRequestRef`, `ticketWorkEvent`; legacy `card.kind` includes Gmail draft, provider scope requests, comms connection and allowed-by-rule | Dispatch by validated contract. Skip invalid integration entries. Preserve existing fallback/suppression decisions. |

## Other places where someone reads chat

| Entry point | Rendering boundary | Proposed mapping |
| --- | --- | --- |
| FamilyConversation, ThreadInboxCard, ThreadReplyPanel, ProjectedThreadMessage, SupervisedConversationsReader | Shared workspace/feed/body with family composer policy, inbox/reply context or read-only projection. Supervision supplies its own attachment source. | Reuse channel components with the viewer's scoped presenter and the host's permitted actions. |
| MobileAdminWebView and desktop admin shell | Hosted admin UI inside native navigation, export and dictation shells | Share web catalogue support. Negotiate native capabilities at the bridge. |
| macos/Nessie/ChatView.swift | Independent native user text, assistant Markdown, system notice, timestamps, streaming cursor and typing bubble | Basic Text or custom Markdown and host streaming. Keep text fallback on this client. |
| CommsMessageBubble | Customer inbound, team outbound, internal notes, source/translation, customer-deleted, no reply needed, delivery and SMS billing notice | Custom comms message with host delivery state. |
| ConnectedMailConversation and MailConversation | Connected mail and mailbox readers can open from chat; message bodies, participants, attachments and thread controls belong to the mail reader | Custom mail doorway backed by the shared mail reader. |
| SiteAgentChatSurface / SiteAgentChat | Mounted site-agent host or built-in conversation, connection/loading/retry, messages and composer with site-specific rendering restrictions | Host plus scoped message rendering. |
| packages/website-chat/src/widget/render-timeline.ts | Embedded website visitor/team runs grouped by author/name, welcome, system events, typing. Intake supports name, email and consent. | Independent visitor catalogue with Basic text and intake controls. |
| DesignerChat, including NewsletterDesignerChat | Person/designer exchange next to the edited subject, page context, Markdown, sending/failed and credit recovery. Newsletter changes apply to the canvas. | Reuse designer transcript and typed editor operations. |
| BriefConversation | Deep Water planner/agent whole-message Markdown replies, plain-text person messages and events, timed replying indicator, retry/send again, one-tap suggested answers and editable reply composer | Basic Text, custom Markdown and host-authored event/retry rows. |
| BriefWorkspace | Brief identity and change notice, editable pillars and settings, planner analysis and suggested depth, launch/cancel bar, launched run outcome and start-again doorway | Custom scoped brief review opened from the conversation. |
| ExecutorConversation and ExecutorSessionRequests | Computer session message parts and tool labels, answerable approval/question/secret requests, grouped earlier requests, interruption and delivery/refusal | Custom session/request presenters with host authority. |
| T3SessionHistory | Separate projected coding history: user/assistant/reasoning, proposed plan, to-do list, command input/output, file change/diff, system notice, interrupt request/result, error, compaction, handoff, subagent, approval/user-input/secret/link request, unavailable item | Custom read-only history and scoped item detail. Do not turn a projected request into an actionable grant. |

[Channel feed and overlays](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/admin/src/components/features/channels/workspace/ChannelOverlays.tsx) · [Shared message rendering](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/admin/src/components/shared/MessageMarkdown.tsx) · [Session history](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/admin/src/components/features/executors/session/T3SessionHistory.tsx) · [Product ideas and pilot](nessie-chat-interaction-ideas.md)

## Trace a display back to its producer

| Producer | Contract and receiving surface |
| --- | --- |
| [Card post tool](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/agent-card-post.ts), [response service](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/api/src/services/agent-card-response.ts) | Durable card reference, per-viewer presenter and immutable response. The worker builds a separate [model-state note](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/message-cards.ts). |
| [Ticket list](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/ticket-list-card.ts), [dashboard presentation](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/dashboard-presentation.ts) | Tool results identify the work or dashboard. The renderer re-reads scoped records when someone opens chat. |
| [Mail presentation](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/mail-presentation.ts), [outbox request](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/outbox-request-card.ts) | Mail doorway and outbox reference feed separate mail/read and send-review presenters. |
| [Handoff](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/agent-handoff.ts), [conversation start](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/agent-conversation-start.ts), [specialists](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/agent-specialists.ts) | Conversation and specialist work have their own scoped doorways. |
| [Search](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/web-search-card.ts), [research messages](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/control/deepwater-messages.ts) | A search page can be paged or refined in place. A research reference resolves the current run and notice actions. |
| [Workflow authoring](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/workflow-authoring.ts), [workflow events](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/control/workflow-run-events.ts), [ticket work records](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/packages/executor-manage/src/ticket-work-records.ts) | Preview, terminal run and system event are different transcript entries. |
| [App setup](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/pa-tools/app-setup.ts), [approval cards](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/packages/team-admin/src/approval-card.ts) | Show configured setup/recovery or the approval authorized for the reader. A card press revalidates current state on the server. |
| [External chat turn](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/worker/src/run/external-chat-turn.ts), [handoff builders](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9/api/src/routes/integrations/handoff-builders.ts) | Validate integration cards individually and preserve activity versus result treatment. |

## Discovery record

Each round used fresh Luna and Terra readers on the same source revision. After the first round, each pair received the accumulated catalogue and looked for omissions. A new entry meant a reachable display contract or materially different interaction. Another producer of the same view, wording changes and downstream destination pages did not add entries.

| Round | Additions carried into the next pass |
| --- | --- |
| 1 | Main row/body dispatch, integration variants, card references, streaming and optimistic rows, and alternate-host candidates. |
| 2 | Separate Comms, website visitor, native macOS and Deep Water brief transcripts. The cross-check also resolved shared family/supervision hosts, designer, mail and coding-session readers. |
| 3 | Deep Water person versus planner formatting, reply timing and retry. |
| 4 | One-tap planner answers, editable reply, and the adjacent brief review/launch workspace. |
| 5 | Both readers returned zero new items. Luna checked the previously changing research boundary. Terra cross-checked producers, previews, references and external integrations. |

This is source-level convergence for the named revision. Live provider data, individual records and every combination of blocks were outside the enumeration. Compatibility or runtime parity on a particular device still requires exercising that device.
