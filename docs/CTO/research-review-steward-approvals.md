# Claude Ship research: review, stewardship and approvals

Source: the project owner’s supplied ChatGPT research, dated 2 December 2026. First-person statements, prices, versions, limits and experiments below belong to that report. Its original paste omitted some link destinations. Use the [CTO plan](CTO.md) for Nessie decisions.

## 5. Hosted Code Review: what happens internally

The public documentation describes four stages:

1. Several agents inspect the diff and surrounding repository code in parallel.
2. Verification checks proposed findings against the code.
3. Findings are deduplicated and ranked.
4. Results appear as inline comments, a summary, and a GitHub check.

It defaults to correctness problems. The repository is read-only within the review; it does not push fixes.

It does not build or execute your code. Its verification should not be confused with running your test suite.

Reviews run on Anthropic infrastructure. Administrators choose Quick, Standard, or Deep, but the service chooses the actual models. Anthropic does not publish a fixed model/agent allocation for each level.

Review findings do not automatically block a merge

The findings are categorised as:

| Category | Meaning |
| --- | --- |
| Important | A problem that should be fixed before merging. |
| Nit | A smaller issue. |
| Pre-existing | A problem predating this PR. |

The surprising detail is that the Code Review check concludes as neutral, or sometimes skipped when reusing results. GitHub treats both as passing required checks.

Therefore, requiring “Claude Code Review” alone does not enforce “no Important findings.” You need an appropriate Approvals policy or your own gating logic. The documentation exposes machine-readable severity counts in the final check-details line; the JSON key normal represents Important findings.

Review frequency changes both behaviour and cost

Available modes include reviewing once after PR creation, after every push, or manually. Newly added repositories default to after every push. Automatic reviews normally skip drafts and fork PRs.

Current commands distinguish a one-off @claude review from @claude review always, which subscribes the PR to subsequent reviews. Some older support material describes different behaviour, so use the current command documentation when configuring this.

Customisation

Hosted reviews use:

* CLAUDE.md for project instructions.
* REVIEW.md for review-specific requirements, severity calibration, exclusions, and noise reduction.

The finding and verification agents receive the review instructions. Protected default branches enable fuller customisation, including trusted subdirectory guidance and included files. There are limits: root includes allow eight files and 150,000 bytes combined; some subdirectory names, such as generated/vendor/test fixture directories, are excluded from nested instruction discovery.

These files can express concrete requirements such as tenant isolation, migration compatibility, or required test evidence.

A fresh documentation discrepancy I found

Some current guides still say local /code-review ignores REVIEW.md. However:

* 2.1.333, 30 November: added the default branch’s root REVIEW.md.
* 2.1.334, 1 December: added folder-level REVIEW.md above committed changes.

The newer release notes explicitly document support. Advice written around launch saying “REVIEW.md only works in the hosted service” is already outdated for these versions.

## 6. PR Steward: the agent doing the repair work

Hosted Steward works in a cloud session and pushes commits addressing:

* Failed CI checks.
* Merge conflicts.
* Important Code Review findings.
* Findings from other review tools.
* Concrete human review requests.

It can respond to broad design requests without making changes, and it does not manufacture missing human approvals. By default, it skips forks, bot-opened PRs, authors without write access, and drafts; draft handling is configurable.

How you control it

| Mechanism | Purpose |
| --- | --- |
| @claude steward | Start watching an eligible PR. |
| @claude stop | Stop work on that PR. |
| Watching/working labels | Show and control its state. |
| Progress comments | Explain changes and identify commits to revert. |
| .claude/skills/steward/SKILL.md | Repository-wide Steward behaviour. |

Hosted instructions are read from the default branch. Local /ship and /steward use the checkout’s Steward skill.

Personal instructions are limited to 1,000 characters. Explicit stop/hold instructions take precedence. Stop Steward before reverting its change, otherwise it can reapply the same fix.

Execution and scale

Steward supports configured build environments with setup scripts, variables, and network access. It can use self-hosted runners, requiring Claude Code 2.1.317+. The documented enablement limit is 256 repositories.

There are separate organisation-level monthly limits and a per-PR/session spend cap configured through repository settings. The cap can be exceeded before work stops, and restarting can grant a fresh cap.

Turning the repository setting off prevents new starts; existing watched PRs may need to be stopped separately.

“Designed not to merge” is not an absolute technical prohibition

This is an important qualification in Anthropic’s own security documentation.

For hosted Steward, the service refuses approval submissions and several administrative operations. But merging, enabling auto-merge, force-pushing, pushing to other branches, and dismissing reviews ultimately depend on GitHub’s rules.

Common merge commands face text-based restrictions and model checks. Anthropic explicitly acknowledges that differently expressed commands can pass those checks.

Consequently, the enforceable boundary is your GitHub permissions and branch protection, including keeping the app off bypass lists.

## 7. Claude Approvals: the policy system

The policy lives at:

.claude/approvals.yml

Approvals reads the default-branch version, determines which rules apply, counts qualifying approvals, and reports the result. It may also submit a Claude approving review.

Rules can consider changed paths, PR facts, and classifier results. CI results are not available as policy conditions; CI remains separately enforced through GitHub.

Two details are easy to misread:

* claude: approves does not itself request a code review.
* seats: 1 can be satisfied by the author. seats: 2 can mean the author plus one other person.

What the policy language can express

| Element | Role |
| --- | --- |
| paths | Select files or directories. |
| verdict | Set approval requirements and Claude’s behaviour. |
| if / override | Apply conditional decisions. |
| seats | Define how many qualifying approvals are required. |
| nested: inherit | Preserve a root rule beneath nested policies. |
| advisory | Run an assessment without making its answer decisive. |
| reuse | Preserve qualifying results across some later changes. |

Applicable rules combine by strictness. Nested policies can weaken root requirements unless inheritance is specified.

Documented limits include 512 rules per policy file, 16 custom classifiers, and 32 distinct classifier runs per file. PRs changing 2,000 or more files cannot be evaluated. Author-exclusion handling also has a 250-commit boundary.

Natural-language classifiers

Custom classifiers live under:

.claude/classifiers/<name>/def.yml

They define a prompt, model, permitted outputs, optional tools, and budget. A classifier might answer whether a change affects authentication, alters customer-visible behaviour, or carries low/medium/high risk.

The policy then uses that answer, for example:

repo/change_risk = low

Unlike hosted Code Review, custom classifiers allow model selection, including supported pinned model IDs. Family aliases follow newer models.

The default classifier budget is 600 seconds and $10 estimated spend; the documented maxima are 3,600 seconds and $10. Actual spend can overshoot. Runs that fail or produce no answer can still cost money, and parallel evaluation can run classifiers whose answers ultimately are not needed. Classifiers currently execute on Anthropic-hosted infrastructure.

My design recommendation would be a strict baseline that relaxes only after a successful assessment. That avoids treating an incomplete classifier run as permission to proceed.

Policy enforcement has several subtleties

* The Claude Approvals check must be required in GitHub.
* Uncovered files can receive a neutral passing result.
* Machine-user accounts can count as people.
* Claude’s approving review can satisfy GitHub’s ordinary one-approval requirement.
* Stale approval handling matters after new pushes.
* Approvals does not reassess synthetic merge-queue commits; it normally marks them passed based on PR-level evaluation.

Anthropic also documents that PR content can influence classifier answers. If a path always needs an independent human, express that as an unconditional requirement rather than relying exclusively on a risk classifier.

Adding a policy can change existing review behaviour

Once an approval policy exists, automatic Code Reviews can stop on paths whose matching rules do not name claude/code_review.

Conversely, putting that classifier in a condition can trigger additional billed reviews, including in observe mode. Listing it only as advisory can preserve the ordinary review schedule.

Observe mode evaluates the policy without enforcing its normal approval result; it is still billable.
