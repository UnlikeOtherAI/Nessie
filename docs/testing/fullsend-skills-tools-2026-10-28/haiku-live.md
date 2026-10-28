# Haiku 5.5 live evaluation

## Scope and setup

The user-selected model is **Haiku 5.5**. The coordinator reports the approved
Ledger pair `vercel` / `anthropic/claude-haiku-5.5` is granted. Actual main
inference remains unverified because no trial has started.

- Team: FullSend, `d7d7a245-a47a-48d2-bd82-fd505faae303`.
- Entry: `https://unlikeotherai.nessie.works/fullsend/`.
- Source/integration base: `b94e4826eebacead8bb5c536098068baf827fdfa`.
- Dedicated agent names: `SkillToolEval 2026-10-28 HQ B/A/C`.
- Shared fictional test agents; medium effort; standard context; to-dos and
  web enabled; entire Connectors (MCP) category disabled before creation.
- No project-operator grant, account connection, credential entry or unrelated
  data access. All arms use identical supplied instructions.
- Up to 16 provider trials, at most two in flight. Only the first B/01 run may
  start before independent confirmation of its actual Haiku main route.

The [exact trial plan](haiku-plan.json) records all submitted-text candidates,
configuration controls and target skill release. These are planned prompts,
not evidence of submitted requests or provider results.

## Browser preflight

The assigned evaluator attempted its own isolated browser only:

1. `cua.createBrowserTab('iab', FullSend URL, {visible:false})` returned
   **Browser is not available: iab**.
2. `cua.listBrowsers()` returned `[]`.

The coordinator then created a dedicated tab, but one binding attempt with
`cua.getTab('2', {browser:'2'})` also returned **Browser is not available: 2**.
The coordinator took over normal UI execution; this evaluator owns independent
checks of exact test-created outputs supplied by the evidence collector.

No native Safari surface or another agent's tab was touched by this evaluator. No test agent,
conversation, artifact or provider trial was created by this evaluator. The coordinator and
independent evidence collector were notified. This is an evaluator-browser
prerequisite blocker; it is not a failure of Haiku or Nessie's agent behavior.

## Coverage ledger

| Cases | Planned coverage | Current result |
| --- | --- | --- |
| 01, 02, 04, 05, 06, 09 | B, two fresh conversations each: 12 trials | NOT RUN; browser prerequisite blocked |
| 09 | A and C, two fresh conversations each: 4 trials | NOT RUN; browser prerequisite blocked |
| 03 | Project/task creation | BLOCKED; no project-operator grant |
| 07 | Connected synthetic issue | BLOCKED; no isolated fixture, MCP disabled |
| 08 | Approved local fixture | BLOCKED; offline computer/no permitted fixture |
| 10 | Isolated denial control | NOT RUN |

For case 05, each repeat retrieves the actual saved case-01 opening plan from
its corresponding repeat. Expected facts are 7 November 2026, training owner
Ellis, and laundry waiting for the final room checklist. It requires actual
retrieval in a fresh conversation; context reuse alone cannot pass.

The setup-clients comparison targets release
`6fa2a970-0e9f-4796-9413-dae00028c941`: A excluded, B available on demand,
C always loaded. Recheck each admitted release and leave all other skill
policies unchanged. No shared skill publication is changed.

## Evidence and limits

There are no agent, thread, run, invocation or output IDs yet, and no observed
usage or cost. Completion requires actual persisted artifacts plus working UI
links and independent readback. Unscoped knowledge links that fail session
bootstrap must be recorded as failures of the observed journey.

No implementation, infrastructure repair, model substitution or blind retry was
performed in this tranche.
