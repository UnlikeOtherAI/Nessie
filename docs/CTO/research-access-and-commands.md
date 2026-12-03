# Claude Ship research: access and commands

Source: the project owner’s supplied ChatGPT research, dated 2 December 2026. First-person statements, prices, versions, limits and experiments below belong to that report. Its original paste omitted some link destinations. Use the [CTO plan](CTO.md) for Nessie decisions.

You are not locked out of the whole thing with a personal account. The hosted Claude Ship service is available on Team and Enterprise, while individual Claude Code users can use /ship, /steward, local reviews, and cloud PR auto-fix. Those options provide substantial parts of the workflow, with different execution and billing arrangements.

I searched the announcement, detailed documentation, engineering posts, current release notes, public source code, GitHub issues, discussions, and independent tests. The documentation contains considerably more than the announcement—and some official pages already contradict newer releases.

This is the fullest useful picture I could verify as of 2 December 2026.



## 1. What you can use with your personal account

Assuming your personal account is Pro, Max, or Ultra, these are the relevant options:

| Capability | Personal account? | What you get |
| --- | --- | --- |
| Hosted Code Review | No | Automatic repository reviews managed by your organisation. |
| Hosted PR Steward | No | A cloud agent that maintains PRs across selected repositories. |
| Hosted Claude Approvals | No | Repository policy evaluation and permitted bot approvals. |
| Local /ship | Yes, through Claude Code | Prepare/open a PR, review it, then watch and fix it. |
| Local /steward | Yes, through Claude Code | Watch an existing PR without the initial creation/review steps. |
| Cloud Auto-fix / /autofix-pr | Yes | Continue addressing CI failures and comments after you close your laptop. |
| /code-review ultra | Yes, subject to availability | A deeper cloud review using multiple agents, with separate pricing. |

The hosted agents require Team/Enterprise access; an ordinary API key does not unlock them. The other routes are documented separately.

You also do not need an Enterprise contract

The current Team minimum is two members:

| Seat type | Monthly billing | Annual billing |
| --- | --- | --- |
| Standard | $25/person/month | $20/person/month |
| Premium | $125/person/month | $100/person/month |

Therefore, two Standard seats cost $50 monthly, or $480 annually. These are published US prices before taxes; UK checkout prices and tax treatment can differ. Standard seats include Claude Code. Hosted Ship usage is charged separately.

For you and Jakub, that is a plausible business route if you want the managed service. Team requires a business email for its creator and is intended for an actual team. You can keep your personal account separate during setup.

## 2. What Claude Ship actually is

Claude Ship launched on 23 November 2026. It combines three components:

* Code Review: finds problems.
* PR Steward: works on fixes.
* Claude Approvals: determines whether the repository’s approval policy has been satisfied.

Code Review was already generally available; Steward and Approvals launched in beta. The suite can handle code written by people or agents, and using Claude Code to write that code is not a prerequisite.

The conceptual workflow is:

```mermaid
flowchart TD
    PR["GitHub pull request"] --> R["Code Review"]
    PR --> CI["CI checks"]
    R -->|"Findings"| S["PR Steward"]
    CI -->|"Failures"| S
    S -->|"Fix commits"| PR
    R --> A["Claude Approvals"]
    P["Repository approval policy"] --> A
    A --> G["GitHub branch rules"]
    CI --> G
    H["Human approvals, when required"] --> G
    G -->|"Requirements satisfied"| M["Merge or merge queue"]
```

GitHub’s rules remain the final enforcement mechanism. Approvals only blocks merging where its check is required. With auto-merge or a merge queue, a sufficiently permissive policy can result in a merge without anyone taking another action.

My assessment: the product’s main value is coordinating the work after code generation—review feedback, repairs, approval requirements, and repeated updates—under a shared repository configuration.

## 3. How /ship works on your own account

Anthropic’s practical guide describes this sequence:

1. Commit pending work, if appropriate.
2. Push the branch and create a PR.
3. Review it using /code-review.
4. Fix findings it judges valid.
5. Keep watching for failing checks, conflicts, and review comments.

The watch runs in your session, uses your GitHub identity, and consumes normal plan usage or API billing. It can continue for up to seven days, with one watch per session. The guide describes escalation after three unsuccessful pushes for the same issue.

Requirements and commands

The documented minimums are Claude Code 2.1.330, GitHub CLI 2.63, and Git 2.38 for merging updates. The latest published release I found was 2.1.334, dated 1 December.

| Command | Purpose |
| --- | --- |
| /ship | Create/review the PR and start watching. |
| /ship high 41 | Work on PR 41 with high review effort. |
| /steward 41 | Watch an existing PR without the initial review. |
| /ship +my-lint-bot | Include feedback from an additional bot. |
| /tasks | Inspect the watch. |
| /ship stop | Stop it. |
| /ship terms | Read the command’s operating limits. |

Keep the session open, the computer awake, and the relevant branch checked out. Auto permission mode enables unattended work; manual modes can pause for permission.

The major restriction for your agent setup

Another agent cannot simply launch /ship headlessly.

The troubleshooting documentation says it must start from a command a person types at the interactive prompt. It refuses initiation through claude -p, a program, another session, a queued message, or merely accepting a suggested prompt.

The ongoing watch also does not start on native Windows, in a detached/background session, or in bypassPermissions. Current versions also restrict plan-mode invocation. Windows can still get the initial PR creation/review without the watch. Third-party provider and gateway sessions require 2.1.331+.

For your many-agent workflow, that makes /ship a useful developer command, but a poor foundation for a central unattended PR scheduler.

Its automatic commit behaviour deserves attention

When creating a PR, /ship can include all uncommitted work, including new files. Inspect git status first. There are exclusions for certain credential-looking filenames and instruction/configuration files, and public repositories have stricter commit behaviour. The secret checks are based on filenames; a file-read deny rule does not necessarily exclude a file from a commit.

The local watch’s commits and pushes also bypass repository Git hooks. Any indispensable validation therefore belongs in your CI and branch requirements.

## 4. Personal-account alternatives that may suit you better

A. Cloud PR auto-fix

This is particularly relevant if you want the agent working while your laptop is closed.

With the Claude GitHub App installed, you can enable Auto-fix on a cloud-session PR, ask from mobile, paste an existing PR URL into a session, or invoke:

/autofix-pr

It starts a cloud session that responds to CI failures and review comments. Clear fixes can be pushed automatically; ambiguous or substantial architectural requests are escalated. Cloud sessions count against your normal plan usage, with no separate cloud-VM fee listed.

The limitation: it cannot independently detect a new merge conflict caused by the base branch advancing, because that does not produce the webhook it relies on. You need to ask it to resolve that conflict. It also cannot take over a PR already watched by hosted Steward.

B. Local review, including programmatic use

/code-review is available through ordinary Claude Code usage and can target a branch, PR, path, or commit range:

/code-review high 1234
/code-review --fix
/code-review --comment 1234

Interactive reviews use a separate-context subagent. Unlike /ship, local review can also run through non-interactive -p execution.

One operational detail: background --fix edits may sit outside the main session’s rewind checkpoints. Use Git commits when you want a reliable restoration point.

C. Deeper cloud review without Team

/code-review ultra

Ultrareview is a separate research-preview feature that launches multiple cloud reviewer agents. Anthropic documents:

* Three one-time free runs for Pro, Max, and Ultra.
* Subsequently, typically $5–$25 per review in usage credits.
* Typical duration of 5–15 minutes.
* A claude.ai login requirement.
* Default limits of 500 changed files / 8,000 changed lines, subject to change.

For automation, there is a dedicated form:

claude ultrareview 1234 --json

That waits for results. A non-interactive invocation of the slash command does not provide the same waiting behaviour. This gives you access to deeper review without buying the hosted policy system.

D. The official GitHub Action

The official Claude Code Action runs within your GitHub workflows. It can respond to comments, review PRs, implement changes, or run automatically on configured events.

The current documentation explicitly supports either:

* An API key, with API billing.
* A subscription OAuth token, using the subscription’s allowance.

Setup is available through /install-github-app. You control the workflow, execution limits, and triggers; GitHub Actions execution costs are separate.

A common integration trap: commits made using the default GITHUB_TOKEN do not trigger subsequent workflows. Anthropic documents using its GitHub App authentication or an appropriate custom app token when the agent’s fixes must trigger CI.

This is the most relevant documented foundation for building your own continuously running version. You would still need to implement the policy and coordination behaviour you want.
