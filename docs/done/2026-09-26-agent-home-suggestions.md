# Agent home suggestions

## Plan

1. Replace the three fixed prompts on the existing agent DM homepage with three
   model-generated questions based on recent conversations in that explicit DM.
2. Persist the result per organisation, person and agent. Detect newly created
   conversations and changed messages; refresh on the next home read after activity,
   at most once every hour. Never regenerate unchanged history merely because
   time passed or the person opened the homepage. Defer while a run is pending or running; an older conversation waiting for
   input or approval does not block fresh suggestions.
3. Atomically claim attempts in Postgres, including failed attempts, so replicas,
   reloads and simultaneous tabs cannot spend the budget twice.
4. Keep the existing generic prompts when no usable history or model result exists.
   Keep the existing new-conversation flow and destination. (Since 2026-11-10
   the fallback is one question, below, and the home starts a conversation
   from a message box: a suggestion is sent through the start door and then
   the thread's own message route, like a typed first message —
   [reply threads](../standards/reply-threads.md#the-homes-message-box).)
5. Verify cache cadence, concurrent claims, malformed output, private-source access,
   and desktop/phone rendering and starting a conversation from a suggestion.

## Contract and boundaries

The owning surface is `AgentSessionHome`, reached by tapping an agent in the
sidebar. `GET /api/agents/:agentId/conversation-suggestions?channelId=...` reads
the cache and never waits for the model: when history changed and no attempt
holds the window, it claims the window and enqueues one `agent.home_suggestions`
worker job in the same transaction (`@nessie/team-admin`
`agent-home-suggestions.ts`). The worker saves only while that claim is still
the latest attempt. A completed job's redelivery and a superseded job do not
generate again; an interrupted model call can be retried under its original
claim. A job that finds a run answering or unchanged history hands the window
back. Nothing
is generated for an unattended homepage. An attempt that saved its questions
holds nothing, so conversation activity makes the next read eligible at once;
only an attempt still out, or one that failed, holds the window for an hour
(`SUGGESTION_UNSETTLED_HOLD_MS`), so two replicas never both ask and a broken
provider is not asked on every read. The open home checks once per minute, and
checks on returning to it. For two minutes after a claim whose questions have
not landed, the read answers `refreshing: true` and the home checks every three
seconds instead, which is how it shows what the worker saved. A conversation has no
explicit finish operation: a terminal agent run and its completed message supply
the finished activity. No additional settings or status UI are added.

The requested channel must be a live, unarchived DM containing only this person
and this agent. History is bounded to 30 recent non-system, non-deleted messages
from its agent conversations (including General), at most 12,000 characters.
Messages with additional disclosure scopes are excluded, as for search snippets;
no grant-only content is paraphrased into a new user-authored message. No history
from another DM, shared channel, organisation or person is admitted. This explicit
DM scope matches the suggestion's destination. The prompt treats history as data,
asks for three distinct concrete next questions in the person's language, and
avoids inventing tasks or suggesting already completed work.

Until that history yields three questions, the home offers one:
"What can you help me with?" (`home.starterQuestion`), the same for every
agent and the Personal Assistant. A suggestion is sent as the person's first
message exactly as drawn, so it must be a message an agent can act on as it
stands, and no value is ever put into it. The three earlier fallbacks failed
both tests: "What can you help me with as {{role}}?" spliced the agent's
free-text short description into the sentence, and "Help me make a plan" and
"Summarise the relevant context" named nothing to plan or summarise.
`admin/test/agent-session-home-starter.test.ts` holds the rule in all seven
languages.

Only question text and source ids/hashes are retained, never a transcript copy.
Every read rechecks the DM audience and every retained source's deletion, edits,
conversation membership and disclosure scope. Invalidated sources hide the result
immediately, even while an attempt holds the window. Generation repeats those checks before returning.
Inference uses the configured shared model and attributes usage to the requester.
The job captures the DM's project for attribution, never the session's ambient
project. Before reading history and before saving, the worker re-admits the
original person and selected team through its human-authority factory. Refusal
withholds generation; an unavailable authority check leaves the job retryable.
A home moved to another project while queued cannot charge the original project.


## Verification commands

- API regression: `api/test/agent-conversation-suggestions.test.ts`, using `pnpm exec turbo run test:agent-suggestions --filter=@nessie/api`
  with a migrated `DATABASE_URL`; it drives the worker half directly from the enqueued jobs.
- Rendered flow: `pnpm --filter @nessie/admin test:e2e:agent-suggestions`, with a
  dedicated migrated `DATABASE_URL` and free `NAV_E2E_API_PORT` /
  `NAV_E2E_ADMIN_PORT`. It uses scripted inference with the real API and worker,
  verifies desktop/tablet/phone, reload caching, the exact sent question, the
  private destination, Back, and an outsider's refusal. Screenshots are saved
  under `e2e/screenshots/agent-suggestions/`.


## Verified behavior

The Postgres regression exercises concurrent claims, no-history behavior, unchanged
history over time, changed history asked about at once after a saved attempt, new conversations, active/terminal runs, completed replies,
edits, deletion during inference, disclosure changes, additional DM members,
organisation isolation, deactivation and malformed model output. The rendered flow
passed at all three viewports with scripted inference; screenshots were inspected.
This verifies the integration and prompt contract, not live-model suggestion quality.
