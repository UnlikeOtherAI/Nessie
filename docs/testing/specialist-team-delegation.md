# Specialist team delegation verification

The implementation contract is [specialist teams](../standards/specialist-teams.md).
Its configuration home is **Agent → Sub-agents**; the Agent Designer uses the
same services. [Diagram verification](specialist-team-diagrams.md) covers the
shared chat/tab renderer and local headless browser fixture.

## Automated boundaries

| Boundary | Executable coverage |
| --- | --- |
| Enlistment and current access | `packages/team-admin/test/agent-specialists-db.test.ts`: ownership, cross-organisation refusal, cycles, disabled relationships, revision filtering and historical jobs |
| Revocation and Stop | The same database suite checks mixed specialist/temporary descendants, completed roots and parked work |
| Public ancestry | `api/test/agent-parent-lineage-contract.test.ts` rejects caller-supplied temporary-agent ancestry |
| Checkpoint continuation | `api/test/delegated-system-dm-identity-db.test.ts` preserves durable lineage when resuming delegated work |
| Designer tools | `worker/test/db/specialist-designer.test.ts` exercises the shared editing service and saved presentation reference |
| Queue and return | `worker/test/db/specialist-lifecycle.test.ts` exercises parallel jobs, dependencies, nested return and exactly-once continuation |
| Admission | `worker/test/db/specialist-admission.test.ts` rechecks queued dependency/return evidence and closes revoked parked work |
| Follow-up status | `worker/test/db/specialist-status.test.ts` checks fresh-turn visibility, requester isolation and live result access |
| Family budget | `worker/test/db/specialist-budget.test.ts` checks shared metering under concurrent calls |
| Full execution | `worker/test/db/specialist-run.test.ts` runs the real worker pipeline against scripted inference over HTTP |
| Temporary utilities | Worker delegate/history/inline cancellation tests check tool restrictions, parent cancellation and shared tool metering |
| Ready-made and custom sub-agents | `packages/team-admin/test/sub-agent-templates.test.ts` and `sub-agent-templates-db.test.ts`: the registry, the kept tools, the cheapest choosable level, what adding one makes, once per coordinator, names, private coordinators and who may add |
| The hire tools | `worker/test/db/sub-agent-hire.test.ts`: an agent's own tool only on a live person's turn, never a temporary worker's; the Designer's for any agent the person may edit |
| The chat path | `worker/test/db/sub-agent-hire-run.test.ts` runs hire, hand-over, the researcher's answer and the coordinator's reply through the real executor against scripted inference |
| Agents through MCP | `api/test/mcp-agent-tools-db.test.ts` drives the eight `nessie_agent_*` tools through an MCP client, with their scopes and refusals |

The focused gate for the last four rows is `test:sub-agent-templates`
([focused gates](focused-gates.md)).

Use dedicated disposable Postgres databases outside the checkout. Follow the
[testing standard](../standards/testing.md): export `DATABASE_URL`, build
dependencies through Turbo, and keep global worker pollers isolated from API
fixtures. Ordinary `@nessie/api#test` already waits for worker tests.

```powershell
$env:DATABASE_URL = '<dedicated migrated test database URL>'
pnpm exec turbo run test --filter=@nessie/runtime --filter=@nessie/schemas --concurrency=2
pnpm exec turbo run test --filter=@nessie/team-admin --concurrency=2
pnpm exec turbo run test --filter=@nessie/api --concurrency=2
```

## Live-model acceptance

Scripted inference proves dispatch and lifecycle behavior; it cannot establish
whether a real model chooses the right specialist or produces useful research.
No provider credentials were configured in the implementation environment, so
live-model quality, multilingual judgment, latency and cost comparisons remain
unevaluated.

With a configured provider, ask the Designer to prepare a CTO with a
documentation researcher, project manager and reviewer, giving each explicit
instructions, tools and a model from the current catalogue. Share the researcher
with the project manager. Inspect the saved chart in chat and the Sub-agents tab.
Give the CTO a task requiring independent research, a dependent plan and review;
verify the coordinator reads its roster, chooses suitable specialists, receives
their evidence automatically and synthesizes the result. Repeat in another
language and with an informal or misspelled request. Include a temporary worker
under a specialist and inspect its dashed branch in the selected job.

Compare the actual run ledger, elapsed time and source quality against a direct
coordinator run. A model's name is not proof that it is the cheapest choice.
Record provider/model revisions and observed outcomes without embedding any
credentials in the report.
