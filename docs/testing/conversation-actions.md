# Recurring conversation actions

The conversation's Triggers tab owns the saved task; the agent can create,
inspect, amend and cancel that same task from chat. `schedule_task` takes an
existing `id` to amend it. `list_scheduled_tasks` takes an optional `id` to read
complete instructions before replacing them. These operations retain the
selected-team, caller, destination and authorizer boundaries described in
[personal assistant tools](../standards/personal-assistant-tools.md).

The generic trigger editor submits only timing fields the person changed.
Saving a name, description or quiet-status preference keeps the exact next-fire
timestamp, including seconds, and preserves the saved prompt, handled state,
destination thread and captured authorizer. The shared update service recomputes
the clock only when timing configuration or an explicit next-fire value changes.
The focused API gate includes these patch/identity regressions. The local
headless `test:e2e:agent-triggers` suite includes a settings-only saved PA watch
edit at phone and desktop widths; `--timing-only` selects just that rendered case.

## Focused regression

Export `DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring described in
[testing](../standards/testing.md), then run:

```sh
pnpm exec turbo run test:conversation-actions --filter=@nessie/worker --filter=@nessie/runtime --filter=@nessie/api --concurrency=2
```

The suite checks saved instruction replacement, unchanged and changed timing,
one-off rearming, concurrent dispatch refusal, cancellation, selected-team and
ownership isolation, local delivery expiry, completion review and project
creation grants. Its scheduler test dispatches the amended trigger and reads
the actual queued kickoff message, then cancels and verifies that no next
occurrence is delivered. Run it on a dedicated migrated database: the scheduler
test refuses a database with other runnable work.

`project_create` already exists. The narrow `project_creator` grant exposes it
to an ordinary agent on the person's direct turn, defaults to the selected team,
and creates a project with its board and General channel. Its existing database
tests are included here. The agent's **Tools and apps → Projects → Create
projects** control is the existing doorway; tests do not grant production agents
new access.

## Live amendment replay

Run `pnpm exec turbo run eval:conversation-actions --filter=@nessie/worker
--concurrency=2` with the same environment and a dedicated database whose name
includes `conversation_actions`. An existing OpenAI-compatible model server
must be running at `http://127.0.0.1:8080/v1`; override it with
`CONVERSATION_ACTIONS_MODEL_URL`. Only loopback hosts are accepted. The evaluation
does not start, download or reconfigure a model.

This uses the real agent loop, completion reviewer, tool schemas and PostgreSQL
schedule handlers. Disk readings are synthetic. The schedule tools are already
active, so this is not a catalogue-discovery or signed host-transport test.

On 2026-10-12, Maxis's installed `qwen3.8-flash-next-gsq-rco-iq3_s` passed the
English screenshot amendment, a Czech amendment and a misspelled English
amendment. Each preserved the existing five-minute cadence and next run, saved
the disk-space instructions on the same trigger, and performed the immediate
reading. All three negative completion reviews rejected a one-off reading plus
a promise without a saved amendment.

The screenshot's project-request attempt expired approximately 80 seconds after
creation, before its five-minute deadline, with no acceptance recorded. Its
delivery lease expired; capacity reservation did not prove model execution.
Regression fixtures preserve those relative timestamps and distinguish four
causes: missing receipt, lost confirmation, pickup deadline and generation
deadline. No notice invents an elapsed duration.

## Conversation notice rendering

`pnpm --filter @nessie/admin test:e2e:conversation-actions` starts this worktree's
Vite source server and runs headless Chromium against the real message row.
It checks all 39 run-failure notice keys plus 36 mixed stop/approval/access
cases in seven languages at 390 and 1280 pixels, asserts no horizontal overflow, and saves screenshots under
`e2e/screenshots/conversation-actions`. Set `CHROMIUM_PATH` when needed.
The suite does not run in CI. Unknown notice keys show a localized generic failure; ordinary authored content
remains untouched. No generated conversation text is interpreted to select a notice.

Run failures persist keys and structured metadata, including on `stream.done`.
Model-service connection, provider billing and billing-configuration failures on interactive,
non-goal runs include the existing Restart control. After service repair it
replays the original request through the authorized run lifecycle; it never
silently changes the model or funding lane. The browser journey presses this
control in every locale on phone and desktop and verifies its restart request.
The focused worker gate includes error classification, retry terminalization,
failure and cancellation persistence, suspension SSE delivery, durable pause
completion metadata, stop/checkpoint state, DeepCRM approval routing and push
reread tests. API database coverage checks authorized history, conversation and
mailbox previews, human-role guards, delegated partial notices and withheld/team
boundaries. Provider/local refusals preserve their original error
for terminalization rather than becoming synthetic model completions. Preview,
reference and copy text are resolved by the shared frontend notice formatter.
The browser performs actual copy actions and switches locale on open rows,
conversation previews and reference excerpts. It preserves original partial
text, human-authored content and historical unversioned notices, and saves
compact receipt/provider/partial-budget screenshots for visual review.

Mixed messages persist partial model output alone, with a typed `version: 1`
notice in existing stop/approval metadata or `accessNotice`. A key stands in
only when no partial answer exists; new notices never disappear as empty
messages. Numbers use the viewer's locale. Checkpoint/continuation state and
owner attribution remain structural; historical English-bearing rows gain no
second suffix. Approval-request card headlines/reasons and independent
workflow/DeepWater message copy remain separate audit findings.

The [conversation notice audit](conversation-notice-audit.md) records separate
subsystems and remaining wider localization findings.

The focused gate also verifies the local completion-review continuation seals
its original request and tools. Both digest and continuation prompts require
a successful saved scheduling mutation for recurring-task amendments; the
opt-in live evaluator rejects one-off-only answers in both forms.

Message search returns a typed notice beside its snippet: pure key rows have an
empty snippet, partial authored text remains searchable, and disclosure/team
filters still apply. The browser exercises the actual shared search-result
builder in every viewer locale and after changing locale. Matching and ranking
continue to use stored content; locale-aware indexing is outside this change.

The focused worker gate includes exhausted resumed retries, both completion-review
lanes, DeepWater failure delivery, and auto-review approval suspension. Browser
fixtures also cover the two structurally classified auto-review fallback notices.

For local transport lifecycle changes, `turbo run test:local-inference-lifecycle
--filter=@nessie/worker` uses the same exported database/encryption environment.
The lease-expiry fixture primes its real notification listener, first observes the dispatcher reading queued state,
then commits its leased notification in the same transaction as the lease, as
the real polling service does. This deterministically exercises the notified
lease clock instead of depending on database read timing.

Email approval Cancel lifecycle is covered by the API `test:conversation-actions`
Turbo gate (with `DATABASE_URL` exported). Real database cases cover hosted,
Gmail, connected mailbox and Clients email: only the original card resolves;
no acknowledgement, continuation, consumed checkpoint or model job is added.
Facebook, SMS and ordinary tool rejection retain their terminal notices.
