# Evidence behind the factory proposal

[Recommended pilot](software-factory.md) · [Implementation contract](factory-contract.md)

## Four videos, four decisions

Reviewed the timestamped English captions and sampled frames from all four links. The Davis and Syntax videos have creator-supplied captions. The Horthy and Browne videos have automatic captions, so treat names and exact wording with care. The timestamps below point to the relevant discussions. The right column gives our design decisions. The demonstrations do not establish a productivity gain for Nessie.

| Source | What to carry into Nessie |
| --- | --- |
| Dex Horthy, [12 Rules for a Software Factory That Doesn't Ship Slop](https://www.youtube.com/watch?v=-NFMsM2y0Vk&t=300s), [testing tools at 11:37](https://www.youtube.com/watch?v=-NFMsM2y0Vk&t=697s) and [team-specific verification at 14:00](https://www.youtube.com/watch?v=-NFMsM2y0Vk&t=840s) | Review and testing become the constraint as coding gets faster. Spend more time aligning on risky changes. Give agents the tools to demonstrate the outcome. Stop opening more work when the reviewer or test environment is saturated. |
| Rody Davis, [Build a “software factory” that doesn’t produce AI Slop](https://www.youtube.com/watch?v=EFejzwBLAVo&t=113s), [parallel audits at 5:00](https://www.youtube.com/watch?v=EFejzwBLAVo&t=300s) and [freshness report at 6:30](https://www.youtube.com/watch?v=EFejzwBLAVo&t=390s) | The demo uses simulated tickets. Keep versioned platform policy and reusable instructions. Separate inspection, changes and read-only review. Pilot a second, maintenance-oriented workflow later that proposes removal of obsolete APIs with evidence for each supported platform. Age alone never proves safe deletion. |
| Theo Browne, [You're using AI agents wrong](https://www.youtube.com/watch?v=q1D90-uGvBg&t=480s), [following review comments at 29:55](https://www.youtube.com/watch?v=q1D90-uGvBg&t=1795s) and [nightlies at 44:30](https://www.youtube.com/watch?v=q1D90-uGvBg&t=2670s) | Capture non-negotiable outcomes separately from implementation suggestions. Route validated feedback to the original writer. Bound repairs, retain dissent and give testers a preview before expanding exposure. A quiet review bot cannot certify a feature. |
| Adam Jacob on Syntax, [WTF is a Software Factory?](https://www.youtube.com/watch?v=aYz9G3__Z4g&t=270s), [black-box tests at 16:00](https://www.youtube.com/watch?v=aYz9G3__Z4g&t=960s), [architecture at 42:30](https://www.youtube.com/watch?v=aYz9G3__Z4g&t=2550s), [independent acceptance at 34:17](https://www.youtube.com/watch?v=aYz9G3__Z4g&t=2057s) and the [episode transcript](https://syntax.fm/show/1049/wtf-is-a-software-factory/transcript) | Turn repeated operations into typed tools with durable results. Put the team's architecture in the project brief and test the product from outside. Route specialized checks by the actual change. |

## Additional research

- [OpenAI Symphony specification](https://github.com/openai/symphony/blob/main/SPEC.md) treats the tracker as work input and separates dispatch, isolated workspaces and reconciliation. Nessie already has a work record, so extend its dispatcher and receipts instead of polling a second queue.
- [Stripe's Minions](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2) combines ordinary code for predictable steps with agent judgment for implementation and repairs. A typed operation should decide which checks are required. The CTO should explain the result and decide when to ask a product question.
- [StrongDM's factory](https://factory.strongdm.ai/) uses scenarios kept outside the implementation and simulated services. Use a test payment provider and a separately controlled recovery test first. Its unattended review policy would conflict with the pilot's human acceptance goal.
- [OpenAI's harness engineering report](https://openai.com/index/harness-engineering/) describes making an application and its diagnostics accessible per worktree. For Nessie, give the tester a usable preview and the reviewer a short reproduction with scoped evidence.
- [GitHub's secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use) describes the risks of running untrusted changes on persistent workers. Apply that threat model to every recipe that runs candidate code. Inspect [branch protection](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches), including bypass roles, before admitting a publisher. The isolation test precedes the first real submission.
- [DORA's 2025 research](https://dora.dev/insights/balancing-ai-tensions/) associates higher AI adoption with both more throughput and more instability. [METR's 2026 experiment update](https://metr.org/blog/2026-02-24-uplift-update/) explains how selection effects and concurrent work complicate estimates. Include refusals and rework, time the human contribution and avoid promising a speedup.

## Builderella evidence

Inspected Builderella at `b9e1e71` and the installed 0.1.0 controller interface. The [local bridge](https://github.com/UnlikeOtherAI/builderella/blob/b9e1e71b91733e0b09e7327158cc2e413232f110/docs/agents.md) reads the submitting machine's worktree. [Fleet operations](https://github.com/UnlikeOtherAI/builderella/blob/b9e1e71b91733e0b09e7327158cc2e413232f110/docs/operations.md) separate admin, developer, viewer and worker credentials. [Recipe policy](https://github.com/UnlikeOtherAI/builderella/blob/b9e1e71b91733e0b09e7327158cc2e413232f110/docs/recipes.md) can constrain a request. The job digest alone excludes some placement and network choices. [Component submissions](https://github.com/UnlikeOtherAI/builderella/blob/b9e1e71b91733e0b09e7327158cc2e413232f110/docs/components.md) explain shared inputs, partial submissions and cache provenance.

The [Builderella project overview](https://github.com/UnlikeOtherAI/builderella/blob/b9e1e71b91733e0b09e7327158cc2e413232f110/README.md) distinguishes resource containment from full VM or container execution. For the pilot, an operator must supply disposable isolation separately.

On 15 December, a read-only `plan_job` on Maxis for Nessie's `lint` recipe considered nine workers and found three immediately eligible. Other placements hit capacity, shared host limits or the LAN boundary. That observation shows why the CTO should distinguish a temporary wait from an ineligible machine. No source was uploaded by that plan. It proves neither worker isolation nor the proposed Nessie integration.

## Adversarial review

Both reviewers opposed starting live execution from the first draft. These are design changes following review. Neither reviewer certified the revised plan or a running system.

| Challenge | Decision and proof still owed |
| --- | --- |
| Fable and Neon found that a native coding session can inherit the owner's authority and that Builderella's resource limits cannot isolate candidate code. | Require separate guests for writer and reviewer, an operator-isolated pilot controller and disposable workers. Prove the writer cannot reach credentials or change verification. A new Nessie Computer release is required. |
| Fable found that a prepared chat button runs as the agent, and that an offline writer may keep acting. | Require a distinct session-only start and sole server publisher. Race a stop against a push and reconcile the observed branch before takeover. |
| Neon found that hiring, granting tools, saving a rule and starting a ticket have different owners. Attaching an issue source may remove Review. | Test an empty team, a non-admin editor, a duplicate CTO and an automated board. Bind a repository independently and preserve board configuration. |
| Both challenged the lifetime of the preview. Neon also found that testers may have no permission to steer work. | Deliver an isolated static preview and a revision-specific result action. Reopen after worker cleanup, test revocation and prove a report cannot initiate a repair. |
| Neon challenged mutable Evals, repair counting and the proposed historical baseline. | Freeze approved criteria, fence agent edits, test the third repair refusal and separate fixture qualification from a prospective comparison on real work. |

Retain structured Builderella receipts even for one component. A fixed selection keeps the first run simple and supports reconciliation after a lost response. Defer dynamic change detection to the monorepo stage. Keep the existing ticket start event with a dedicated authorization check. A second generic card or event dispatcher would duplicate admission logic.
