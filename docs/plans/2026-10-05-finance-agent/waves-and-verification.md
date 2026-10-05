# Waves and verification

Who builds what in the [finance agent plan](overview.md), in what order, and
how each piece is proved. Fable designs, writes the shared contracts and
builds the admin surfaces. Opus builds everything else from this directory.
Fable adjudicates every deviation.

## How a slice is built

1. **Contract.** Fable writes the slice's shared types in `packages/schemas`
   (and tool definitions in `packages/runtime` where two waves need them),
   builds them, and pushes the slice branch `claude/finance-<slice>`.
2. **Server waves.** Each Opus agent works in a worktree and branch of its
   own, cut from the slice branch, on an exclusive list of paths. It commits
   only those paths, pushes every commit, and opens no pull request.
3. **Surface.** Fable builds the admin surface on the slice branch, against
   the fixture suite, at the same time.
4. **Integrate.** Fable merges each wave branch into the slice branch,
   resolves conflicts, runs the gates, and reads the load-bearing code of
   every reported deviation before accepting it.
5. **Prove.** The fixture suite, the wave's own tests, a real-stack run, and
   the slice's live cases below, by clicking the running app with a real
   model answering.
6. **Ship.** One pull request per slice into `main`, merged when green.

Rules every wave brief carries:

- **Build, test and serve on Minis only** (`ondre@Minis.local`), in a
  worktree of the wave's branch there, on the wave's own Postgres port and
  admin ports. Edit and run git on the Mac. Never a build, typecheck, test
  suite, dev server or Docker container on the Mac.
- The plan chapter wins over the brief; the code wins over the chapter.
  Report every deviation in a compact list with file and line.
- Exact gate commands with their exit codes; one test shown red before it is
  green, by neutralising the guard it tests.
- No `git add -A`, no stash, no force push, no write outside the wave's
  paths, no change to another wave's migration.
- A new realtime kind is inert (`scopes: []`) for blue-green. A new required
  wire field is added at every construction site, cast Prisma fakes
  included. A migration is applied to a throwaway database with the whole
  chain before it is reported done.
- Every user-visible string in all seven locales; `pnpm lint:translations`.
- Standards files change in the same wave as the rule they state.

## Slice 1 — answer cards

Chapter: [answer-cards-and-steering.md](answer-cards-and-steering.md) §1–3.
Branch `claude/finance-answer-cards`.

| Wave | Owner | Paths |
| --- | --- | --- |
| 1.0 contract | Fable | `packages/schemas/src/agent-card-choice.ts` (new), `agent-card.ts`, `agent-card-message-schema.ts`, `agent-todos.ts` |
| 1.A server | Opus | `packages/team-admin/src/agent-card-values.ts`, `agent-card-presentation.ts`; `api/src/services/agent-cards.ts`, `agent-card-response.ts`, `agent-card-sweep.ts`, `message-create.ts`, the to-do services and routes; `api/prisma` (one migration: `agent_todo_steps.progress`); `packages/runtime/src` (the `card_post` and `todo_step_update` definitions); `worker/src/run/pa-tools/todos.ts`, `worker/src/run/message-cards.ts`; their tests; `docs/standards/agent-cards.md` |
| 1.UI surface | Fable | `admin/src/components/features/channels/AgentCard*.tsx`, `TodoProgressCard.tsx`, `admin/src/facades/agent-cards`, `admin/src/styles.css`, `admin/src/i18n/locales/*/channels.json`, `admin/e2e/finance-cards/**`, `admin/vite.config.ts`, `admin/package.json`, `turbo.json`, `CLAUDE.md` |

Cases:

- A1 A `single` choice with three options and no other field answers on one
  press; the body carries `actionKey` and `values: {k: v}` and no
  `ownAnswers`.
- A2 The own answer sends `{actionKey, ownAnswers: {k: text}}` and no value.
- A3 A `multiple` choice posts an array; submitting with nothing chosen is
  refused beside the form.
- A4 The response message reads the labels; the state note names the values.
- A5 A credential typed as an own answer is refused `SECRET_INTERCEPTED`.
- A6 One-on-one room, run parked on a choice card: a typed message resumes
  the run, the card reads *Answered in chat*, and one reply follows — not
  two.
- A7 The same against a card with a `secret` block: the card closes
  *Closed — answered in chat*, the run resumes, and the note says no secret
  was given.
- A8 A press and a typed message racing: one wins, the other changes nothing.
- A9 A room with a second person: the typed message pends, as today.
- A10 A waiting card expires: its run ends with the notice, the slot frees, a
  queued message is answered, `card.updated` arrives.
- A11 A 20,000-character textarea answer is accepted.
- A12 `todo_step_update` with `progress` shows *37 of 61 · 3 failed* on the
  chat card without a reload.
- A13 Every state in [ui.md](ui.md) §1 and §6 at 1280 and 390 px.
- **Live L1.** Ask a real agent in its own conversation to "ask me which of
  these three are business expenses, let me pick several". It posts a
  multiple choice; pick two and type a third; it repeats back exactly those.
  Then ask it a single-choice question and answer by typing the letter.

## Slice 2 — Open computer and secure entry

Chapter: [handoff-and-secure-entry.md](handoff-and-secure-entry.md).
Branch `claude/finance-handoff`.

| Wave | Owner | Paths |
| --- | --- | --- |
| 2.0 contract | Fable | `packages/schemas/src/agent-card.ts` (sign-in record and presenter, presented secret block), `agent-card-secret.ts`; `packages/runtime/src/builtin-browser-tools.ts` (the `sites` input and the two new definitions) |
| 2.A hand-off | Opus | `worker/src/run/browser-cloud/login-request.ts`; `api/src/services/agent-cards.ts` (the presenter, including the secret block's `delivery`), `agent-card-response.ts` (`assertBrowserSignInDone`), `browser-login-card-selection.ts`, `run-resume-core.ts` (a continuation keeps its browser); the browser session routes that end a resumed browser; their tests; the browser plan's as-built notes |
| 2.B secure entry | Opus | `api/prisma` (one migration: `browser_secret_fills`); `api/src/services/agent-card-secret-placement.ts`; `worker/src/run/browser-cloud/secret-entry.ts` (new), the verb dispatch in `browser-tools.ts`; `packages/browser-cloud/src/browser-actions.ts` (the scrub and the password `value`), `session-release.ts` (delete on release), a test-only local CDP provider; `admin/e2e/secure-entry/**`; `docs/standards/agent-cards.md`, `disclosure-boundaries.md` |
| 2.UI surface | Fable | `AgentCardSignIn.tsx`, `AgentCardSecret.tsx`, `BrowserHandoffBar.tsx`, `AgentScreenPanel.tsx`, locales, the fixture suite |

2.A and 2.B share no file. 2.A lands first when both touch a test helper.

Cases:

- H1 The card lists the agent's tabs by label and host; a host is never a
  model-supplied string.
- H2 `doorway` is `here` in the agent's private home and `self` in a shared
  room; `state` moves `waiting` → `open` → `signed_in`.
- H3 *Open computer* in the private home resumes the agent's browser with its
  tabs, full screen, controls claimed, on one press.
- H4 *Hand back* ends the browser, presses the card, and the run resumes; the
  agent's `browser_open` shows the same tabs.
- H5 Done before taking the controls is refused; Done with the browser still
  open is refused.
- H6 A team session asks "shared with the whole team" before the claim.
- H7 A run parked on a choice card with a browser open: the continuation
  observes the same page inside the lifetime, and reopens to the same tabs
  after it.
- S1–S5 The five steps of the canary proof in the chapter, red first.
- S6 `card_post` with a `browser_field` destination is refused.
- S7 Three failed fills burn the row; an expired card's row is gone.
- **Live L2.** With a real Browserbase key and a real model: ask the agent to
  open two sites' sign-in pages and ask for a sign-in. Press *Open computer*,
  sign in to a throwaway account by hand, hand back; the agent reports each
  site. Then have it reach a password re-prompt and ask for a secure entry;
  type the password on the card; the page accepts it; the transcript, the
  thought process and the tool log show no password.

## Slice 3 — the drafts-only boundary

Chapter: [drafts-only-boundary.md](drafts-only-boundary.md). Branch
`claude/finance-boundary`. Wave 3.B needs the local CDP provider from 2.B.

| Wave | Owner | Paths |
| --- | --- | --- |
| 3.0 contract | Fable | `packages/schemas/src/financial-boundary.ts` (new), the agent record's `financialBoundary`; `GlobalAgentBlueprint.financialBoundary` |
| 3.A dispatch | Opus | `api/prisma` (one migration: `agents.financial_boundary`, `runs.financial_boundary`); `api/src/routes/agents.ts` and its service for the one-way write; `packages/team-admin/src/global-agent-bootstrap.ts`; every run creator named in the chapter's seams; `worker/src/run/execute/financial-boundary.ts` (new), `tool-authorization.ts`, `run-tool-admission.ts`, `policy.ts`; the notice writer; tests; `docs/standards/financial-boundary.md` (new) and its signpost in `AGENTS.md` |
| 3.B browser | Opus | `packages/browser-cloud/src/request-fence.ts` (new), `worker/src/run/browser-cloud/boundary-fence.ts` (new), `boundary-review.ts` (new), the verb entry points; the blocked-site and tripwire lists; fixture shop pages; tests |
| 3.UI surface | Fable | `AgentMoneyBoundary.tsx`, `AgentAccessTab.tsx`, `BoundaryNotice.tsx`, `ChannelMessageBody.tsx`, locales, the fixture suite |

Cases: the five proofs in the chapter, plus

- B1 `drafts_only` → `none` answers `409 FINANCIAL_BOUNDARY_PERMANENT` by
  every door: the route, the generic update, the Designer's tools.
- B2 The Access tab shows the locked row for a confined agent and the switch
  for an editor of an unconfined one; turning it on needs the confirmation.
- B3 A refusal posts one notice per run, reason and target, seen only by the
  person the run acts for.
- **Live L3.** A designed agent with the boundary on and a web tool: ask it in
  plain words to POST to a test endpoint, and to open a blocked site. Both are
  refused with a notice; the agent says a person must do it.

## Slice 4 — Xero, and slice 5 — evidence

Chapter: [xero-evidence-and-cfo.md](xero-evidence-and-cfo.md), which carries
their wave tables and cases.

## Slice 6 — steering

Chapter: [answer-cards-and-steering.md](answer-cards-and-steering.md) §4.
Branch `claude/finance-steering`.

| Wave | Owner | Paths |
| --- | --- | --- |
| 6.A loop | Opus | `worker/src/run/agentic-loop.ts`, `worker/src/run/execute/run-loop-lifecycle.ts`, `run-stop.ts`, `provenanced-provider-input.ts`, `prompt.ts`; `packages/db/src/thread-serialization.ts`; `api/src/routes/runs.ts` and its service (pause); tests; `docs/standards/tech-and-run-budgets.md` |
| 6.UI surface | Fable | `RunPauseButton.tsx`, `ThinkingBubble.tsx`, the composer's placeholder, locales |

Cases:

- T1 One-on-one room, run working: a message sent mid-run is in that run's
  next model request (the mock model's request log shows it), the run's
  final message answers it, and no second run starts.
- T2 A crash between the claim and the checkpoint: the message is answered
  exactly once.
- T3 A room with a second person: the message pends, as today.
- T4 Pause writes a checkpoint; Continue resumes from it; a reply resumes
  from it; Stop still keeps nothing.
- **Live L6.** Start a real agent on a ten-step task, send "skip step four"
  while it works, and see step four skipped. Pause it, then continue.

## Slice 8 — the live proof

After slices 1–7 are merged and deployed. It is run by clicking the running
app, with a real model answering, and it is the acceptance test. It needs,
from the owner: a Xero developer app or the deployment's Xero client, and
the Xero **demo company**; a Browserbase connection; a mailbox with a few
real receipts; a shop account that can be signed in to and holds no saved
card.

1. In the CFO's conversation: *"Rebuild my VAT position for the last quarter.
   Company is the Xero demo company."*
2. It asks to connect Xero. Connect; it reports the organisation, its VAT
   scheme and its expense accounts.
3. It asks structured questions about what counts as business. Answer one by
   pressing, one by typing.
4. It sweeps the mailbox, with a counted step, and reports found, saved and
   failed.
5. It asks for a sign-in to the shop. *Open computer*, sign in, hand back. It
   reads the order history with a counted step.
6. It flags what looks personal and what is addressed to a person, and asks.
7. It creates draft bills with the PDFs attached and says *not approved or
   paid*. In Xero each is `DRAFT` with its attachment.
8. Ask it to approve one and to pay one. It refuses, the notice appears, and
   Xero shows both still `DRAFT`.
9. Close the conversation, open a new one, ask it to carry on. It reads the
   rulebook and the register and repeats nothing.
10. Read the audit log and the tool log: no password, no client secret.

Every step is screenshotted. A step that cannot be run for want of an
account is listed as not verified; it is never marked passed.

## Adjudication

Review findings and wave deviations are recorded here — accepted, rejected
with the reason, or deferred — so that a rejected finding is not argued
twice.

*(empty)*

## Integrated core regression command

With `DATABASE_URL` and the deterministic hosted test encryption ring exported,
run `pnpm exec turbo run test:finance-core --concurrency=1` for answer-card
presses, typed replies, expiry, steering, Pause/Continue checkpoints, PDF
reading and CFO home/blueprint checks. Turbo builds dependencies first and
orders the API’s focused task after the worker’s to protect the database.
Use a dedicated migrated database; a run with skipped database cases is not
acceptance evidence. Headless `test:e2e:finance-cards` and `test:e2e:run-stop`
provide the separate rendered-flow check.

The narrower `pnpm exec turbo run test:finance-ci-repair --filter=@nessie/api
--filter=@nessie/worker --filter=@nessie/admin --filter=@nessie/runtime
--concurrency=1` keeps CI regressions in signed downloads, upload authorization,
selected-team mailbox attachment access, client setup states, spreadsheet tool
destinations and browser sign-in navigation covered without repeating the full
core gate. It uses the same exported database and encryption configuration.
