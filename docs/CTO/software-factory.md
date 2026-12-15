# A one-ticket software factory pilot

[The CTO brief](CTO.md) sets the direction. This document tests one delivery path after the team has decided what to build. A person can start with a conversation, use several machines and work through T3 without adopting the fixture's workflow.

**Proposal · 15 December 2026.** Tell the CTO what a person should be able to do. Come back to the ticket, open a working change and see which checks passed, which failed and who decides next.

**Begin this pilot with a read-only walkthrough.** It should turn an existing ticket into a proposed test plan and tell the team exactly what it needs to authorize. The [adversarial reviews](factory-research.md#adversarial-review) found blockers for live execution. The revised [contract](factory-contract.md) makes them explicit release gates. No runtime change is included here.

The controlled trial takes **one explicitly chosen native ticket to Testing**. One team, one project, one connected GitHub repository targeting `main`, one shared CTO, one authorized Nessie Computer, one web preview. No automatic backlog pickup, merge, production deployment or production access. Start with an internal fixture repository whose owners can enforce that boundary. Nessie's own repository uses Forgejo and needs a separate adapter before it can be the pilot target.

- [How the ticket, the computer and Builderella work together](factory-contract.md)
- [What the four videos and other engineering teams change about this design](factory-research.md)
- [Current CTO brief](CTO.md) · [Current ticket behaviour](../standards/ticket-work.md) · [Dev](../standards/dev-section.md)

## What the conversation should feel like

In this example the requester also has permission to save the rule and start the ticket. The buttons are proposed actions. A person who already has a shared CTO starts in its project conversation. A new team hires the proposed CTO in **Admin → Agent Store** and starts in a direct chat. Reuse an eligible existing CTO when the team chooses it. Never silently replace an agent or change its instructions.

> **You** · Set up a software factory for Storefront. Start with checkout bugs. I want to try each fix before anyone merges.
>
> **CTO** · I found the Storefront board and two repositories. Checkout runs in the web app. Use that one and leave mobile alone?
>
> **You** · Yes. Start with the bug where retrying a failed payment empties my basket.
>
> **CTO** · I found SHOP-42. I'll use the demo checkout with simulated payments. After a decline, the items and quantities must stay put. Retrying should make exactly one order. Is anything else essential?
>
> **You** · Refreshing the page must keep the basket too.
>
> **CTO** · I can read the repository. The team's computer still needs permission to run a coding session and send the web source to the isolated build fleet. Its owner can approve those separately. **Request access from owner**
>
> **CTO** · The owner connected it. The checkout checks cover declines and duplicate retries. The refresh check is missing. The test owner can add it and confirm it fails on the current version. **Ask test owner**
>
> **CTO** · The test owner added the refresh check. It failed on the current version, as expected. I'll open one pull request, ask a separate reviewer to check it and stop at Testing. No other ticket will start. **Review setup**
>
> **You** · **Save setup**
>
> **CTO** · Saved. SHOP-42 is the only proposed run. **Assign and start SHOP-42**
>
> **Ticket activity** · The unit tests passed, but refreshing after a decline still emptied the basket. The CTO sent the failure back to the developer.
>
> **CTO notification** · SHOP-42 is ready to test. **Open ticket**
>
> **On the ticket** · Build `7bc91d2` kept the basket after a decline and refresh. Retrying twice produced one simulated order. The reviewer found no open issues. **Open preview** · **See evidence** · **Accept this revision** · **Report a problem**

Setup stays with the CTO. The existing work thread holds progress. Server notifications link to the ticket and resolve access when opened. **Dev → Work** shows work across tickets and who needs to act. Reuse these surfaces and the project's board. A link from the board's Project Manager conversation and from Dev Work can open the CTO with the authorized project and board already selected.

## How to set it up by talking

1. **Find what already exists.** Resolve the selected team, requesting member, project, board, ticket types, existing rules and channel binding. Read the project brief, available source connections, repository IDs, permitted session providers, reviewer, preview options and approved recipes through scoped tools. Ask one question only when a choice changes the outcome or access. A name match is a suggestion. For a blank project, propose creating a native board and first ticket through the existing authorized project services.
2. **Agree on the job.** Find duplicates before proposing a ticket. Draft scope, non-goals and the user journey for its description. Commit these edits only after the editor approves them. Propose observable Evals and link the project brief. If a request is broad, propose a same-board epic and small child tickets. Explain the first dependency and ask for one starting ticket. Existing work keeps its owner.
3. **Resolve missing access in place.** Keep one resumable setup proposal. Each missing prerequisite has one owner, one reason and one action. A signed-in owner can finish a protected step and return to the conversation. If someone else owns it, offer a scoped approval request to them with the requester's consent. Show the requester only the permitted result. Never ask for a token, password, pairing code or private log in chat.
4. **Preview the effect.** Show the board, exact ticket, repo and base, source leaving the computer, selected checks and preview audience, writer and reviewer, stop point and what remains disabled. Show a wait or a refusal accurately. Preflight reads metadata and plans jobs only. Running a sample build or creating a preview needs a separate explicit action.
5. **Save, then start.** An organization owner or admin with access to the board confirms the rule through Project Manager's existing services. Read the saved state back. Saving starts nothing. A board editor uses a separate signed-in button to start the ticket. If these are different people, each sees only their own action. Free text, model tool calls and an issue webhook cannot impersonate that click. A returning user can say “continue setup”, “why hasn't it started?”, “pause this” or “show me the change”. Resolve intent with the model, check authority in code and show the actual state.

### A new team's first conversation

Start from the [recruit setup reader](../../packages/team-admin/src/recruits/setup.ts). Derive readiness and who can act from the same records that authorize each step. For a pre-existing agent without a recruit key, call those underlying checks directly. The proposal stores choices and progress, never a permanent “connected” flag.

- No project yet? With a live requester and an explicit [project creator grant](../../packages/runtime/src/builtin-project-operator-tools.ts), the CTO can create a project from its direct conversation after confirmation. Otherwise link to Projects. Creating a project does not add the CTO to it.
- An eligible admin binds the CTO to a standard project room. **Continue in Storefront** transfers only an authorized proposal reference. Keep private messages in the original conversation. [Project operator](../../worker/src/run/project-operator-admission.ts) requires a bound project room, the explicit grant and a live human turn. A callback, approval resumption or ticket run may refresh status, never borrow that authority. Use a fresh signed-in action for each protected write.
- The organization owner or admin grants the CTO [ticket read, comment and move](../../worker/src/run/pa-tools/provisioning-ticket-trigger.ts), checks inherited Eval read access, publishes exactly one valid reviewer declaration and confirms the [trigger](../../api/src/services/agent-trigger-writes.ts). Hiring alone grants none of this. If the name CTO is taken, offer to assess the existing shared agent's team, room, tool policy, reviewer and computer grants. If it is unsuitable, leave it intact and offer a distinct name through the proposed hire flow.
- A repository admin installs the proposed single-repository GitHub App using a new project repository binding. Keep this separate from issue import. [GitHub board setup](../../packages/team-admin/src/github-repository-workflow.ts) can replace columns on an empty board and [issue OAuth](../../packages/board-source-github/src/oauth.ts) has broad scope. Never attach an issue source just to verify a PR.
- The computer owner grants the coding roles and local adapter. A fleet administrator verifies the dedicated controller. A board editor owns the start, names eligible testers and accepts any change of scope. One person can hold several roles.
- The user sees only the next blocking step and the final summary. When setup needs another person, the CTO reports who can act without exposing private resources. Deliver a request to that person's authorized surface, use the existing connection home, and resume from fresh facts when they return. Timeouts leave a visible way to retry or withdraw.

### When something is missing

| What the CTO discovers | The next step |
| --- | --- |
| No connected account or several plausible repositories | Open the project's repository binding, have the owner authorize the right installation, then confirm the immutable repository ID and base. An issue import supplies no factory grant. |
| No computer, coding app, reviewer or reviewed root | Use [Admin → Computers](../standards/setup-flows.md) for pairing, sign-in, root and agent grants. Show machine capacity and hours in Dev → Machines. The owner must accept any new capability revision. |
| No Builderella fleet | Guide the administrator through the dedicated pilot controller and disposable worker setup. Reuse an existing isolated fleet if it meets the same requirements. Keep planning available. A team without a fleet can later choose a separately supported hosted CI path. Never switch automatically. |
| No trusted recipe or preview | Propose the smallest recipe and an isolated, expiring static preview for review in a separate setup change. Explain which paths, tools, data and outputs it needs. Resume after the trusted base contains it. Never execute repository suggestions during discovery. |
| Existing rule, unsuitable board or no permission | Check the chosen type, Review column and existing starts. Explain the precise conflict, offer a disjoint type or a new native board, or route the decision to the responsible admin. Keep unrelated workflows unchanged. |
| Approval denied, session lost or access changed | Preserve the proposal, expire affected confirmations and recheck on return. Offer a narrower alternative. A missing approval leaves the capability off. |

Setup should be a single conversation for a prepared team. New installs, sign-in and grants still require the right person on the right device. Measure both paths separately.

## Build order and release decisions

| Increment | What someone can actually try | Proof required to advance |
| --- | --- | --- |
| 1. Explain readiness | In a test installation, ask the CTO to inspect a project and propose one ticket, Evals, affected components and missing permissions. | Compare an admin in a new team with a non-admin editor on an active board. No project changes, job submission or credential collection during inspection. A second visit resumes correctly. |
| 2. Prove one build | From the conversation, explicitly run one approved baseline recipe against the known base. Show the result on a setup card. | Prove guest separation, a dedicated fleet, a clean worker after each run and a protected static preview. Verify a real Computer-to-Builderella receipt, then interrupt and reconnect. No duplicate work, unrelated source, private log or false success. |
| 3. Deliver one ticket | A board editor starts SHOP-42. Dev and the ticket show the same work. A tester opens the reviewed preview and can report a problem. | In a real CTO conversation, fail the refresh case despite green CI, fix it, push again and invalidate old proof. Test the preview as a second user, deny an outsider and prove that merge and Done stay blocked. |
| 4. Repeat safely | Offer repeat pickup after the first three gates pass. An editor can opt into the combined assignment and column rule. Keep one active writer per project during the pilot. | Show one start for either order of human actions, none for external edits or stale events. Complete two dependent tickets with separate starts and a verified predecessor revision. |
| 5. Expand by evidence | Add independent tickets in parallel, then a separately authorized approval or merge target. Add the Forgejo adapter before running this on Nessie itself. | Demonstrate isolation, queue-candidate checks and stale-head rejection on each host. Deployment requires another opt-in, environment proof and a tested rollback. |

Each increment includes its own typed tools, readback, user-facing failure paths, translated copy, product guide and focused tests. Keep the pilot’s execution controls gated until the real journey works. The advisory CTO can guide discovery independently. The read-only increment can use an existing shared test agent and needs no native change. The isolated launcher and build adapter require a separately built, signed and qualified [Nessie Computer release](../plans/2026-11-05-executor-public-repository.md) and an updated submodule pin.

## From one ticket to a repeatable workflow

After the pilot, the next conversation might be “Take the next three approved checkout bugs. Leave anything touching payment processing for me.” The CTO proposes a finite list of ticket IDs, scope exclusions, dependencies, a concurrency limit and who pays. An eligible editor approves the set and expiry. Adding a label or moving another ticket into the queue cannot enlarge it. Offer **Pause new starts** separately from **Stop this ticket**. Show the reason when the queue is empty, blocked or waiting for review.

1. **Refine before dispatch.** GitHub, support and incident signals may suggest work. Deduplicate by source identity, preserve disclosure limits and ask the editor to admit it. Route unclear changes to a brief or investigation. For a recurring request, save a small project-owned procedure with typed inputs, allowed components, examples, required checks and an owner.
2. **Release work at the rate the team can verify it.** Use a durable, acyclic dependency relation for unattended scheduling. A predecessor must satisfy the specific condition recorded on its edge. A preview may unblock design review. Coding against a predecessor needs a verified base containing that change. Recheck every edge before start and handoff. Run disjoint work in separate worktrees. Serialize changes to the same files or shared contracts and slow starts when the review queue is full.
3. **Watch the PR the team actually uses.** Reconcile review comments, failed checks, base changes, closed PRs and lost events on the original work. Match each finding to a revision and a concrete correction. Reject duplicate and stale callbacks. A release decision names the target and eligible person. Testing, Final Approval, Done on merge and Done on deployment have [different proofs](workflow.md).
4. **Learn from a release.** For a deployment target, verify the deployed digest, run the agreed smoke test and watch the agreed observation window. Retain a known-good rollback revision and a named operator. A regression pauses new starts for that workflow and opens a linked investigation under the same access rules. Rollback requires the project's existing release authority.

For Nessie's [Forgejo queue](../standards/forgejo.md), a ready PR can merge automatically. If a team chooses Testing or human approval, verify a hold from creation that the writer cannot release. A project that [allows automatic merging](review-and-delivery.md#approval-and-delivery-authority) can use the queue from its first PR. Map the reviewed head to the tested queue candidate, merged commit and production receipt. This fixture's rollout and measurements apply to the trial alone.

## How we decide whether it helps

**Fixture stage.** Run SHOP-42 on the synthetic checkout. Require every failure drill to pass. Measure setup completion, abandonment, owner handoffs and time to first usable preview. This stage establishes feasibility only.

**Real-team stage.** Recruit a team with a suitable releasing web repository. If that team is Nessie's own, move the Forgejo adapter ahead of this stage. Before looking at the code, agree on eligible bugs, such as a reproducible UI defect in one component with no migration, account, payment or release changes. Alternate the next 20 eligible tickets between the existing process and the factory, ten each. Use the same active-time timer and the same definition of a usable preview. Include abandoned, blocked and failed attempts. Report counts, medians and outliers with ticket links in the team's private review. The sample is too small to infer a general speedup.

- From the initial request to a usable preview, measure elapsed time, human minutes, permission detours, queue time and first-pass acceptance. Separate setup from repeat work.
- Record repair rounds, review time, flaky checks, compute minutes and total metered CTO, writer and reviewer cost per attempt and per accepted change. Reconcile the work total with session costs to prevent double counting. Mark missing cost data as unknown. Track regressions and reopened tickets for seven days after the team's eventual release.
- Expand only if at least eight of ten reach a tester-accessible preview, median human time falls, and rework and escaped defects do not rise. Require zero unauthorized starts, duplicate writers, wrong-revision handoffs, source leaks or unauthorized merges. A safety failure pauses the pilot immediately. Missing evidence delays expansion.
- At each rejection, the CTO proposes one specific improvement to an Eval, fixture, architecture rule or recipe. A maintainer approves the change separately. Replay the failure before relying on the new check. Review the slowest stage weekly before adding capacity.
