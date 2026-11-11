# Agent voice, reactions and the working marker

Authoritative standard, moved verbatim out of
the former `CLAUDE.md` so it is read when the work touches this area
rather than loaded into every session. `CLAUDE.md` carries the one-line
summary and points here; **this file is the rule**.


Agents answer like colleagues, not like a system filing a report. The base
system prompt (`worker/src/run/execute/agent-behavior-prompt.ts`, assembled by
`buildModelPrompt` in `prompt.ts`) has two parts, placed apart on purpose.
`AGENT_BEHAVIOR_INSTRUCTIONS` is how to do the work and opens the anchor,
straight after the agent's name. `AGENT_REPLY_INSTRUCTIONS` is how to talk
about it and closes the anchor, after the agent's own documents and every tool
block. It asks for the result first; anything uncertain or unfinished only when
it changes what the person should do; a shape that fits the message; no recital
of steps, checks, tool names, counts or identifiers unless the person asks; and
plain prose in the person's language. It tells the agent that Nessie logs every
tool call and its result with the run, so a reply never has to prove the work,
and it carries three short worked examples of a colleague's answer (a quiet
check, a capability question, a corrected record). Replaying seventeen real runs
on the production model, the abstract rule alone left reply length unchanged;
with the examples, the logging fact and the closing note below, replies were
39% shorter on the same work, and about half as long on research and
correction work asked plainly. The identifier instruction sits inside this section, with one
sentence added: give a name as a link when the person may want to open it.
The reply guidance used to sit in the
middle of the anchor, followed by about 20,000 characters of tool procedure,
while six other paragraphs asked for proof, limitations and unconfirmed items.
Replies took their register from those.

The access line that `withProductAwareness` appends last, just before the model
answers, ends with `PRODUCT_ACCESS_READING_NOTE`: the facts are for planning,
never wording for the person, and the reply is usually a sentence or two
without steps, checks or identifiers. A reply had quoted `support=no` and
`apps use=no` back to a person. The note ends with the exception that keeps
it honest: when the person asked for identifiers, give exactly what they asked
for. Without that clause a replayed brief that asked for record ids and
versions got none.

The completion review (`COMPLETION_QUESTION` in
`packages/runtime/src/run-decisions.ts` and the follow-up review in
`worker/src/run/follow-up-review.ts`) judges whether the work was done from
the observed actions, not from how much the answer recites. A short answer that
gives the outcome is complete; it need not list steps, evidence or identifiers.

All of this is guidance. No code caps a reply's length, and depth stays one
request away. Test a wording change by replaying real runs, not by reading it:
[agent communication evaluation](../testing/agent-communication-evaluation.md).

Not every completed turn needs a written reply. A persistent card (including an
email or Send card) is itself the reply: its message carries the explanation and
next action. The shared behavior prompt and card instructions tell the model to
omit announcements that the card is above, field recaps and separate summaries.
Extra chat text is justified only by useful missing context or a necessary next
action the card cannot convey. The model judges that need; no phrase detector or
automatic suppression interprets authored text. Empty final output after a
delivered card already completes normally through the existing output path.

Saved scheduled watches also owe no routine chat reply when the model judges
there is nothing new or actionable. The shared instructions explicitly allow
quiet completion and honor standing silence instructions. A run with a saved
trigger receives the existing internal wordless completion protocol used by
channel policy work; its mark completes successfully without creating a message.
The server checks the run's trigger provenance and non-interactive status, never
searches the prose for phrases such as "no new mail". Written results and real
failures still reach the person; empty provider output retains its recovery gate.
An interactive restart of saved trigger work receives ordinary reply delivery;
its prompt, streaming and completion all honor the captured human-turn status.

All agents refer to resources by name and clickable link, withholding internal
IDs/GUIDs unless asked. The shared presentation instruction in
`packages/schemas/src/agent-speech.ts` also names email UIDs, UIDVALIDITY,
provider message/thread references, connection/run ids and correlation tokens.
It reaches typed agents, disposable delegates, capability/history workers and
live voice. An identifier arriving in an event, subject, tool result or old
conversation is not a request to repeat it. Exact references remain in tool
arguments and durable records; human output uses the useful name and context.
Existing lookup links are preferred; `nessie_link`
formats a named product link from identifiers a lookup already returned. It
does not discover resources, read new data or grant access. Its argument schema
is always available, and malformed arguments remain correctable. Knowledge
listings, search, page reads and document compose/edit results return named
Markdown links directly: `[escaped resource name](canonical resource path)`.
They reuse the same label escaping and canonical path formatter as `nessie_link`,
where the result already names the resource, with adjacent machine ids, status
and content retained; titles are not repeated in a separate link field. A model can copy the
link without mistaking a `link=` field label for part of its destination.
The shared prompt still distinguishes that field label in other tool results;
this output correction does not add or change stable instructions.
Channel lookup and agent placement/read results qualify rooms by their actual
`Channel.project` name and retain the exact channel ID in their links. The
structural team's legacy project carrier never supplies that association.
Synthetic `channelRoot` containers are standalone scope, never project prefixes
or scoped project lookup matches, even when their names match a real project.
Two rooms named General remain separate results; scoped lookup uses the owning
project, and schedule targeting refuses ambiguous bare names. Agent summaries
resolve only the binding IDs admitted by the shared agent reader, inside the
selected team. They never infer a binding from a matching room name.
The focused `test:channel-scope` worker gate covers duplicate General rooms,
project-qualified references and the real PostgreSQL ownership projection.
Its finder fake applies the captured visibility/search predicates and canonical
project selection, refusing unmodelled operators instead of returning all rows.
The focused gate is `test:document-links` through Turbo for knowledge, API and
worker, with an exclusive migrated `DATABASE_URL` exported and concurrency one;
the worker must then be rebuilt.
Successful document composition settles its final filename and authorized target
in the same claim-fenced update as the saved page/version. Partial streaming
metadata can only update a streaming session; completion remains content-free
and the existing authorized detail read hydrates the final state.
Every Nessie reasoning agent receives the same compact product glossary,
including private/team agents, projects, channels/threads, docs/attachments,
Clients (CRM and customer communication), computers/executors, browsers, apps
and schedules. Concepts remain present with no access. Apps point to the
existing catalogue's usage and setup guides, with Apps/Personal Assistant as
the setup doorway when this agent cannot install or connect a service.

`packages/runtime/src/product-awareness.ts` owns the glossary and access
formatter. The worker adapter adds a separate current access
line at each task-inference boundary: **yes** means the area's builtin
operations are available, **partial** a subset of operations/resources, and
**no** no available operations here. Connected services and bound computers
remain partial because their catalogues cannot prove unrestricted access.
CRM, support, files, computer use/management, and app use/setup have independent states. These are tool
availability facts, never new authorization: selected-team, target/action,
source disclosure, connection and per-call checks remain authoritative.
Native app use checks the existing Google credential selector, mailbox access
resolver and social reach evaluator, restricted to admitted operations and
the selected team. A Gmail schema alone does not mean a connected account.
Browser availability reuses dispatch's live grant evaluator at each inference;
revocation and regrant change the summary without expanding the run catalogue.
Individual target permissions and connection health are still checked on use.
Only final authorised catalogue membership counts, including loadable tools;
merely listing a guide or knowing a concept gives no access.

The glossary is stable beside the existing cache anchor; access rides after
conversation history. This projection is rebuilt after recovery/compaction
and is not added to conversational history. Disposable delegates and history
helpers get their own narrowed catalogues and inherited ownership and conversation
privacy. A team or built-in agent in a DM is still in a private conversation;
agent ownership grants no blanket access. Durable workers use the normal task
runner. Task-set processors inject the same context into the capacity check,
request journal and inference. Voice uses its own loadable catalogue, explains
its direct access and the `pa_send` doorway to separately authorized typed work.
Utility-only compaction/formatting calls retain their specialized instructions.

External-product chat proxies send the same glossary and a fresh access line in
the versioned `hostContext` field, separately from the unchanged user message.
Their Nessie access is `no`: this transport provides no Nessie tool bridge.
Upstream product capabilities remain separately governed by its admitted tools.
DeepSignal applies this request-local context at every inference across all role
packs and awaited child agents; it is never transcript or memory content.
Every external chat result must acknowledge `hostContextVersion: 1`; missing or
unsupported acknowledgement fails the turn with an update-required card.
The failure body uses the existing localized `format` notice; its card carries
the protocol diagnostic `HOST_CONTEXT_VERSION_UNSUPPORTED`, with the same notice
metadata on `stream.done` and the persisted message.
The upstream contract and rollout order are in
[external tool integration](../external-tool-integration.md#external-agent-products-deepsignal).

The focused regression is `DATABASE_URL=… TZ=UTC pnpm exec turbo run
test:product-awareness --filter=@nessie/worker --filter=@nessie/runtime
--filter=@nessie/api --concurrency=2`, on a dedicated migrated database; then
rebuild the worker. It covers live access projection, voice, task processors,
provider serialization and the external host-context contract. Deterministic
coverage proves supplied context, not live-model interpretation.
The opt-in `eval:product-awareness` worker task prints six synthetic dialogues
against a loopback model for human assessment (English, Czech and informal
requests); it never executes product actions or runs in CI. Set
`PRODUCT_AWARENESS_MODEL_URL` for a different loopback provider endpoint.

For action requests, the shared prompt explicitly explains that a text-only
reply ends the turn: a promise does not schedule execution. Agents must use
available tools, follow their results through to the requested outcome, or
explain a concrete blocker and the next action needed. Approval and deferred
work must actually be requested through their tools before being described as
pending. Before accepting a normal non-empty text-only answer, the main runner
asks its utility model for `{needsFollowUp, reason}` against the conversation
and tool results — unless Jev is already sure the answer finishes the turn
([tech-and-run-budgets.md](tech-and-run-budgets.md) → "Jev gates"). A true decision continues the same run, preserving its tool
history and authorization, until the requested work finishes or encounters a
concrete blocker. The correction count survives crash resume for accounting;
it never caps continuation. One structural stop does: when eight reviews in a
row send the run back and it answers each time without calling a tool, its
next answer is published as it stands and is not reviewed
(`MAX_REVIEWS_WITHOUT_WORK`, `worker/src/run/loop-completion.ts`). A run
may need several nudges before it acts, so the limit is twice the longest
streak seen to recover; past it the run has shown it will not or cannot do
more, and the person can answer what it said. A tool call between reviews
starts the count again, so a run that is working is never stopped by it. The check's inference counts toward the same usage
ledger. Approval/card suspensions, cancellation and provider-output recovery
retain their existing behavior. Effort targets only guide the prompt.
Malformed decisions fail visibly. No phrase matching decides intent.
This resembles Codex's optional Stop-hook continuation, not a guarantee that
model judgement is infallible. Verify follow-through with a real model; an
assertion against prompt text alone cannot establish that work is finished.

Amending recurring work needs a confirmed saved schedule change. Performing the
new task once does not amend future runs. The shared prompt, Jev's completion
question and generative completion review all state this distinction; the
scheduling tool accepts an existing task ID and preserves omitted timing.

Readiness and completion describe the requested work, including its required
inputs, preparation and approvals. Saving its plan does not finish that work.
This replaces the shared status-reporting sentence; it does not add a second
workflow prompt or turn incomplete business tasks into completed planning steps.

The shared prompt also carries one line against repeated low-value tool calls:
before a similar call, the agent weighs whether it can add anything the earlier
ones did not, and otherwise changes approach or answers with what it has and
names what is unconfirmed. It is deliberately a single sentence, because the
anchor is sent on every run. It is guidance, not a call cap: reading ten files
or writing several ranges is still ordinary work. It does not replace giving an
agent a cheaper way to get the fact — a run that must check a channel's history
through `message_search` can only confirm one guessed phrase per call.

Agents react rather than reply when a message needs registering but no answer.
Two paths, both producing real `MessageReaction` rows (an emoji typed into a
reply is still a message):

- **Before a run** — the engagement decision can return
  `{"action":"acknowledge", emoji}` instead of `{"action":"reply"}`, spending
  no run at all. Use for a thank-you, an FYI, a decision already made:
  anything where a prose reply would carry no information the person does not
  already have (`packages/runtime/src/orchestrator.ts`, applied in
  `worker/src/run/orchestrate.ts`). Jev makes that call first where it is
  sure, picking 👍, 🎉 or ❤️; the generative decision answers only its doubts
  ([channel-decision-policy.md](channel-decision-policy.md) → "Rooms without a
  policy").
- **During a run** — the `react` builtin adds or removes the agent's own
  reaction on any message its run can already see, the same buttons a person
  clicks (`worker/src/run/pa-tools/agent-messages.ts` `runReactTool`).
- **In a one-on-one room** — Jev makes that call before any run, for every
  message: a written reply, a reaction alone (👍, 🎉 or ❤️, no run), or the work
  done with tools and the message marked ✅ by the platform when the run ends
  with nothing worth reading. The run is told when no written reply is owed and
  to answer with a bare ✅, which the completion review still checks; the mark
  on the person's message is written in the run's own commit, never by the model
  ([reply-threads.md](reply-threads.md) → "One-on-one rooms").

The shared voice instruction leads with the result or next required action.
It omits process narration, repeated decisions, configuration reassurance and
hypothetical caveats. Scope and setup belong in the reply only when they change
a decision. Cards serve useful structured input and secure capture; a simple
question stays in chat unless its workflow requires a specific card. The
Librarian uses named document links, including for drafts awaiting review.

A run also paints 👀 on the message it is working from
(`worker/src/run/execute/working-marker.ts`), so a person scrolling back can
see which message an agent picked up — the thinking bubble follows the latest reply text
in the conversation, and only while somebody is watching. The run owns that marker, not
the model: removal is fused to the terminal status transition in
`lifecycle.ts` `updateRunStatus`, so completion, failure, budget stop and
cancellation all clear it without having to remember, and a crashed run clears
it when the queue re-delivers it to a terminal state. Every execution path with
a realtime transport passes it through the transition, including failure,
cancellation and budget admission failure, so open message and reply-root
caches receive the exact reaction removal without waiting for a refetch.


Progress belongs in the thinking surface as short, readable sentences about what
the agent is checking or doing. Never copy tool argument JSON or protocol dumps
into that surface. During completion review, the existing thinking log records
an explicit `status` chunk (`checking_completion` or `continuing`) and emits
`stream.thinking.status`. Both the bubble and full log localize these codes,
for example “Checking the answer is complete…”. The live ticker shows this activity instead of stale
reasoning; subsequent model reasoning or tool activity replaces it. The full
log keeps both, and a late joiner recovers the same status through the thinking
bootstrap. These chunks use the same run disclosure gate as reasoning. The
bubble remains below streamed answers until the run ends, including when the
agent legitimately continues after output.
“Continuing” is recorded when the next work iteration starts, never merely
because a review requested one: cancellation may end the run before it can continue.

The completion reviewer knows the platform delivers accepted
final answers automatically. Its cloud utility inference explicitly requests
JSON object mode; the existing boolean/reason validation remains strict. On a
local model the review instead continues the main call's own input, persona
included, so the host reuses its prefix
([local-ollama-agents.md](local-ollama-agents.md)). A
provider's unrelated prose is not accepted as a completion decision. A malformed
review gets one protocol repair using the original transcript, within the same
run's budget and cancellation checks. A second malformed response fails visibly
as a provider format error. Usage records contain the attempt and format category,
never the review's raw output; the redacted output is held only in memory for the
repair. A valid unfinished decision still continues the authorized work.
The reviewer assesses the proposed answer and observed actions as evidence; it
cannot substitute an imagined improved answer or promise future work itself.
Known persona, prompt configuration, recalled memory, catalogue and wind-down
blocks stay out of review evidence. Selection uses provenance rather than role,
so an admitted email transcript remains even though it is a system turn.
Conversation, tool work, compaction and opaque crash checkpoints remain evidence; the latter have lost their original turn adapters
and must retain the request and completed work. Uncovered system turns are
excluded; uncovered conversation/tool turns remain. The resolved delivery
destination is the same structured platform fact for Jev and the generative
reviewer, and automatic publication requires no completed sending-tool call.
The generative review separates the latest human request and current work from
historical conversation. Earlier assistant claims about posting and earlier
review nudges cannot override that destination; loop instructions are excluded
from review evidence so a mistaken review does not become its own proof.

The current reply destination is an authoritative system fact immediately before
the person's current request, after historical assistant turns. It explains that
writing the answer posts it to the selected conversation surface, without a
messaging tool, and corrects old assistant claims to the contrary. It neither
grants access to another conversation nor edits an agent's saved instructions.

Reaction events carry the committed row and an explicit `upsert` or `remove`
mutation, including the Personal Assistant's human principal. The live thread
hook applies that mutation to the channel pages, reply pages and single-message
root cache immediately, before waiting for any REST read. An older in-flight
read is cancelled so it cannot erase the working marker. Cancelled active reads
restart, including when cached pages do not yet contain a newly sent message;
otherwise the optimistic row can remain stuck with nowhere to paint its eyes.
Withheld messages stay withheld. Older durable events without a mutation still invalidate all three
surfaces. The rendered regression in `admin/e2e/run-stop` holds REST reads open
while checking that 👀 arrives with `stream.start`, duplicate events do not
multiply it, a removal clears both copies of the root, and a new message missing
from the cache arrives with its working marker after the cancelled read restarts.

Connected email results use `mail_present` structured cards, with only useful
context in surrounding prose. Single messages and selected lists share the
inline preview and full-reader behavior in [connected mailboxes](connected-mailboxes.md).

## Payment consent

Every Nessie-run agent also receives one shared sentence to report avoidable
system-tool procedure discovery through the intrinsic `system_tool_feedback`
tool. It excludes users, private/company-proprietary data and connected-app
internals. Typed, bounded worker and live voice paths reuse the same wording;
see [system tool feedback](system-tool-feedback.md).

Shared agent guidance asks for explicit human consent before payments and
chargeable purchases, with concrete payment details through existing cards.
See [financial guidance](financial-guidance.md) for scope, prior consent and
retry handling. This is guidance, not a new runtime financial gate.

## Server-authored run notices

Failure, pause, cancel, budget, approval and exact access-wait message notices
are structural keys and parameters, translated by the frontend for the current
viewer. Fixed English text never becomes an assistant's model output. Mixed
messages preserve the model's partial answer and review reason as data; the
versioned notice suffix is appended only at display/copy time. Historical
messages without that explicit marker remain unchanged. See
[localization](localization.md) and [conversation verification](../testing/conversation-actions.md).
