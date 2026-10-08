# DeepWater progress card

The existing research chat card, Knowledge research row and brief dialog own
research progress. The requested stages are Setup, Search, Research, Compile
summary and Compile final report. A summary-only request has four stages.
The production surfaces now share `ResearchRunOutcome` and `ResearchProgress`
for these rows; the existing Start bar's output choice is stored with the brief
draft and sent through the existing launch contract.
Setup describes actual preparation and planning before source acquisition; it
requires upstream evidence like every other stage. Saved
summaries remain reachable while the final report is compiled and after its
failure or cancellation, subject to the existing viewer authority.

## Preview

The existing research-brief fixture accepts `?stagePreview=setup`, `search`, `research`,
`summary`, `overlap`, `final`, `completed`, `summary-only`, `failed` or `cancelled`.
It renders the shared stage list with mock state; opening a summary uses the
shared dialog and Markdown renderer. This preview does not prove backend
progress, document persistence or permission checks.

With this worktree's ports set, run
`pnpm --filter @nessie/admin exec node e2e/research-brief/stages-preview-run.mjs`
on Minis. It captures every state at 1280 and 390 px and opens the saved summary
in every state that carries one. `RESEARCH_CARD_SCREENSHOT_DIR` optionally
keeps screenshots outside a disposable checkout. The preview contains no
timer-generated progress. Stages render independently: multiple stages may
be active together, and an active stage never implies earlier stages finished.
The badge names the active work, including final compilation while the saved
summary remains available.

The focused rendering and reconciliation gate is
`DATABASE_URL=… pnpm exec turbo run test:deepwater-research --filter=@nessie/admin --concurrency=2`.
It covers the shared stages, production outcome rows and summary links through
later failure/cancellation, summary-only completion, existing brief/outcome
rendering, delayed initial reads superseded by terminal realtime updates, safe native HTML table parsing and edit/reopen fidelity, source-restricted
document sessions, delayed previous-thread reads, and zero-watermark edit
snapshot recovery, and direct public composition without snapshot reads. The
browser also exercises the real document controller and popup over fixture REST:
two active edits followed by authoritative Saved bytes at desktop and phone
widths. This does not prove production persistence or live provider execution.
The stored summary-only choice and uncertain Start key are covered by
`deep-water-brief-sent-action.test.ts` and the existing
`test:e2e:research-brief` fixture, which changes the actual Start selector,
retains that choice after a failed planner reply, loses a Start answer, reloads and compares the entire replayed request body on
desktop and phone. Browser verification of the production wiring is required
before delivery. The original preview screenshots remain
layout evidence, not production wiring acceptance.

## Production wiring fixture

`pnpm --filter @nessie/admin test:e2e:research-stages-real` starts its own real
API, embedded worker and admin on the worktree's ports with an isolated migrated
database. The existing seed projects producer status facts and the canonical
watch imports the summary through real storage, authority and native Markdown
projection. Only Ledger's status/report replies and identity signer are doubled;
no paid research or model intent is simulated. At 1280 and 390 px it follows the
production card into the saved summary, returns, reloads the card and document,
preserves the link after final failure or cancellation, completes all five full-mode
stages into a separate persisted final report, and finishes summary-only through one
normal report import with four visible stages. This proves local wiring and
stored bytes. The shared reader and editor preserve native HTML tables through
one table schema; unsupported HTML and executable attributes remain outside
the parser’s schema. Standalone group summaries and reports belong in the requester’s
My Docs within the research team; the card is the doorway, and another viewer
still needs ordinary private-document access. Project-bound groups retain
Project Documents. Live upstream planning and acquisition remain separate acceptance.

For a bounded terminal-success follow-up, set `RESEARCH_STAGES_SCENARIO=full-success`
with the same command. The default journey retains every early-summary, failure,
cancellation and summary-only assertion and also runs full completion.

## Local verification receipt — 8 October 2026

All commands below ran headless or through Turbo on Minis, using the dedicated
worktree and exported isolated database URL. Revisions identify the exact tested
source; later fixture-only commits retain those runtime bodies.

| Gate | Tested revision | Result |
| --- | --- | --- |
| Worker build | `81d1e8d38` | 32/32 tasks, cached |
| Worker DeepWater database gate | `d800bc78c` | 105/105, zero skips |
| Full admin unit suite | `81d1e8d38` | 2407/2407, zero skips |
| API/worker/admin build, typecheck and lint | `81d1e8d38` | 119/119 tasks |
| Focused admin `test:deepwater-research` | `f5fbfd908` | 123/123, zero skips |
| Latest Details source admin typecheck/lint | `d5560a82b` | 11/11 tasks each |
| Latest fixture admin lint | `59a2285b5` | 11/11 tasks |
| Real research stages | `f0089605d` | 1280/390: Setup, overlapping active stages, early summary, reload, failure, cancellation, summary-only |
| Real full-success follow-up | `b75efc18c` | 1280/390: five ticks, distinct persisted summary/final links, report reload and Back |
| Shared document reader | `b75efc18c` | 1280/390: existing query link, hierarchy, canonical routes, reload, Back/Forward, citations and native content |
| Real reminder Details | `d5560a82b` | 1280/390: exact thread, sections, reload, Back, persisted cancel, visible Cancel and no horizontal overflow |
| Todo chat and detail | `59a2285b5` | 1280/390: actual spin, reduced motion, terminal refetch, waiting notes, ticks and reload |

Todo DOM evidence records `animationName: spin`, `animationPlayState: running`,
`animationDuration: 1s`, and `none` under reduced motion, in both owning surfaces.
Every final browser flow reports zero page errors; Todo and the shared reader
also assert zero console errors and unhandled fixture requests. Intermediate
fixture failures remain archived and are not counted as passes.

Logs and screenshots are outside disposable worktrees in
`fullsend-evidence/research-card-live-2026-10-08`, under
`todo-81d-gates`, `final-f5fb-browser`, `final-f008-browser`,
`final-b75ef-browser`, `final-d5560-browser` and `final-59a228-browser`.
The production research and reminder journeys use real local API/database paths;
research doubles only Ledger status/report and the identity signer. Todo and the
shared reader double HTTP/activity boundaries while rendering production
router/components/cache/CSS. No paid research, live model status creation,
production deployment or upstream execution is established by these checks.
