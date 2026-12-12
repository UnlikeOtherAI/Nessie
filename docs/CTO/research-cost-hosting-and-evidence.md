# Claude Ship research: costs, hosting and evidence

Source: the project owner’s supplied ChatGPT research, dated 2 December 2026. First-person statements, prices, versions, limits and experiments below belong to that report. Its original paste omitted some link destinations. Use the [CTO plan](CTO.md) for Nessie decisions.

## 8. Pricing: the distinction that matters

There are three separate spending patterns:

| Route | Billing |
| --- | --- |
| Local /ship, /steward, ordinary /code-review | Normal Claude Code subscription usage or API billing. |
| Hosted Ship agents | Organisation usage credits, additional to included seat usage. |
| Ultrareview | Separate usage credits after its free allotment. |

These should not be treated as interchangeable subscriptions to the same service.

What does a hosted review actually cost?

There is a source discrepancy worth preserving:

* An official 20 October support article gives an average of $15–$25 per review.
* The current dedicated cost documentation gives no flat per-review price and recommends measuring your own repositories.

The amount depends on depth, change size, surrounding complexity, and verification work. The older estimate is a reference point, not a current quote for every tier.

For scale, applying that older estimate gives the following illustrative arithmetic, excluding Steward, classifiers, and seats:

| Monthly PRs | Reviews per PR | Illustrative review spend |
| --- | --- | --- |
| 100 | 1 | $1,500–$2,500 |
| 1,000 | 1 | $15,000–$25,000 |
| 1,000 | 3 | $45,000–$75,000 |

For your volume of agent-generated changes, review frequency could matter more than the seat price.

The current recommendation is to pilot representative repositories with spending limits, measure average cost, then multiply by PR volume and review frequency. Service limits, organisation limits, and remaining credits can stop reviews. Analytics are estimates; the invoice is authoritative.

Billing traps

Turning usage credits off does not stop already-enabled Ship agents or their billing. The documented shutdown sequence is Approvals, Steward, then Code Review, because a policy can trigger reviews even when the ordinary Review setting is off.

Steward has no service-specific limit until you configure one. Its per-PR/session cap is distinct from a monthly ceiling, and restarting work can reset that allowance.

The promotional credits

Eligible paid Enterprise organisations can claim $10,000–$50,000, depending on active Claude Code seats. The deadline is 15 January 2027; credits expire 30 days after claiming. Team and personal plans are excluded, as are several other categories. This does not fund ordinary local /ship usage.

## 9. Hosting, data, and platform boundaries

The managed suite targets GitHub. Code Review and Steward document GitHub Enterprise Server support, while Approvals has its own narrower availability conditions. Local branch watching has some support for other hosts, but that does not give GitLab or Bitbucket the full hosted suite.

Managed Ship is unavailable with Zero Data Retention, the HIPAA configuration, or customer-managed encryption keys.

Also, self-hosting Steward does not self-host everything:

| Component | Execution |
| --- | --- |
| Hosted Code Review | Anthropic infrastructure. |
| PR Steward | Anthropic-hosted or supported self-hosted environment. |
| Custom Approvals classifiers | Anthropic-hosted. |
| Local /ship watch | Your Claude Code session and machine. |

For your infrastructure planning, that means a self-hosted runner alone does not establish that the whole system stays on your own servers or within a chosen jurisdiction.

## 10. What independent users have actually demonstrated

I found useful early evidence for local /ship, but no credible independent production-scale evaluation of the complete hosted suite. Public launch was only nine days before this research.

The strongest hands-on reports

| Source | Reported result | What it does not establish |
| --- | --- | --- |
| Claude Code Lab, 24 November | A 23-run investigation on macOS, using a personal Ultra account. /ship fixed two seeded bugs and passed CI in 7/7 relevant runs; handled subsequent conflict/comment work in 5/5. | Private toy Python repository; no general accuracy claim or hosted-suite evaluation. |
| Tahir Nazir, 24 November | Windows testing encountered PATH problems, then successfully created/reviewed a PR but could not start the watch. | Three limited runs; no evidence about full managed Ship reliability. |
| Mihai Perdum / LeanZero, 27 November | Programmatic /ship and /steward refused to start. Programmatic /code-review low found a planted off-by-one. | The author explicitly says /ship never reached the working stages. |

These are author-reported experiments, not tests I ran against your repositories.

The Japanese experiment makes a useful comparison: carefully worded ordinary prompting also got CI passing in 6/6 runs. Its stronger distinction was continued handling of events after PR creation. That supports the value of persistent coordination without proving universal review superiority.

A contrary example

The author description for Lenny’s AI Builders, 1 December, reports one PR where /ship found nothing substantive, while a three-model review identified a blank image in a receipt.

That is a useful reported miss, but one example does not establish that a three-model arrangement is generally better. I verified the episode description, not the video’s complete execution:

Claude Ship just dropped — is this the end of code review?.

Another demonstration to inspect is Rob Shocks’ “Is Claude’s New /Ship Worth Turning On?”. Its published outline includes branch protection, PR handling, and fixes. I could verify the outline and video link, but not retrieve the video itself.

Concrete early issue reports

These are firsthand reports in Anthropic’s issue tracker, rather than confirmed universal defects:

| Issue | Report |
| --- | --- |
| #111946 | Built-in /ship shadows an existing user skill with the same name. |
| #112018 | A Git remote containing a username in its HTTPS URL prevents repository matching. |
| #112183 | Korean characters in a branch name cause review-only fallback. |

The retrieved pages remained in backlog.

What forums add

The Hacker News discussion includes developers describing similar systems they already built, interest in mixing model families, and concerns about the loss of Zero Data Retention compatibility. One favourable multi-model anecdote explicitly acknowledges that the author has not measured its effectiveness.

The Reddit launch discussion raises cost, review noise, alternative GitHub Actions workflows, and shared blind spots when one model family writes and reviews code. These are useful concerns, not a measured community verdict.

## 11. What Anthropic’s own results really show

Anthropic reports that, on the Claude Code team, merged PRs more than doubled between June and September while the proportion reverted fell by over 40%. The Ship announcement also includes favourable testimonials from TELUS and Carvana. These are vendor-published results and selected customer accounts.

The engineering account is more revealing than those headline numbers:

* Review operates alongside tests, security checks, risk-based human review, merge queues, staged releases, and rollback.
* Past incidents become evaluation cases.
* The team tracks review noise and rounds needed to reach a satisfactory result.
* One PR went through more than 50 review/fix rounds overnight.
* Their investigation found roughly 59% of repeatedly discovered issues were already present at the first review.
* They introduced round limits, narrower re-review, broader fixes for classes of bugs, and suppression of repeated findings.

That last point is highly relevant to your setup: an author agent and reviewer agent can consume substantial resources repeatedly improving the same change without converging.

Anthropic’s general-availability announcement says most hosted reviews improved from roughly 20 minutes to 6–10 minutes. Treat that as a vendor-reported typical result, not a latency guarantee.

## 12. Public source code you can inspect—and what remains private

There is useful official source material, but I did not find a public implementation of the complete current Ship backend.

The public code-review plugin exposes a real orchestration prompt

I inspected the actual command source. It directs:

1. Haiku to check eligibility.
2. Haiku to locate relevant instruction files.
3. Sonnet to summarise the PR.
4. Four parallel reviewers: two Sonnet instruction-compliance reviewers and two Opus bug reviewers.
5. Additional agents to validate proposed findings.
6. Filtering and reporting of validated findings.

That is a concrete reference for building your own review system. It is a separately published plugin, not disclosure of the hosted Ship implementation or proof that the current built-in command uses the same arrangement.

Another stale-documentation trap

The plugin README still describes a git-blame reviewer and a confidence threshold of 80/100. The actual command no longer contains those mechanisms. Boris Cherny confirmed that mismatch in issue #79145.

So claims that “Claude review works by keeping everything above 80% confidence” should not be applied indiscriminately to these different products.

Other useful official components

* PR Review Toolkit: specialists for code review, tests, silent failures, types, comments, and simplification.
* Claude Code Security Review: a separate security-review GitHub Action with readable prompts and implementation. Its documented operating assumptions differ from Ship’s.
* Claude Code Action: the official workflow integration for running Claude in GitHub Actions.

What I could not establish publicly is the hosted service’s exact prompts, agent counts by review level, model allocation, complete orchestration implementation, or production false-approval rate. I also found no documented standalone Ship API that lets a personal API account buy access to the complete managed suite.

## 13. What I would choose for your workflow

For your combination of many coding agents, multiple machines, and potentially high PR volume, I would separate three decisions:

To try it immediately

Use your personal account’s local /ship on a representative PR, on a supported machine. Compare it with your normal workflow using the same kinds of changes. Measure fixes accepted, missed problems, waiting time, and usage.

To keep work moving while away

Try cloud Auto-fix for PR comments and failing CI. It is the documented personal-account option that continues without your local session staying alive.

To coordinate a large fleet of agents

I would evaluate the official GitHub Action or a custom controller before making hosted Ship the default across every repository.

The architecture I would use is:

* A persistent job record tied to the exact PR commit.
* Separate review and repair workers.
* Fresh validation after repairs.
* Explicit limits on cost and repair rounds.
* Deterministic requirements for sensitive paths.
* A final merge decision enforced by GitHub.
* Recorded reasons whenever the system stops or escalates.

Those are my design recommendations, rather than claims about undocumented Ship internals. The public tools above supply useful pieces.

Hosted Ship becomes attractive when you want Anthropic to operate the integration and policy machinery. The unresolved commercial question for your scale is the measured cost per successfully completed PR, including repeated reviews and repairs—not simply the cost of two Team seats.

Further reading

The most useful longer official reads are:

* Claude Ship documentation
* The full documentation index
* A practical guide to shipping with Claude Code
* How the Claude Code team does code review
* How the Claude Code team thinks about verification

For the broader coverage trail, I also located reporting from Reuters, TechCrunch, The Verge, ITPro, and DigitalOcean. The implementation details, version discrepancies, and operational limits above are grounded in the primary documentation and source material rather than those headlines.
