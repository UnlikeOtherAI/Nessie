# Reading a conversation's history, and a run context that stays cached

Date: 2026-09-27. Base: `94f8b1658`.

Two changes that share one cause. An agent's view of its conversation is the
last 20 messages, rebuilt on every run, and its only other way into the history
is a keyword search. The first makes the context uncacheable across runs; the
second makes checking history expensive and unreliable.

## What happened

The Morning Joke agent posts one dad joke a day in a shared channel and must
not repeat one. On 2026-09-27, after being moved to a capable model:

- Asked to "try again", it answered at once with a joke it had told four days
  earlier. That post was outside its 20-message window, most of which was that
  day's error messages.
- Asked to make sure it did not happen again, it made thirteen `message_search`
  calls, then built a spreadsheet to keep its own log.

Neither was the model misbehaving. `message_search` is
`plainto_tsquery('english', …)`: every term must match, stop words are dropped,
and at most 20 rows return. `why` matches nothing; `dad joke` matches only a
message containing both words. It can confirm one guessed phrase per call and
can never list what was said. Nothing reads a channel in order, so a
`delegate` sub-agent, which inherits the same tools, is no better off.

## Part 1 — reading history

### `message_history`: read a conversation in order

A builtin read tool beside `message_search`.

| Argument | Meaning |
| --- | --- |
| `channelId` | Optional. Defaults to the run's own channel. |
| `before` | Optional cursor: the `nextBefore` value a previous page returned. |
| `limit` | Optional. Default 30, at most 50. |
| `mine` | Optional. Only messages this agent wrote. |

It returns messages newest first, each with its time, author, link and text
(long messages truncated), and a `nextBefore` cursor while more remain.

Access is the search tool's, unchanged: `resolveAccessibleChannelIds`,
`UNRESTRICTED_MESSAGES_ONLY`, deleted rows excluded, and the same provenance
(`recordMessageChannelRead`, `recordPrivateConversationMessageRead`). A read of
the run's own public channel adds nothing to the reply's basis; a read of a
private one stamps it exactly as a search does. The default channel is the
point: a recurring channel task no longer depends on its saved instructions
remembering to scope a search
([disclosure-boundaries.md](../standards/disclosure-boundaries.md), the
September 2026 Morning Joke incident).

### `history_lookup`: a sub-agent that reads and reports

One question in, a short digest out. The transcript it reads never enters the
calling agent's context.

| Argument | Meaning |
| --- | --- |
| `question` | What to find out. The sub-agent sees only this. |
| `channelId` | Optional. Defaults to the run's own channel. |

It runs the existing agentic loop with exactly two tools, `message_history` and
`message_search`, under `DELEGATE_BUDGET`, on the run's utility model. It
answers with what it found, links to the messages, and says plainly when the
history does not contain the answer.

It differs from `delegate` on purpose:

- **Read-only, so on for every agent.** `delegate` inherits the parent's tools
  and can send mail or file a ticket, which is why it is policy-gated and
  `safe: false`. This one can only read messages the run may already read.
- **Counted with delegations.** It draws on the same per-run sub-agent
  allowance (`createDelegateGate`), and its inference is metered into the run.

Both tools join the hot set, so their schemas are always inline.

### What this does not do

It does not change `message_search`, and it does not widen what any run may
read. It adds no memory of its own: an agent that wants a durable log can still
keep one.

## Part 2 — a context that stays cached

### Today

`buildModelPrompt` orders a run's input as:

1. the stable anchor (behaviour, core instructions, routing blocks);
2. recalled memory, checkpoint notes, approval instruction, email context;
3. the clock, machine reach, the reply plan;
4. the last 20 messages;
5. the delivery fact and the current turn.

Only the anchor is a shared prefix between two runs. Items 2 and 3 change on
every run and sit in front of the conversation, so the conversation is never a
cache hit. The window then slides by one message per message, so its first
message changes too. The Anthropic-style connector says as much: it marks only
the first system block and the final message for caching.

Within a run the input only grows, so caching works between iterations.

### Proposed

1. **Order.** Anchor, then the conversation, then everything per-run, then the
   delivery fact and the current turn. A run's input then begins with the
   previous run's anchor and conversation, byte for byte.
2. **A window that moves in steps.** The window starts at a boundary that
   advances 20 messages at a time, so it holds between 20 and 39 messages and
   only grows between advances. The boundary is a function of the thread's
   message count; nothing is stored. Each advance is the compaction: one cache
   miss, then a growing prefix again.
3. **Connectors.** The OpenAI-compatible connectors cache by prefix and need no
   change. The Anthropic-style connector gains a cache breakpoint on the last
   conversation message before the per-run block.
4. **Measure it.** `cache_read_tokens` is already recorded per invocation. The
   usage summary and the admin usage page show it, so the hit rate is a number
   a person can read.

### Decisions taken

- **Drop at an advance, do not summarise.** Dropping is what happened before,
  one message at a time, and `history_lookup` reaches what was dropped. A
  summary would carry more, but it is derived text: it must inherit the basis
  of every message it was built from, and a room-wide summary cannot be shared
  between viewers who may read different turns.
- **Memory after the conversation.** Recalled memory moved from before the
  window to after it, nearer the request it was recalled for. On the
  Anthropic-style connector a system entry after the first message is sent as
  a `<system_instruction>` block in the user turn, as the delivery fact
  already was.
- **Step of 20, floor of 20.** The window holds 20 to 39 messages. A shorter
  step misses the cache more often; a lower floor shows less than runs had
  before. Where no cache is hit, the conversation costs up to twice what the
  old window did.
- **The cache key is unchanged.** `buildPromptCacheKey` still hashes the model,
  the tool names and the anchor, so it still names an agent rather than a
  conversation.

### What caching cannot fix

Provider caches expire in minutes to an hour. A once-a-day scheduled run never
hits one, whatever the order. The gain is in live conversations: a person and
an agent trading turns, and a run's own iterations.

## Order of work

1. `message_history` and `history_lookup`, with their tests and standards.
2. The order, the stepped window, the connector breakpoint, and cache-read
   tokens in the usage summary and on Admin › Usage and limits.

Each lands as its own pull request. Neither has been evaluated against a real
model: the share on the usage page is how the second is judged once live.
