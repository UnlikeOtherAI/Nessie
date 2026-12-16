# Learning after a run

- **Extraction and sharing are separate decisions.** The
  post-run consolidation (`memory.run.consolidate`, `consolidateRunMemories`)
  asks its one model call for every candidate's text, kind (preference,
  knowledge, experience, procedure, template, example, decision), what it is
  about and which messages it came from — and, for a shared (team) agent's run
  only, whether it may be used in front of other people, whether it names
  anything private to its source, and a generalised text when it is useful to
  the team but specific. The fixed instructions come first and are identical on
  every call of their kind, so a provider caches them; a private agent's run is
  asked the shorter variant and its memories all stay with its owner. Ordinary room and person
  filing uses `skipExtraction` and one embedding batch. Team nominations follow
  the review below before any team indexing, admission or embedding.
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
  - **Widening.** Only a shared agent with memory enabled can nominate a
    procedure, template or example. The `memory_save` tool's optional
    `teamPractice` submits a private draft independently of extraction.
    Consolidation persists automatic suggestions after generalisation and
    queues one `memory.practice.review` job for both sources. Only that job
    drains the sealed batch. Unsealed explicit drafts expire after 24 hours
    even if no consolidation job runs. A sweep releases these unassessed keys.
    Reservation starts the fifteen-minute review deadline.
    A private run checkpoint retains the selected candidates until filing and
    batch sealing succeed. A crash before selection is saved can lose optional
    extraction. Selection holds no database connection during inference.
    A concurrent delivery waits up to 30 seconds from reservation for the
    first plan. After that it can recover the episode without re-extracting.
    A changed source before filing invalidates the drafts and stale plan.
    Retry rebuilds the deterministic episode from the current eligible
    snapshot without a second extraction. Forget blocks filing. The
    complete room write set and filed marker commit together. Sealing clears
    the plan. Skipped nominations release their unassessed keys, including
    failed, cancelled, withheld and memory-disabled runs.
    Personal preferences, facts about customers, project decisions, raw incidents
    and person-specific memories remain with their original audience.
  - **Source and review.** The private source agent checks the lesson's kind
    in context and identifies names and aliases. Structural checks reject
    identifiers in any visible field, missing directory names, changed or
    restricted source messages, disabled memory, withheld conversations,
    personal inference and missing authority. Jev's separate privacy question
    sees exactly title, applicability, body and examples. It assesses usefulness
    and recognisability, including indirect clues. A confident revise returns
    a reason to the proposing agent alone. Jev selects a vendor dependency,
    identifying clues, unclear verification or project-specific steps. One rewrite goes through
    all checks and a final share/private decision. Missing, malformed, uncertain
    and late answers never share. No tool or message announces the outcome.
  - **Publication.** The source run owns private `team_practice_reviews` rows.
    A per-team fingerprint folds case and whitespace after Unicode
    decomposition, removal of marks and format characters, and recomposition.
    When older fingerprints collide, one receipt holds the key for that
    team. The others retain their original drafts and publication links.
    In-flight approvals without a source snapshot close privately. An
    untouched explicit submission can join its first consolidation batch.
    A separate hash binds the exact visible version. Each run and nomination
    has at most one row per attempt (zero or one), claimed before inference.
    Interrupted claims cannot authorise a write or spend a second rewrite.
    Each delivery owns a five-minute lease renewed every minute. Database
    time is checked after locking the receipt for acquisition, renewal,
    verdict, rewrite and publication. The dead-job
    sweep closes expired open reviews even after queue exhaustion. Losing an
    unfinished rewrite closes it privately. A stored revision resumes on its
    own. Three local conflict attempts reuse the same answer. The third
    transient deferral or a fifteen-minute deadline ends review privately
    with a reason. Denial is terminal. Approvals bind the source message IDs,
    content and edit timestamps. Publication rechecks those fields, authority
    and the exact entry after taking the same team advisory lock that Forget
    and edits take before touching thoughts. Forget follows retired receipts,
    replacements and recalls into downstream practices and clears their vectors.
    An authorized Forget still follows the replaced practice if publication
    won the lock. The same selected team and organisation bound each hop,
    resolving an unstamped thought through its project or team anchor.
    Approved publication inserts a team Thought. It may retire
    only named, live, same-team practices recalled by the run. Similarity
    cannot update or replace a practice. The approved body alone is embedded
    after commit. See [agent memories](../agent-memories.md#team-practices).
  - **Preferences.** When the citations identify one person, their inferred working
    preferences go into private recall. Otherwise the preference stays with the
    source room. The owner can edit standing instructions and speaking style through the
    agent's configuration page. Personal preferences use a card slot (form of address,
    language, tone or answer format) when applicable, so a new value replaces the old.
  - **Room and personal repeats and corrections.** Before a memory is written its embedding is
    compared with active memories of its kind in the same audience. At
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
