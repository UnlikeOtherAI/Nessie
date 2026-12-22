# Agent chat cards

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- **An interactive card is one system, and its press is claimed once.** Every
  agent that can talk can post a card (`card_post`, default-on) whose buttons a
  person presses; `AgentCard` is the authority and the message carries only its
  id, because a press must be claimed by a conditional UPDATE carrying the
  decision (`status = 'open'`) rather than a JSON mutation, and whether a given
  viewer may press is a per-viewer server decision. The body is a **closed block
  vocabulary** (`text`, `fields`, `image`, `link`, `input`, `choice`, `secret`, `chips`, `details`,
  `diagram`) plus up to
  four actions, so a ticket, an email overview and a form share one renderer — a
  `kind` per integration is the eighth look-alike Rule zero names, and the seven
  existing metadata cards are exactly why. The press writes a real `user`
  message stamped `agentCardResponse`, which is what puts the outcome in the
  chat, in the agent's transcript, and on one *structural* orchestrator path
  that wakes the card's agent (a server-written key, never content matching); a
  resolved card additionally renders its live state beside its message content
  in every later window, so nothing rewrites a message. Waiting on a card
  (`wait: true`) reuses the approval suspend/resume machinery through one shared
  core each — never a second copy of the claim-once discipline — and parks the
  run in `waiting_input`, non-terminal and holding the thread slot. A `secret`
  block's value reaches its typed credential destination inside the press
  transaction — `storeInstanceSecret` for a connector or
  `setSourceCredential` for a dashboard source — and is absent from the row,
  the message, the audit metadata, the realtime payload, the presenter and the
  model: only that it was provided, and where. A third destination,
  `vault_secret`, is the general one — the person's own Secrets, for a
  credential belonging to them rather than to a connector. It is the only
  destination whose write is an external HTTP call and so cannot join the
  press transaction: the vault write happens at resolution and is rolled back
  if the press does not commit, through the one `secret-vault-write.ts` seam
  `POST /api/v1/workflows/secrets` also uses, so the two doors cannot authorise a scope
  differently. The agent supplies the NAME the form arrives pre-filled with,
  and may name one message in the card's own thread to scrub
  (`redactMessageId`) — the half that takes a credential back out of a context
  it already reached. The replacement text is server-computed from the value
  the person typed; the block is `.strict()`, so an agent can neither choose
  the new wording nor edit a message by this route. A fifth, `browser_field`,
  is a password for one page in the agent's browser: only
  `browser_secret_request` writes it (`card_post` refuses it), the press seals
  it into its own row, and the worker enters it by id — see "A password for a
  page" below. Details:
  `AGENTS.md` → "Agent chat cards"; spec:
  `docs/plans/2026-09-01-agent-chat-cards.md`.

## Detail

Moved verbatim out of the former `AGENTS.md` → "Agent chat cards — one card system, not an eighth look-alike".


Every agent that can talk can post an **interactive card** into a conversation
with `card_post`: a ticket or email overview, an image with a caption, a small
form. Buttons along the bottom; a person presses one; the card freezes into a
terminal state retained in the chat **and** in the agent's context. Default-on
for every agent (`safe: false`, no `personalAssistantOnly`, no
`requiresExplicitGrant`) — a card is a better-shaped message, not a wider
permission, and what a card *does* is still gated at the tool called
afterwards. Spec:
[docs/plans/2026-09-01-agent-chat-cards.md](../plans/2026-09-01-agent-chat-cards.md).

- **One authority, one pointer.** `AgentCard` is the row; the assistant message
  carries only `metadata.agentCard = {cardId, schemaVersion}` — the
  `appSetupCard`/`todoRef` discipline, because a press must be claimed by a
  conditional UPDATE (`status = 'open'` in the WHERE), not a JSON mutation, and
  "may this viewer press" is a per-viewer server decision. Every transition —
  press, typed reply, expiry sweep, run-cancel — is that same claim, so two
  presses, a press racing a typed reply, or a press racing the sweep have
  exactly one winner.
- **A card is read as the model meant it, or refused with the place.**
  `readCardPostInput` (`packages/schemas/src/agent-card-post-input.ts`) reads a
  card, or a list inside it, that arrives as its JSON text. Anything else that
  does not fit is refused with its path and reason
  (`card.blocks.0.options.1.description: String must contain at most 200
  character(s)`), never a bare "Invalid input", which left an agent repeating the
  same card. The refusal is a `ToolArgumentsError`, so it never counts toward
  switching `card_post` off for the run. The newsletter tool reads its blocks
  through the same `forgiving-arguments.ts`.
- **A page of web results is deliberately not one of these.** The search card
  (`present: true` on `web_search`) is presentational: nothing is pressed,
  nothing resolves, and every viewer sees the same thing, so it rides in the
  message's own metadata rather than borrowing the press machinery — which
  would have meant relaxing "a card with inputs needs an action" for a card
  nobody acts on. The reasoning is in
[`web-search.md`](web-search.md) → "The search card"; it is the boundary of
this standard, not an exception to it.
- **A doorway into another conversation is not one of these either, and it is
  live.** The conversation card — `metadata.conversationRef`
  (`packages/schemas/src/conversation-ref.ts`, `{schemaVersion, threadId,
  channelId, agentId}`, written **only** by the server, by
  `agent_conversation_start` and `conversation_reference`, never from model
  text) — is presentational for the same reason the search card is: nothing is
  pressed and nothing resolves, so pressing it navigates. It differs from the
  search card in the other direction: it holds **no** state at all. It renders
  whatever `GET /api/v1/agents/threads/:threadId/conversation` says right now, per viewer
  — running, queued, done, failed, or "a conversation you can't see" — because a
  status stored in the metadata would be a snapshot that lies within a minute,
  and because two readers of the same pointer are owed two different answers.
  That is what keeps "a card kind per thing" unnecessary: a pointer plus a
  viewer-scoped read is the shape, not a new `AgentCard` kind. See
  [`reply-threads.md`](reply-threads.md) → "Container threads as conversations".
  `AgentHandoffDoorway` stays separate for now — it points at a DM rather than a
  thread — and folding the two is named in the plan's "Later".
- **The research card is the third presentational pointer, and it is live
  too.** `Message.metadata.researchRunRef = {schemaVersion: 1, runId}`
  (`ResearchRunRefMessageMetadataSchema` in
  `packages/schemas/src/deep-water-message-metadata.ts`, `.strict()`) is written
  **only** by the server, never from a client or model text, and points at one
  DeepWater product run. Like the conversation pointer it holds no state: the
  admin's `ResearchRunCard` renders `GET
  /api/v1/integrations/products/deep-water/research-runs/:runId` for the viewer
  right now — the requester's brief being agreed, the launched research for
  everyone else in the room, or "a research you can't see" on a 404 — and
  refetches on the content-free `integration.run.updated` event the shell
  handles once, so its status, report and actions are never a snapshot. Its
  actions navigate (into the brief, or to the report in Documents), download or
  copy (`ResearchArtifactActions`); none is a press, so none claims one. It is
  not a card kind either. The message's text is the plain topic, its twin for
  search and models, and is not rendered beside the card. An edit is refused
  (`updateMessage` → `409 MESSAGE_IMMUTABLE_RESEARCH_CARD`, through the one
  `isResearchRunRefMessage` predicate the admin shares, so the row offers no
  pencil): a card whose words no longer match the research it shows would lie
  about it. Deleting it stays allowed; the research itself is untouched. The
  DeepWater rules are in [`deepwater.md`](deepwater.md) → "Research briefs —
  the admin".
- **A ticket list is the fourth presentational pointer, and it opens tickets
  where the reader is.** `Message.metadata.taskListPresentation =
  {schemaVersion: 1, taskIds}` (`TaskListPresentationSchema`,
  `packages/schemas/src/task-list-presentation.ts`, `.strict()`, at most 200
  unique ids) is written **only** by `ticket_list` and `ticket_search` when the
  agent passes `present: true` (`postTicketListCard`,
  `worker/src/run/pa-tools/ticket-list-card.ts`), from the rows that call just
  read and in its order — a model never supplies the ids, so a card cannot
  show a ticket the tool did not find. Like the search card it is an ordinary
  assistant message whose `content` is the same list in words; the feed hides
  that text where it draws the card. It holds no ticket fields: the admin's
  `TaskListPresentation` reads each page of ten back through `GET
  /api/v1/tasks?ids=` (at most 50 ids, the ordinary task list's own visibility
  and run-derived disclosure checks), so every row is the ticket as it is now,
  and a ticket the reader may not see has no row — the card counts the missing
  ones rather than implying the list is whole. A row is the board's own
  `TaskLineButton` (the `lines` view's priority signal and title, with no drag
  handle, because nothing in a conversation moves a ticket). Tapping a row —
  or the one-ticket `taskPresentation` card, whose renderer shares the rule —
  opens the board's `TaskDialog` over the conversation through
  `TicketDialogOverChat`, never a navigation to the board: the same fields,
  assignee picker and column under the same `viewerCanEdit`, closed by Back or
  Escape back into the chat. No new grant: an agent that may list tickets may
  show them, and presenting widens nobody's access.
- **A started-work acknowledgement is the fifth presentational pointer.**
  `Message.metadata.ticketWorkStarted = {schemaVersion: 1, workId, taskId}`
  (`TicketWorkStartedSchema`, `packages/schemas/src/ticket-work-thread.ts`,
  `.strict()`) is written **only** by the worker's `ticket-work.started-ack`
  handler, on the agent's own `assistant` message in the conversation of the
  person whose assignment or move started the work
  ([ticket work](ticket-work.md) → "Started-work acknowledgement"). The chat
  surface admits it on an assistant message only, so a person's message cannot
  carry the card. Its `content` is the plain sentence the agent remembers; the
  admin's `TicketWorkStartedCard` replaces it with a "Started work" card that
  holds no ticket fields: the ticket is the board's `TaskLineButton` read
  through `GET /api/v1/tasks?ids=`, opening `TicketDialogOverChat`, and the work's
  status and work-thread link come from `GET /api/v1/tasks/:taskId/work` for the
  record with that `workId`. A viewer who can no longer see the ticket gets no
  row; a read that no longer lists the work shows no status. Mobile shows the
  text.
- **An action may be a same-app doorway.** An action with `href` is an internal
  router path. A plain link with `submits: false` and no `collectsValues` navigates
  without responding, claiming the card, posting an answer or waking its agent.
  The destination performs its ordinary authorization; API submission of that
  link is refused before writes. Permission review uses this navigation-only
  action, leaving the owner's actual Allow decision on the owning page.
  A submitting or value-preserving doorway claims the card before navigation, so a draft cannot remain
  open for a stale second choice. A normal `submits: true` action validates the
  complete form. An `href` may instead set `collectsValues: true` with
  `submits: false`: it stores the present non-secret values without requiring a
  partial form to be complete, and leaves the destination's normal validation
  and action authority unchanged. The destination owns its normal authorization
  check and receives ordinary form values only through in-memory
  router state. An opaque card id in the route lets the destination re-fetch
  the resolved, viewer-scoped values after a reload; no copy enters a URL or
  card metadata. This keeps a mail draft's `Send` response beside `Edit`, which
  opens the canonical Mail composer with the same copy instead of an
  email-shaped second editor.
- **A closed block vocabulary, never a kind per integration.** `AgentCardSpec`
  = `blocks` (`text`, `fields`, `image`, `link`, `input`, `choice`, `secret`, `chips`, `details`,
  `diagram`) + up to four
  `actions`. A ticket, an email overview and a form are arrangements of the
  same parts under `AgentCardMessage`/`AgentCardBlocks`. A `kind:
  'linear_ticket'` is a renderer in waiting and the eighth look-alike Rule zero
  names. An `image` is an attachment id the run can already reach, never a URL.
  Text inputs default to 500 characters; a text or textarea card block alone
  may declare a smaller or larger `maxLength`, bounded at 100,000, so mail copy
  does not silently widen every card field. The press body bounds a string at
  that same 100,000 and nothing between it and the field caps it lower; the
  field's own `maxLength` is what `validateAgentCardSubmission` enforces.
- **A question with listed answers is a `choice`, and its answer has two
  channels.** A `choice` block (`agent-card-choice.ts`) shows two to twelve
  options, `single` or `multiple`, with "type your own answer" unless the agent
  sets `allowOwnAnswer: false`; a `select` input stays a dropdown for one value.
  Its key shares the field namespace, a card with one needs a submitting
  action, it is never inside `details`, and a card with `prepared` buttons may
  not carry one — a chosen answer could never reach the prepared arguments.
  The press carries option values in `values[key]` (a string for `single`, a
  list of distinct values for `multiple`) and the person's own words in
  `ownAnswers[key]`, never in `values`, so what somebody typed is never taken
  for an option. When the action submits, a `single` choice takes exactly one
  of the two and a `multiple` choice either or both, at least one non-empty; a
  choice is always answered, so an agent that wants it optional adds an action
  that does not submit. An own answer where the block refuses one, on a key
  that is not a choice, or a list for any other field is `422
  CARD_INVALID_VALUES` naming the field's label, and an own answer passes the
  same secret interception as an input. Own answers persist on
  `AgentCard.resolutionOwnAnswers` beside `resolutionValues` in the press
  transaction, and the presenter returns them as `resolution.ownAnswers`. The
  response message names the chosen options by label, with an own answer in
  quotation marks after them; the state note later runs read adds each
  option's value in brackets, because that is what an agent acts on, and an
  open card's note lists each question's lettered options so a person's typed
  "B" can be read. A card whose only field is one `single` choice is answered
  by pressing an option; that is a rendering rule of the admin, not a second
  press path — the body is the ordinary one.
- **An operating-plan thumbnail is an inert diagram block.** `diagram` accepts
  bounded nodes and directed edges with type, readiness and evidence, never
  Mermaid source, URLs or callbacks. It is top-level, reuses the team diagram
  renderer and expansion, and retains all evidence in accessible and plaintext
  representations. It changes no setup or card authority. See
  [Agent Designer operating proposals](agent-design-proposals.md).
- **A portrait form uses the card claim before drawing.** The server creates
  the `portrait` block with the styles the person can choose and binds the
  target. The press records the answer and applies the default or queues one
  draw. The card itself reports the outcome. See [Agent portraits](agent-portraits.md#portraits-in-conversations).
- **A card is one message, prose included.** `AgentCardSpec.message` is the
  agent's own covering note — the sentence it would otherwise have typed beside
  the card. It renders above the card's header inside the same bubble, with the
  actions still in the footer, so the words, the detail and the decision arrive
  once and are answered in one place. It leads `renderAgentCardPlainText`, so
  search, push previews and the model's transcript window keep it. The field is
  optional in both directions: a card stored before it existed parses and
  renders exactly as it did. The other half of the rule is in the run: a
  completed run whose final text is empty writes no message at all
  (`delivery.kind: 'silent'`), and a tool that already delivered its turn to
  the conversation (`ToolExecutionResult.deliveredToConversation`, today only
  `card_post`) excuses that silence from the empty-output recovery — which
  would otherwise ask the model for exactly the duplicate paragraph the card
  replaced. Emptiness is the only test: a bare "👍" is a real message, and is
  withheld only by the reaction path, which knows the run reacted.
- **One chat-card treatment does not merge authority.** The universal
  `AgentCardMessage` renderer and the read-only historical Gmail-draft preview
  share `ChatCardShell`'s compact visual surface. The preview remains its own
  owner-gated compatibility read: it does not gain an `AgentCard` row, card
  lifecycle, press handling, or access to card form values merely by sharing
  that presentation primitive.
- **The press is a message.** It writes a real `user` turn stamped
  `metadata.agentCardResponse`, so the outcome is in the chat, is an ordinary
  human turn in the transcript, and wakes the card's agent through one
  *structural* orchestrator path — never content matching, and never a
  judgement. `resolveCardResponseDecisions` (`worker/src/run/orchestrate.ts`)
  reads `AgentCard.responseMessageId`, the column the press transaction writes
  and no client can, and answers with a reply by the card's agent — threaded
  under the card, or in the main chat for a typed answer — before a one-on-one
  judgement, the engagement decision or a channel policy is
  asked. A judgement asked first is free to answer a press with a reaction or
  with nothing — a one-on-one judgement may well read "Allow" as a thank-you —
  and the agent that asked would never hear the answer. The press's realtime announcement is scoped by the destination,
  not by the organisation the presser happens to belong to: it goes out through
  `buildChannelRealtimeScopes`, which returns the channel scope alone for a
  delegated system DM (the Personal Assistant's, or a global agent's home) and
  adds the organisation scope everywhere else — so a card answered inside a
  delegated system DM announces to that channel alone, never to every member
  connected to the organisation feed. The response atomically inherits every
  disclosure-basis scope on the source card message: an entered value can be
  more sensitive than the card copy, never less, and its realtime notice is
  content-free when that basis is non-empty. A resolved card also renders a
  state note beside its message
  content in every later window (`message-cards.ts`, joined by
  `withMessageNotes` exactly where the attachment inventory line goes), so
  nothing ever rewrites a message. Nor may a person: `updateMessage` refuses a
  message carrying `agentCardResponse` (`409
  MESSAGE_IMMUTABLE_CARD_RESPONSE`) and the admin hides the pencil, both
  through the one `isAgentCardResponseMessage` predicate — a "Deny" edited into
  an "Allow" would lie beside the card that is the authority. Deleting stays
  allowed; a tombstone changes nothing on the card.
- **Settled cards in model history.** When a person's run can use `message_history` in its conversation,
  the worker can replace a settled card's generated assistant text with its service, subtitle and message reference.
  The adjacent state note names the card, decision, submitted fields and recorded outcome. Chat replies keep the
  person's words. The stored text still serves search and clients. Reopening the reference checks current access
  to the thread, agent and source message. Native History can reopen a card only when its message has
  no persisted disclosure basis scopes, even if the requester holds every scope. Long cards return a
  `nextCardRef` after secret redaction.
  The [ten-card regression](../../worker/test-harness/settled-card-history.mjs) measures cumulative history text
  with the pinned `cl100k_base` encoder and checks the facts available for recall. It reports the extra input for
  one follow-up that needs the original details, including the second pass over the transcript.
- **A committed press is a success.** The claim, any secret placement, the
  response message and the resume commit in one transaction; everything after
  it only announces the press — the audit events, a scrubbed message's
  `message.updated`, `card.updated` and the response's `message.reply`
  (`agent-card-response-announce.ts`) — and each step is logged, never thrown,
  and never skips the next (the audit writer already swallows its own
  failure). A realtime NOTIFY failure after commit used to answer 500 for a
  card the server had resolved, while the admin refreshed the card only on
  success, so Accept stayed pressable beside "Something went wrong". The route
  answers 200 whenever the transaction committed, and `useRespondToAgentCard`
  refreshes the card and its thread when the press settles, success or not, so
  a pressed card never looks un-pressed.
- **An approved machine needs no second code for an agent.** The server-authored
  `allow_access` action binds an exact `agent_executor_access` continuation.
  Its chat card names the agent, machine and approved permissions, and named
  respondents receive the ordinary alert linking to that message. The ordinary
  card response transaction claims the card, confirms the grant through the same
  executor authority as the route, writes the user response and queues the wake.
  Stale revisions, another respondent and replayed presses apply nothing. This
  direct path never activates a machine revision or approves a standing policy.
  The `review` action below remains the path for changes needing fresh verification.
- **An executor review card holds an id, and every press mints a token.** A
  prepared executor change — an access change (`executor_agent_grant_prepare`
  and the other access-change prepare tools) or a workspace promotion
  (`executor_workspace_promotion_prepare`), both in
  `worker/src/run/pa-tools/executors.ts` — used to come back as a review link
  with `#confirmationToken=` in the fragment. The token is a secret no model
  may see, the secret scanner redacted it from the tool output, and the link
  the Designer posted opened a review that could not confirm. The tool now
  posts a system-authored card — server-written copy, one `review` action
  (`EXECUTOR_REVIEW_CARD_ACTION_KEY`), `respondentUserIds` the preparer alone,
  expiring with the change — through the same `postAgentCard` door `card_post`
  uses (`worker/src/run/pa-tools/agent-card-post.ts`), and the row stores only
  `AgentCard.executorAccessChangeId` or `executorWorkspacePromotionId`. The
  model is told only that a card was posted; no `executor_*` prepare tool puts
  a token in its output.
  - **A press is not an answer.** It resolves nothing, writes no response
    message and wakes nobody (`api/src/services/agent-card-executor-review.ts`):
    it mints a fresh token for the continuation's own actor while the change is
    pending and unexpired (`@nessie/executor-manage` `executor-review-cards.ts`),
    replacing the stored hash, so only the newest token works and the
    prepare-time one — never shown to anyone — is dead. The token travels in
    that press's response alone (`AgentCardRespondResult`, `status: 'open'`),
    and the renderer opens the existing `ExecutorAccessChangeDialog` or
    `ExecutorPromotionDialog` in place with it held in component state: never
    the row, the message, realtime, an address or a model's context. Resolving
    the card on the press made it one-shot — a review closed without
    confirming, a reload, a lost response or another device left a resolved
    card beside a pending change no screen could confirm. Now the same person
    just presses again.
  - **The card closes when the change does.** Confirming or rejecting the
    change through any door closes its open cards in that same transaction
    (`closeExecutorReviewCards`: resolved by the actor with the `review` key,
    or cancelled), the card sweep expires it with the change, and a press that
    finds the change already over closes the card to match and answers
    `409 EXECUTOR_ACCESS_CHANGE_STALE`, so a stale card never keeps a live
    button. `closeExecutorReviewCards` returns the cards it closed; once that
    commits, the confirm and reject routes of both kinds of change, and the
    press, publish `card.updated` with each card's new status to its room
    (`announceClosedAgentCards`, logged and never thrown — the one
    announcement every way a card closes uses). Nothing
    published it before, so the preparer's other devices kept a live Review
    button, and the rest of the room an open card, until they reloaded. A press finds a
    change over when the card and its change, which expire at the same
    instant, lapse between the press's two reads of the clock, or when a
    confirm elsewhere commits while the press waits on the change's row. A
    press by anyone else while the change is pending refuses with the
    same code and leaves the card and the token alone. Closing the dialog
    re-reads the card. Confirming itself is untouched — same actor, the token,
    fresh verification where the change needs it. Pinned by
    `api/test/agent-card-executor-review.test.ts`,
    `api/test/executor-workspace-promotion-confirm.test.ts` (a promotion
    confirmed through its route, with fresh verification) and
    `worker/test/db/executor-review-card.test.ts`. No browser suite presses a
    card again after its review is closed.
  - **A standing policy's card is the one composite review.**
    `executor_standing_policy_prepare`
    (`worker/src/run/pa-tools/provisioning-standing-policy.ts`) posts a
    server-written card (`buildStandingPolicyCard`,
    `packages/team-admin/src/standing-policy-card.ts`) through the same door,
    holding only the `executorAccessChangeId` of a `standing_policy` change.
    In plain words: the machines, the host profile and each machine that
    cannot merge (*"This machine cannot merge; tickets will stop at an open
    pull request."*), the board and its start-work columns, who can start
    work (*"Anyone who can edit this board — N people today, and anyone
    added to the project later — can make Claude run commands on these
    machines as you, with your git and coding-agent login."*), the agent and
    its model and that editing it pauses the access, which machines let
    Claude Code run any command unasked, the quiet wake, a mirrored board's
    own events, the tickets waiting to start, who sees it, the limits, that
    merges happen under the author's GitHub identity, what changed since the
    policy it replaces, and the instructions word for word in a closed fold — every punctuation mark
    escaped, so no link, HTML, comment or heading in them can render out of
    sight, and not fenced, because a code block does not wrap and a phone
    would show a sliver of them; refused as too long rather than cut. Its
    one action is the `review` above, so the
    press, the token and the close follow the same rules, and the review
    dialog names the change (`executorChangePresentation`). It is posted
    only on the trigger author's own interactive turn in their own Designer
    or Personal Assistant DM, never in a project room. Pinned by
    `worker/test/db/standing-policy-prepare-tool.test.ts`,
    `packages/team-admin/test/standing-policy-db.test.ts` and
    `packages/team-admin/test/standing-policy-card.test.ts`.
- **A prepared button runs its call.** When the agent already knows every
  argument of what a button means — "Book Friday 14:00" is `room_book` with
  a day, a room and a time — it passes `card_post` `prepared`:
  `{"<actionKey>": {"tool", "arguments"}}`. The calls are stored on
  `AgentCard.preparedActions`, beside the spec and never in it: the spec is
  what every viewer receives, and the arguments can carry more than the card
  shows. They are refused at post time, where the agent can still fix them,
  when they could not make the decision whole: a button that is a doorway
  (`href`), a card with input or secret fields (what the person types could
  never reach the arguments), a card that waits (a parked run is resumed to
  carry on its own work), another `card_post`, or arguments over 16 KB.
  - **The answer's run executes it before asking the model anything.** The
    run whose trigger answered the card (`AgentCard.responseMessageId`) and
    belongs to the card's agent claims the call once on
    `AgentCard.preparedExecution` (`claimPreparedCardCall`,
    `worker/src/run/execute/prepared-card-call.ts`), and the loop enters it
    exactly as it re-enters a crashed batch: the assistant turn that asks for
    it is the agent's own from the post, and the call goes through the same
    authorization, approval gates, effect ledger and tool events as any
    other (`preparedToolCalls`, `worker/src/run/agentic-loop.ts`). The
    model is skipped only when every call returned and Jev is sure (0.9,
    `judgePreparedOutcome` in `packages/runtime/src/run-decisions.ts`) that
    each result shows its operation done, after the same cancel and budget
    checks as any batch; the run then ends marking the answer ✅
    (`preparedCompleted` → `markedDone`). "Returned" is not enough on its
    own: several builtins return a refusal as ordinary output, and taking
    that for success would put ✅ on an action that never happened. A
    refusal, a failure, doubt, or a run with no Jev (a personal subscription
    or a local model) continues into the ordinary loop, where the model reads
    the call as its own and its result, and explains or carries on.
  - **It runs once.** Its call id is stable per card and marked, so the
    tool-effect ledger claims it whatever the tool's category — a workspace
    tool the model calls is not claimed, but one the platform runs without the
    model reading anything must never run twice after a crash
    (`PREPARED_TOOL_CALL_ID_PREFIX`, `tool-effect-ledger.ts`). A restarted
    run, a second run on the same answer, or a run answering several queued
    messages never repeats it; the claiming run, back after a crash, re-enters
    it and the ledger answers from its record.
  - **An approval gate keeps it.** A prepared call whose tool needs approval
    suspends the run like any call; that run records no outcome, so its claim
    stays open, and the run that continues it once the person approves takes
    the claim over (`Run.continuationOfRunId`) and runs the exact prepared
    call. Its arguments are the approved ones, so the approval proof matches
    and the model is not asked to rebuild them. A rejected approval ends the
    run with no continuation, and nothing runs.
  - **Later runs see what happened.** The card's note in the transcript names
    what each prepared button runs and, once pressed, whether the call ran
    and succeeded or the agent took over (`buildAgentCardStateNote`).
  - **A typed answer can take a button, in a one-on-one room.** When the
    message right above a person's top-level message is the room agent's own
    open, unexpired, non-waiting card with prepared buttons, the person may
    answer it, and the card message carries no disclosure restriction (a typed
    answer does not inherit the card's basis the way a press does), the
    one-on-one Jev evaluation also asks which button the words take and
    whether exactly as offered. Both at 0.95 or more
    (`OFFER_ANSWER_MINIMUM_PROBABILITY`) claim the card with the typed
    message as its answer — the same conditional UPDATE a press makes, so a
    press racing the words has one winner — publish `card.updated`, and
    start a reply in the main chat, which then runs the call as above
    (`orchestrate-card-answer.ts`). A changed detail ("Friday, but at
    three"), doubt, or anything else leaves the card open and the message to
    an ordinary run. `resolveCardResponseDecisions` wakes the agent for such
    an answer too, answered in the main chat because the message is top-level.
    This path is for cards no run waits on; a waiting card is answered in
    words by the rule below, which needs no judgement.
- **A typed reply answers a waiting card.** In a conversation whose only
  person is the one talking and whose one agent is the card's
  (`isOneOnOneAgentRoom`, `@nessie/runtime` — the orchestrator's own
  definition), a respondent can type a top-level answer as soon as the
  agent posts a `wait: true` card. The send pins that card and commits the
  person's message and its claim together (`answerWaitingCardInChat`).
  If the agent is still writing the checkpoint, the answer stays on the
  card until the run parks. Both the send and the park then check whether
  that answer can resume the run. If the run was already parked when the
  send found the card, the send resumes it in its own transaction. It is
  structural: nothing reads the message to decide whether it is an answer — in
  that room the waiting agent is the only one it can be for. The card is
  claimed by the press's own conditional UPDATE and the run brought back by
  the press's own resume (`agent-card-claim.ts`: `claimOpenAgentCard`,
  `resumeRunWaitingOnCard`), so a press racing the message has one winner and
  the loser changes nothing; `AgentCard.responseMessageId` is the typed
  message, and `resolvedActionKey` stays null, because no action was taken —
  that pair is the structural mark of a chat answer
  (`isAgentCardChatAnswer`). A card words can answer — choices and plain
  inputs only — closes `resolved` with no values; a card with a `secret`
  block, a sign-in or an executor review closes `cancelled`. Either way the
  presenter returns `chatAnswer` (who, when) and no `resolution`, the run
  resumes, and the state note says which happened in a server-written line —
  "answered in chat", or closed with nothing given — so a model never reads a
  cancelled password card as a password given; a credential typed into the
  chat is still intercepted by the message route. The message is not
  orchestrated as well (`deliverCreatedMessage` stops at `answeredCard`), or
  `resolveCardResponseDecisions` would queue a second reply. It stays an
  ordinary, editable message: it is the person's own words, stamped with no
  `agentCardResponse`, exactly like the prepared typed answer above. A run
  parked inside a reply thread reads its room and, besides, that thread's
  whole exchange, which holds a main-chat message that answered one of its
  cards even after the room window has moved past it (`loadConversation` in
  `worker/src/run/execute/prompt-conversation.ts`), so the continuation sees
  the answer wherever the card is. A ticket's work thread, a card message with a
  disclosure basis (a typed message does not inherit it as a press does), a
  reply inside a thread, and a room with another person or agent keep the old
  behaviour: the message pends behind the parked run. A claim that wins but
  cannot resume its run is undone on its own savepoint, and the message pends.
- **Every card goes through one door.** `postAgentCard`
  (`worker/src/run/pa-tools/agent-card-post.ts`) is the only place the worker
  writes an `AgentCard` row: `card_post`, the executor review card,
  `browser_login_request`'s sign-in card and `browser_secret_request`'s
  password card all post through it, so none can
  exist without its message and its pointer, and each gets the same reply
  bookkeeping, realtime notice and respondents' bell. The sign-in tool used to
  carry its own copy of all five, which is where two copies drift. Those three
  follow the commit and are best-effort, as a press's announcements are: the
  card is durable and answerable by then, so a step that fails is logged and
  the post still answers with the card. Throwing there failed the tool call
  beside a live card, which the model could only take for a post to try
  again. The sign-in card's personal browser grant is written inside the
  card's own transaction by the door's `browserLogin` step, so neither exists
  without the other, and the grant's deadline — which the deployment's
  browser TTL may shorten — is the card's. `card_post` never passes that step,
  so no model-written card can grant browser access. Pinned by
  `worker/test/browser-login-request.test.ts` (no second writer) and
  `worker/test/db/browser-login-card.test.ts` (the card, its grant, the
  requester's bell, the tool result that parks the run on the card, a failed
  grant taking the card with it, and a failed notice or reply bookkeeping
  after the commit leaving the card and its answer standing).
- **Waiting is the approval machinery, reused.** `wait: true` exits the loop
  through `pendingInput` (decided *after* dispatch — the card must exist first),
  checkpoints, and parks the run in `waiting_input`: non-terminal, holding the
  `(agent, thread)` slot exactly like `waiting_approval`. A distinct status
  because that label is user-visible in four admin surfaces and "waiting for
  approval" is the wrong words for a form. Suspend and resume are **one shared
  core each** (`run-suspend.ts`, `run-resume-core.ts`), with the approval paths
  migrated onto them — never a second copy of the claim-once discipline.
- **A secret field's value reaches its credential store and nothing else.** A
  `connector_credential` goes through `storeInstanceSecret` and the exact
  authorization of `POST /api/v1/integrations/mcp/instances/:id/secret`; a
  `dashboard_source_credential` goes through `setSourceCredential` and the
  exact authorization of its dashboard-source route; a `vault_secret` goes
  through `putSecretInVault` and `canManageSecretScope` — the same seam
  `POST /api/v1/workflows/secrets` uses, so `personal` is the presser's own and every wider
  scope stays owner-only and must resolve inside the organisation. A
  `browserbase_connection` uses the same Browserbase probe-and-persist seam as
  Settings: its masked API key is never copied to
  the ordinary vault, chat, audit, card row, presenter, or model. `user`
  scope always binds to the person who pressed the card; `team` and
  `organization` scope mirror the Settings route's owner and tenant checks.
  The connection only supplies Browserbase credentials. It is never an
  implicit per-agent browser grant; the existing explicit grant remains a
  separate owner-side decision for each named agent.
- **A password for a page is the fifth destination, and no model ever holds
  it.** `browser_field` (`{ agentBrowserId, origin }`) is written only by
  `browser_secret_request`, through the card door, from what the worker read
  off the page: the node is an `<input type="password">` according to the DOM
  agent (never its accessibility role), in a same-origin frame of an `https:`
  page, in a browser whose password is the asker's alone — their personal
  session, or the team session only in their private conversation with the
  agent. `card_post` refuses the destination outright
  (`assertCardSecretDestinations`), so a model-authored card can never name an
  origin. The server-written card is titled "Password for `<host>`", holds one
  `secret` block and one `send` action that submits, goes to the requester
  alone, expires in fifteen minutes, and parks the run like the sign-in card —
  but leaves the browser open, so an answer inside its lifetime finds the page
  where it was. The press (`agent-card-browser-field.ts`, called from the
  placement switch before the connector fall-through) checks that the browser
  is still this organisation's live store — a reset one refuses
  `409 CARD_SECRET_REFUSED` with the card left open — and, inside the press
  transaction, seals the value into a `browser_secret_fills` row (AES-256-GCM
  under the deployment ring, purpose `browser.secret-fill`, fifteen minutes).
  `secretOutcomes[key]` is `{ kind: 'browser_field', fillId, origin }`; the
  presenter gives the block `delivery: 'page'` and the host as its
  `destinationLabel`, and every other destination `delivery: 'store'`. The
  continuation learns the value only as a server-written line of the card
  note — "provided for `<origin>`, fill id `<uuid>` — enter it with
  `browser_secret_fill`" — and `browser_secret_fill` types it once, into a
  password field on that origin, by id. Exactly two code paths ever open the
  row, both in `@nessie/browser-cloud` `secure-entry.ts`: the fill's one-time
  claim and the session's scrub. It is deleted when the session it was entered
  into is released, by the card sweep at its deadline when nobody used it, and
  on sight once its session has gone; it is deliberately outside the at-rest
  rotation inventory, which would open it a third way. The browser side is in
  [the personal-browser plan](../plans/2026-10-01-personal-browser-grants-and-shared-profile.md),
  step 6 as built; the design in
  [the finance hand-off chapter](../plans/2026-10-05-finance-agent/handoff-and-secure-entry.md).
- **A plain `input` block is not a credential field, and neither is a
  choice's own answer.** Both are written to the row (`resolutionValues`,
  `resolutionOwnAnswers`), to the response message, to realtime and into the
  agent's next context, so a credential typed into either is refused at the
  press with `SECRET_INTERCEPTED` — the same interception the composer and
  message routes use. An agent that needs a credential uses a `secret` block or
  gets nothing.
- **A scrubbed message says so, and memory forgets with it.** The rewrite sets
  `editedAt` and publishes `message.updated`, because viewers holding the thread
  open would otherwise keep rendering the plaintext, and a silent edit of
  somebody else's words is worse than the leak it fixes. It also deletes the
  `thoughts` rows captured from that message (`forgetMessageThoughts`) — a
  person's message is copied into memory at send time, so rewriting
  `messages.content` alone leaves recall serving the credential straight back.
  Deletion rather than rewriting, because the row carries an embedding of the
  plaintext and there is no way to un-embed a value. Both the save and the
  scrub emit audit events (`secret.created`, `message.redacted`), never a
  value. The rewrite is floored at twelve characters: it replaces every
  occurrence of the submitted string, so a shorter one would be a defacement
  tool rather than a redaction. Both run inside the press
  transaction and are absent from the row, message, audit metadata (key names
  only), realtime payload, presenter and model. `secretOutcomes[key]` keeps
  only the destination kind and its safe id/placement — never a value, ref,
  ciphertext, length or prefix.
- **The service mark is server-resolved.** The agent names a slug; the
  presenter matches it against the app catalogue under the viewer's own store
  floor and returns the cached `/api/v1/integrations/apps/:id/icon` path, else null and
  initials. The model never supplies an icon URL. Rendered by `AppIcon`
  `size="badge"` — not a second icon component.
- **Who may press is the agent's call per card**: `requester` (the default when
  a person asked for the run), `thread`, or named `userIds` — refused at post
  time if they cannot see the channel. Named respondents get the ordinary
  mention bell and push through the shared alert core, which now takes an
  explicit recipient list rather than parsing an `@` out of prose.
- Expiry is agent-set, none by default, swept beside `sweepExpiredApprovals`
  by the same conditional UPDATE a press makes. A card no run waits on just
  freezes, and no message is posted for it: the card and its note are the
  record.
- **An expired waiting card ends its run**, the way an expired approval does.
  In the expiry's own transaction the run parked on the card fails, a notice
  in its thread says the question expired, its task fails and its agent goes
  idle (`endRunWaitingOnExpiredCard`, `api/src/services/agent-card-expiry.ts`);
  after commit the conversation's pending messages drain, so its slot is free
  and a message that pended behind the run is answered. It does not wake the
  agent, and the run's checkpoint stays unconsumed, so the person's next reply
  carries on from it. The sweep also finishes an expired card whose run is
  still parked. Expiry, and cancelling a waiting run (`cancelAgentCardsForRun`
  through the run cancel route), publish `card.updated` through
  `announceClosedAgentCards`, as every other close does.


Structured email cards (inline expansion, fixed selections, desktop reader and
mobile page) follow [connected mailboxes](connected-mailboxes.md). They are
presentational pointers, not action cards or a new press lifecycle.

## Unavailable personal models

The run admission and explicit provider-refusal paths can post a server-authored
model replacement form through `postAgentCard`, with a server-only
`AgentCard.modelReplacement` binding. It uses the ordinary select block and
renderer. Only the subscription owner may confirm; other viewers receive no
personal model options. This is not a prepared tool button: form values go
straight through the shared model-selection validator and live agent edit
authority, because the unavailable model cannot execute its own recovery.
The ordinary press transaction claims the card and changes the model together,
under the same edit lock, with the expected old model, account and credential
generation checked again. Metadata refresh preserves provider-refusal records.

The response queues the normal card-answer run. Its trusted binding selects an
isolated availability probe before ordinary context preparation: a temporary
“Are you alive?” turn, no conversation or tools, and only the actual reply
published by normal completion. The probe itself never becomes a chat message,
checkpoint, memory or saved run goal. It neither replays the failed request nor
moves the agent to another account or billing lane. Failed discovery and empty
replacement lists keep the refresh/reconnect notice. Card select options are
bounded at 200 so live account lists are not silently clipped to twenty.
Verification: [model replacement recovery](../done/2026-09-30-model-replacement-card/verification.md).

Required card inputs use the shared field-error treatment on an attempted
submitting press: each absent field is labelled Required, linked to its control
for assistive technology, and the first receives focus. Numeric zero and an
explicit checkbox false remain answers. Editing clears that field's feedback;
Cancel and non-submitting actions remain available. Server `CARD_INVALID_VALUES`
field keys receive the same linked feedback, while the server retains all type,
choice and authorization validation. Card reads never borrow another card's
presenter while its own request is loading.

## Direct mail-form audit

Canonical mail compose cards use the direct human Send/Cancel contract in
[connected mailboxes](connected-mailboxes.md). Send rejects agent actors and
paired/delegated agent credentials at the service boundary, even when the actor
claims to be a user, before reserving a card or contacting a provider. `agent_card.dismissed` records a
successful Cancel claim in the same transaction, without an answer message or
agent continuation. `agent_card.email_send_requested` records the transaction
that freezes the exact human submission before provider I/O.
`agent_card.email_sent` records the successful card settlement transaction;
Gmail can still be inside its existing undo interval, and its durable provider
send record owns final delivery. These actions identify the card and, for Send,
the provider source. Recipients, subject, body, credentials and typed form values
never enter their audit metadata.

The viewer-specific presenter and browser sign-in contracts live in
`packages/schemas/src/agent-card-presenter.ts`. The authored card module composes
them after its block/status/resolution schemas initialize and preserves the
existing public exports; no runtime import cycle or generic authored-card grant
is introduced. Server-only mail/question projections remain viewer facts.
