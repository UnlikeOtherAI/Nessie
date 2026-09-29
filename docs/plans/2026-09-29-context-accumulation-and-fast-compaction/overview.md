# Context accumulation and fast compaction

Date: 2026-09-29. Base: Nessie `09bc94e7f`; deep.agent `1fd3d43`, seven commits
past the commit Nessie pins (`9a746c62`, `worker/package.json:30`).

A plan, not code. It reworks how an agent's conversation is kept between runs
and folded within one, so that a provider's prompt cache is hit on nearly every
call, and it puts a Jev-assisted compaction — under a second, no prose written —
in front of the utility-model summary that runs today.

## What Ondrej asked

> We need to rework compaction and how we work with the context anyway. Right
> now I believe we only keep about 20–25 messages and everything gets
> compacted, so we're not using model context caching properly. Instead, like
> Claude Code or Codex, the conversation should keep accumulating until about
> 25% of the context remains, then do a quick compaction. That's the moment we
> can bring in the faster compaction. The agent lives in deep.agent, so the
> plan has to cover that.

## The premise, checked

Half right. What the code does today, with the evidence in
[current-state.md](current-state.md):

- **A run opens on the newest 20 to 39 messages, and older ones are dropped,
  not compacted.** Nothing summarises them. `message_history` and
  `history_lookup` reach them on request, and recall brings back at most
  4,000 tokens of passages. So "everything gets compacted" is wrong in one
  direction: across runs nothing is compacted at all.
- **Within a run, compaction is rare.** It fires only when the run's own
  transcript passes 80% of the usable window, which a conversational turn
  never reaches; a tool-heavy run reaches it after tens of tool results. When
  it fires it is one utility-model call that writes a note, and it rewrites
  the whole transcript, so the next call misses the cache.
- **The cache is already used between runs, since 2026-09-27**, but only up
  to the window: a run's input begins with the previous run's anchor and
  conversation, byte for byte, and the window's first message moves only
  every 20 messages. The gap is not that we compact too much; it is that the
  conversation is cut at 20–39 messages however large the model's window is,
  and that a `tool_catalog` load or an in-run compaction throws the prefix
  away.

So the change is what Ondrej described, with the numbers corrected: keep
accumulating until the usable window is three-quarters full, then compact
once, quickly, to a new stable prefix — and make that prefix survive the
things that break it today.

## Where the idea comes from

The plugin the video showed is `tamaratran/fast-jev-compaction` (about 4,200
stars; many forks). Its design, read from its README, is in
[current-state.md → The fast-jev-compaction plugin](current-state.md#the-fast-jev-compaction-plugin).
Two things it does are taken here, one is corrected: it never rewrites text
and only deletes or truncates tool calls and results Jev scores as stale; it
repeats a compressed "state" of the whole conversation with each batch of
questions; and its "25%" is a **reduction** rule (fall back to the native
summary when pruning frees less than about a quarter), not a fill level.

## Decisions

1. **Accumulate, then compact once.** A conversation is kept whole in the
   prompt until it fills 75% of the usable window (`CONTEXT_TRIGGER_FRACTION`
   0.75), then one compaction brings it to at most 50%
   (`CONTEXT_TARGET_FRACTION` 0.5). The same two fractions govern a run's own
   transcript, replacing today's 0.8 / 0.6. The usable window is the model's
   window, less the estimate safety margin, the tool schemas and an output
   reserve ([target-layout.md](target-layout.md)).
2. **The stepped 20–39 message window is retired.** In its place: a durable
   **conversation context checkpoint** per (thread, reply root, agent) that
   records where the conversation was cut and what was kept, so every run of
   that agent opens with the same bytes and appends to them
   ([conversation-checkpoint.md](conversation-checkpoint.md)).
3. **The checkpoint stores decisions, not text.** What it keeps is a list of
   message ids with `keep` or `excerpt`; the prompt is re-rendered from the
   rows, which a fingerprint proves unchanged. A generative note is stored only
   when pruning could not free enough.
4. **Compaction has two boundaries and one engine.** Across runs the items are
   `Message` rows; within a run they are tool-call groups. Both ask Jev the
   same two questions per item and share the same fallback ladder
   ([fast-compaction.md](fast-compaction.md)).
5. **Jev prunes; it never writes.** Per item it answers "still needed at all"
   and "exact wording still needed". A drop or a truncation happens only at
   probability 0.9 or more. Anything less is kept verbatim.
6. **A person's words are never dropped from a summary — only excerpted.** An
   agent's own earlier turns and tool groups may be dropped. The newest
   person turn is pinned in every rebuild, which also keeps the Jev completion
   judge working after a compaction.
7. **The utility model still writes** when pruning frees less than a quarter
   of the prefix, when Jev is unsure, unavailable or over its limits, and on
   every lane that has no Jev (personal subscriptions, local models). It
   writes today's note, over the same slice, with source URLs verbatim.
8. **A summary is shareable only when it summarises what the room may read.**
   The compactor leaves out every turn whose lineage the destination does not
   imply, so the persisted basis adds nothing and one checkpoint serves every
   viewer of the room. A viewer who still cannot satisfy it gets the raw
   conversation, as today.
9. **The tool set follows agent C's four rules**, adopted whole: fixed before
   the first call, sticky across the conversation on `Run.activeToolIds`,
   shrunk only at this plan's conversation boundary by call recency, ordered
   by construction. This plan names the hook and writes the shrink's result
   where the next run reads it
   ([target-layout.md → The tool set](target-layout.md#the-tool-set)).
10. **Written at the end of a run, in a keyed job; at the start only as the
    fallback.** First writer wins on a conditional insert; a superseding row
    is a compare-and-set on the previous cut.
11. **deep.agent gets the pure functions first** — candidate selection,
    decision application, question and state builders, the pinned slice — and
    Nessie the Jev client, persistence, disclosure, lanes, attribution and
    flags, in that order of pull requests ([delivery.md](delivery.md)).
12. **Measured before and after** on a real provider lane: cache-read share
    per run, input tokens per turn, compaction latency and cost, from the
    ledger rows that already exist plus one new `run.context.compacted` event.

## Table of Contents

- [Current state, verified](current-state.md) — what a run sees, what breaks
  the prefix, what compaction costs, how cache reads are measured, the
  plugin, parallel work.
- [Target layout](target-layout.md) — the usable window and its fractions,
  the per-model table, the prefix order, the tool set, the connectors.
- [The conversation context checkpoint](conversation-checkpoint.md) — key,
  contents, when it is written, validity, disclosure, rooms with several
  agents, instances.
- [Fast compaction](fast-compaction.md) — what Jev decides, chunking,
  thresholds, the fallback ladder, latency and cost, pinned decisions, what
  the shared helper must provide.
- [Delivery](delivery.md) — repo split and PR order, interactions,
  measurement, rollout, tests, standards, risks.

## Order of work

1. Measure the baseline on the Kimi lane and the Ledger OpenAI-compatible lane
   (no code; [delivery.md → Measurement](delivery.md#measurement-and-acceptance)).
2. deep.agent D1 — pure pruning and the pinned slice. D2 — question and state
   builders. Pin bump in Nessie.
3. Nessie N1 — in-run fast compaction behind `NESSIE_FAST_COMPACTION`, with the
   new fractions and the output reserve.
4. Nessie N2 — the conversation context checkpoint and the retired window,
   behind `NESSIE_CONVERSATION_CONTEXT`.
5. Nessie N3 — the conversation boundary's call into C's sticky-set shrink,
   after C's `Run.activeToolIds` lands.
6. Nessie N4 — flags removed, standards final.

## Open questions for Ondrej

1. **Cap for very large windows.** GPT-4.1 has a 1M window; three-quarters of
   it is about 3 MB of conversation loaded and sent on every cache miss. The
   plan caps accumulation at 200,000 tokens (`NESSIE_CONTEXT_ACCUMULATION_CAP`)
   whatever the model. Right number?
2. **Which lanes run in production, and does Ledger forward Anthropic
   `cache_control`?** Nessie sends breakpoints only on the Kimi Messages lane;
   everything through Ledger goes as OpenAI-compatible with a
   `prompt_cache_key`. If Ledger does not translate that into Anthropic
   breakpoints, Claude models behind Ledger gain nothing from any layout.
3. **A person's message: excerpt only, or also drop?** The plan never drops a
   person's words from the prefix (they stay in the database either way).
   Claude Code summarises them away; the plugin keeps them verbatim.
4. **One summary per agent in a room with several agents** (proposed), or one
   per room shared by all of them?
5. **Tool findings across runs.** A run's in-run note is not carried into the
   conversation checkpoint; only the agent's posted reply is. Keep it that
   way?
6. **Shadow stage in production** for a week before Jev's decisions are
   applied — acceptable?
