# Learning after a run

- **Learning after a run is one answer, and only a procedure may widen.** The
  post-run consolidation (`memory.run.consolidate`, `consolidateRunMemories`)
  asks its one model call for every candidate's text, kind (preference,
  knowledge, experience, procedure, template, example, decision), what it is
  about and which messages it came from — and, for a shared (team) agent's run
  only, whether it may be used in front of other people, whether it names
  anything private to its source, and a generalised text when it is useful to
  the team but specific. The fixed instructions come first and are identical on
  every call of their kind, so a provider caches them; a private agent's run is
  asked the shorter variant and its memories all stay with its owner. Each
  candidate is filed without a further model call: no per-candidate extraction
  (`skipExtraction`), one batched embedding for the run.
  The automatic episodic candidate uses only the run's committed reply
  (`run-reply:<runId>`) and, when visible, its exact triggering user message.
  Earlier thread turns remain available to the extractor as context, but a
  quiet, reaction-only, or legacy run with no bound reply does not relabel an
  earlier agent answer as this run's outcome. The bounded tail reserves places
  for that reply and trigger even when newer thread chatter fills the window;
  unrelated messages after the run's finish and deleted messages are excluded.
  A run that fails or is cancelled consolidates too, but makes no model call:
  it files one deterministic episode ("Run failed for <task>. User asked: ….
  Stopped: <failure notice>. Tried: <tools in order>.", importance 0.5,
  `metadata.episode` with the outcome, failure notice, tool names and
  tool-call ids; `packages/memory/src/run-episodes.ts`). It is filed under the
  room like a completed run's episode, from the same disclosure-filtered tail,
  and is never widened to the team. The outcome of the memories a run applied
  is attributed to that run's recall-ledger rows from evidence that is not
  the agent's own claim — a verifier, the person's next turn as Jev judged it,
  a thumbs reaction, or the run failing — and moves only ranking counters on
  thoughts the room could already recall; it creates no content and widens
  nothing ([agent memories](../agent-memories.md#learned-recall-and-admission) → "Use").
  - **Widening.** Only a procedure, template or example may go to the team, and
    only after the plain check (`mentionsPrivateSource`,
    `packages/memory/src/consolidation-filing.ts`) finds none of the private
    source's names, numbers, addresses or identifiers in the shareable text:
    each part of the people's names, the room's and project's names, and every
    e-mail address, link, multi-digit or decimal number, mixed letter-and-digit
    identifier and non-initial capitalised word in the conversation. Shared as
    it is, it is filed once under `team:<id>`; generalised, the generalised
    text goes to the team and the original stays with its source; refused, it
    stays with its source. Team-wide is the ceiling, and a widened memory
    carries no private conversation lineage.
  - **Preferences.** A durable preference about how a private agent works,
    stated by its owner (the one human author of the messages it cites), is
    merged under `## Learned preferences` in its `personality.md` or
    `AGENTS.md` as a new version through `writeCanonicalAgentCore`, which asks
    `assertAgentFieldAuthority` first and refuses a core over its budget
    (`worker/src/run/agent-preference-document.ts`); the line about the same
    thing is replaced, never appended without end. On a team agent a member's
    preference about how it treats them stays that person's own (`user:<id>`),
    never the shared document, and so does any refused document write. A
    preference about the person is theirs, keyed by its card slot (form of
    address, language, tone, answer format) when it fills one, so a new value
    replaces the old.
  - **Repeats and corrections.** Before a memory is written its embedding is
    compared with the same audience's active memories, with no model call: at
    `DUPLICATE_SIMILARITY` (0.95) it is a repeat that refreshes the memory it
    repeats; at `SUPERSEDE_SIMILARITY` (0.85) with the same kind and "about"
    it is a newer statement that takes the older one out of every active read
    (`deleted_at`, `superseded_by`). Similarity cannot tell a contradiction
    from a related fact; the same-kind, same-subject band is the deliberate
    approximation. The extraction model also names, for any kind, the
    memories it was shown that the conversation says changed
    ([agent memories](../agent-memories.md) → "Replaced memories"); those are
    retired the same way, in the same audience only. Results are Nessie thoughts with the new fields in their
    metadata; for an agent whose memory is on, remember.ninja admits them
    after the run as the person who asked, and a memory it returns is
    recalled only where its thought would be
    ([agent memories](../agent-memories.md) → "Learned recall and admission").
    Pinned by `worker/test/db/memory-capture.test.ts`,
    `worker/test/db/memory-learned-recall.test.ts` and
    `packages/memory/test/consolidation-filing.test.ts`.
