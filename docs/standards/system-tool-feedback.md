# System tool procedure feedback

Nessie's agents can report procedure instructions that should have been clear
but cost substantial time or tokens to discover. `system_tool_feedback` is an
intrinsic builtin, with its small schema loaded immediately, independent of
agent grants and limited capability selections. One shared prompt sentence
applies to ordinary/global agents, generic workers, bounded delegate/history
workers, customer/internal-event runs, and the live voice Personal Assistant.
External products executing through their own MCP inference are not Nessie
agents and do not receive modifications to their prompts.

The report concerns procedures in Nessie's own system tools, including app/MCP
connection setup. Connected-app internals, reports about users, private
conversations, customer data and company-proprietary information are excluded.
The model describes generic procedural examples, expected guidance, eventual
discovery, wasted effort and an optional fix. Understanding that content is
the model's job; no keywords decide whether a report belongs here. Bounded
structured fields reject model-supplied provenance. The shared secret scanner
redacts detected credentials before storage and again before inference; this
scanner does not claim to detect arbitrary proprietary information. Activity
summaries contain only the reporting action, not the report body.

`@nessie/runtime` owns the one transactional writer used by typed runs and voice.
`system_tool_feedback` stores trusted organisation, selected owning team, agent
and requesting user IDs, never copied names/emails/profile records. Runs retain
their originating effective requester, including the authorizer carried by an
unattended run; truly personless work stores a null user. Voice references its
actual session instead of inventing a run. A replay key combines the execution
identity with the original tool-call identity; repeated incidents remain separate.

Every report claims a durable embedding job in its insert transaction. Source
text has a SHA-256 hash, the deployment's resolved embedding model and the
canonical `EMBEDDING_DIMENSIONS` validation. A minimal immutable metering origin
retains only stable references and the original UOA delegation tuple, without
approval proofs or credentials, and never appears in the admin response.
Workers claim attempts and fence completion on hash/model/attempt. Failures
commit visible failed state and a delayed retry together. A bounded, advisory
locked recovery sweep restores stale/dead jobs and reindexes model changes.
Provider exception bodies are never persisted. Vectors with the wrong width
or nonfinite entries are rejected; comparisons require matching model/width.

The home is **Admin → Super users → System tool feedback**, with separate report
detail pages and the navigation framework's Back. This is platform operational
feedback, like System health and Agent Store review: it is intentionally
installation-wide, outside selected-team content listings. Every list, query,
group and detail API requires the actual `User.superAdmin` guard. Organisation
owners/admins have no access merely through their organisation role.

This is a narrowly authorised platform feedback sink, not a new content sharing
path. It never copies or joins source messages, customer records or documents.
Source IDs support attribution only and grant no permission to read their
conversations; those remain behind their own disclosure predicates. The
procedure-only prohibition is model guidance, not a claim that secret scanning
can identify every proprietary fact.

Reviewers can sort by date or semantic similarity, filter by exact system tool
and indexing state, and search by meaning with lexical fallback. Search candidates
must match text or meet the similarity threshold. **Show similar issues** opens
a group around the selected report, excluding the anchor and admitting indexed
reports with cosine similarity at least 0.70. Scores express similarity, not
confidence. Each incident keeps its own detail/provenance; grouping never merges
or deletes reports. Counts and pagination apply to the same candidate predicate.
Inside a group, the search field explicitly searches text within that group.
Text and tool inputs keep the typed spaces in URL state. The API receives
trimmed values after a 300 ms debounce. The fields enforce the query schema's
500 and 100 character limits. Changing a filter resets pagination. A new phrase
starts in similarity order and editing it preserves an explicit date sort.
All seven supported locales provide the same controls and source-ID labels.

**Search reports** covers text and meaning matches. When the service cannot
rank by meaning, the status explains that text search still works. Within a
group the field keeps its group-specific text label. A failed report, list or
group title offers Retry with the same filters and page. A group title and
its results load separately, so retry only the failed reads. A caller denied
access gets no Retry and makes no report requests.

Focused verification uses `DATABASE_URL=… pnpm exec turbo run
test:system-tool-feedback --filter=@nessie/api --filter=@nessie/worker
--concurrency=2`. Browser fixture verification is local/headless, through the
admin's `test:e2e:tool-feedback`; screenshots must be saved outside worktrees.
The fixture's optional production preview entry requires
`NESSIE_TOOL_FEEDBACK_E2E_FIXTURE=1`, included in the admin build cache inputs;
ordinary production bundles omit it. Set `TOOL_FEEDBACK_SCREENSHOTS` to a durable
external directory. Ports follow the shared resolver and browser discovery uses
`CHROMIUM_PATH` or Playwright's installed Chromium. The evaluation starts its own
admin unless `TOOL_FEEDBACK_REUSE_ADMIN=1` explicitly authorises this worktree's
already-running server; it never chooses another worktree's ports automatically.
Both the screenshot states and the routed journey mount the live page with
the same synthetic session and report API. The routed journey starts at the
Super users links. The checks cover
filter/search/group/sort/pagination and refusal for member/admin/owner sessions.
With `state=paged&error=list-once`, retry the list, open issue 56 on the second
page and go back. Searching for `issue 66` should keep the same document,
return to page one with the ten-row limit and show only that report.
It then opens the actual app router and shell with intercepted API responses,
verifying the Super users doorway, lazy routes, detail/reload/Back and superuser
visibility. These are mocked-transport browser checks; the focused PostgreSQL
suite separately verifies the real API authorization and semantic predicates.

The restricted generic-worker pipeline regression runs only against a dedicated,
quiet database: `turbo run test:system-tool-feedback-pipeline --filter=@nessie/worker`
with `DATABASE_URL` exported. It verifies the intrinsic sink does not expose
unrelated conversation operations. Procedure feedback confers no channel access.
`systemToolFeedbackKeys` owns the admin list/detail query family, so family invalidation reaches every report read.

Capability workers carry the same intrinsic feedback schema beside their selected
group and context schema, counted in the worker budget. Unavailable groups remain
refused. Reports namespace nested call IDs with each outer call, including later
calls in a reused capability session.
