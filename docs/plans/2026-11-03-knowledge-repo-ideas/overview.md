# Viliam's knowledge base: what Nessie builds, writes as skills, or skips

Proposal, 3 November 2026. Not yet decided. Maps every idea in Viliam
Kopecký's research knowledge base (`ViliamKopecky/knowledge`, private, read at
`6759a36`) against this checkout at `81dd5060e9`. Ten readers covered the whole
corpus: the manifesto, 10 specs, 10 ADRs, 18 findings chapters, 35 research
queries, 658 inbox ledgers, the tools registry, the OCR experiment and the
skill library. Their full idea tables are the chapters below. The claims this
overview leans on were re-checked by hand; the list is under
[What this analysis did not do](#what-this-analysis-did-not-do).

## Table of Contents

- [The answer](#the-answer)
- [What the knowledge base is](#what-the-knowledge-base-is)
- [Capabilities, ranked](#capabilities-ranked)
- [Skills wave two](#skills-wave-two)
- [Agent Store listings](#agent-store-listings)
- [Practices for the Nessie team](#practices-for-the-nessie-team)
- [What Nessie already has](#what-nessie-already-has)
- [What to skip](#what-to-skip)
- [Order of work](#order-of-work)
- [Decisions needed](#decisions-needed)
- [What this analysis did not do](#what-this-analysis-did-not-do)
- Idea registers, one per reader:
  - [Factory core: specs, ADRs and the factory architecture](register-factory-core.md)
  - [Verification, guardrails and the skill library](register-verification-protocols.md)
  - [Business: support, sales, competitor radar and content](register-business.md)
  - [Memory, knowledge and the compounding loop](register-memory-knowledge.md)
  - [Design systems, UI and product specification](register-design-product.md)
  - [Engineering repository, CI and document extraction](register-engineering-repo.md)
  - [Inbox, 21 August to 12 September](register-inbox-2026-08-21-to-09-12.md)
  - [Inbox, 12 to 28 September](register-inbox-2026-09-12-to-09-28.md)
  - [Inbox, 28 September to 20 October](register-inbox-2026-09-28-to-10-20.md)
  - [Inbox, 20 October to 3 November](register-inbox-2026-10-20-to-11-03.md)

## The answer

The knowledge base is a design for an autonomous software factory: tickets
come in, agents reproduce, fix, verify and open pull requests, and people
approve. Around it sits a large reading list on agent infrastructure, design,
marketing and sales. Very little of it is built; its own open-questions chapter
marks every pillar as designed, not running.

Nessie already owns most of the control plane that design assumes:

- tickets that wake agents;
- coding sessions on people's computers;
- fenced, resumable runs;
- approvals bound to an exact payload;
- events fired inside the writing transaction;
- tool calls whose unknown outcome is never replayed.

On those primitives, the ideas split as follows:

| Destination | What it covers | Count |
| --- | --- | --- |
| Skill | Know-how an agent can read: ticket-to-PR discipline, review and verification rules, design and product method, sales and content method | 42 new (3 of them Viliam's own, ready to import), 9 extensions to existing ones |
| Agent Store listing | A prepared agent bundling those skills with tools Nessie already has | 7 new, 2 Bandits listings extended |
| Capability | Code Nessie lacks; skills cannot stand in | 15 ranked, plus 12 on demand |
| Practice | How the Nessie team builds Nessie | 15 |
| Already have | Nessie does it, often more strictly than the sources | about 40 ideas |
| Skip | Design galleries, stack libraries, video production, formal proof tooling | about half the inbox |

Three facts decide the plan:

1. **Skills carry the know-how, not the loop.** A skill is instructions only
   ([platform skills](../../standards/platform-skills.md)). The knowledge
   base's procedural material ships as skills now: prove a bug on the bad
   commit, cap review rounds, keep "unknown" apart from "no", report what was
   not checked. What makes a factory trustworthy is evidence the product
   records: which commit passed which checks, whether a person accepted the
   result, what it cost. That part is capability work.
2. **The biggest gap is that Nessie never learns which runs were good.** Five
   independent sources in the inbox, two findings chapters and three queries
   converge on one loop: label outcomes, score runs, propose a reviewed change
   to the agent's instructions, replay before promoting. Nessie meters cost but
   has no outcome label. So it cannot report cost per accepted result, improve
   an agent from its failures, or show a customer that a model change broke
   nothing. Capabilities K1 to K3 build that loop.
3. **Selling a factory to a team needs a sandbox first.** Coding sessions run
   as the computer owner's full account and only for that owner
   ([host coding sessions](../../executor-protocol/host-coding-sessions.md)).
   The micro-VM guest lane is designed and host-tested but has not booted on
   real hardware. Until it does, the factory listing works for one person on
   their own machine, which is how it should launch.

This plan overlaps the [Bandits parity plan](../2026-11-03-bandits-module-parity.md)
in four places: the Runs page (its C1), approval and wait steps (C2), the
outcome metric (C10) and document citations (its Scout row). Where they meet,
this plan extends the Bandits item rather than adding a second one.

## What the knowledge base is

Viliam's repository is a Czech, Astro-built research lab with two layers. The
normative layer is ten specs with 44 invariants and ten ADRs; the descriptive
layer is eighteen findings chapters and 35 query answers. An inbox records
every link he collected, what was read and where it was filed. A tools
registry holds 605 entries, each marked "an entry is not adoption". It is
rigorous about provenance: claims carry their source, date and what was not
verified, and many inbox entries are "primary review" corrections of viral
posts. Three of its skills are finished and published in the repository.

Its six pillars are an engineering squad run as a state machine, tiered
verification, ticket-to-PR support automation, agentic sales, a competitor
radar and a private benchmark (SaaSFactorBench). Only the ticket-to-PR gate,
the radar governance and the verification tiers are normative. The sales and
marketing material is critical reading, not design.

## Capabilities, ranked

Ranked by how much each unlocks per unit of work. Each names its home and the
doorway [rule zero](../../../AGENTS.md) asks for. Sizes: S under a week, M a
few weeks, L more.

**K1. Run outcomes and cost per accepted outcome.** A run's result gets a label:
accepted, rejected, unknown or unscorable. A person sets it from the result
(the reply or the ticket), a goal sets it on completion, and a ticket sets it
when its acceptance record (K4) passes. Usage then shows cost per accepted
outcome per agent, with failed and timed-out runs in the denominator. Home: run
details. Doorways: the agent page and the Runs page (Bandits C1). This is the
measured version of Bandits C10, which needs no time-saved estimate. M.

**K2. Agent review loop.** A scheduled pass over an agent's labelled runs finds
repeated failures and drafts the smallest change to its `AGENTS.md` or a
procedure. The draft reaches the agent's owner as a proposal card, applied
through the existing field authority
([agent documents](../../standards/agent-documents.md)). The proposal is
dropped when an existing rule already required the behaviour, and "no change"
is a valid result. Home: the agent profile. Doorway: the card in the owner's
Personal Assistant conversation. Nothing applies itself. Needs K1 and K3. M.

**K3. Agent tests.** A Tests tab on the agent profile. "Save as test case" on a
run keeps its prompt, fixture, the tools it was allowed and programmatic checks
(tool called or not called, resulting state), with an optional rubric judge
whose model and rubric are pinned. A run of the set reports fixed, regressed,
newly unstable and infrastructure error per case, never one average. It runs on
demand, before K2's proposals apply, and when a customer changes the agent's
model, skills or tool policy. It also answers "which model for my agent" from
the customer's own cases. The mock LLM (`packages/mock-llm`) and replay keys
exist; paired task evals are already called for in the
[learning plan](../2026-09-08-agent-documents-and-learning.md). L.

**K4. Ticket acceptance record and review packet.** When agent coding work
reaches Review, the ticket carries:

- base and head commit;
- required checks green on that head;
- the verifier commands the session ran and their results;
- screenshots saved to the ticket through `FileService`;
- open risks.

A new push resets the record, and the agent cannot move the ticket to its end
column without one. The ticket's activity shows the chain from session to
commit, checks, merge and deploy. A "save screenshot to ticket" browser tool
fills today's gap: browser screenshots are ephemeral and never reach a ticket
([browser control](../../standards/browser-control.md)). Ticket work already
observes the PR and counts its checks
(`packages/executor-manage/src/ticket-work-session-observations.ts`), so this
builds on it. Home: the ticket. M.

**K5. Rules over an agent's action history.** Approvals gate one action and
budgets cap tokens and time. Nothing stops an unattended agent from sending 200
emails in an hour, approving refunds up to a daily total, or pushing before any
check passed on that commit. A small rule type, checked in the worker's tool
authorization (`worker/src/run/execute/tool-authorization.ts`) before
dispatch, covers it:

- a count within a window ("at most 20 sends per hour");
- a sum of an argument within a window ("refunds up to 5,000 CZK a day");
- a required earlier action ("no push until a passing check on the same
  commit").

Breaching a rule turns the call into an approval card, never a silent allow,
and an unknown history fails closed. The same rule gives the parked ads listing
its spend cap. Home: the agent's tool policy. Doorway: the approval card that
names the rule. Matters most for scheduled CFO, mail and newsletter agents. M.

**K6. Grounded answers from documents.** In order:

1. Clickable page and section citations on answers that used Docs.
2. Used sources shown apart from merely retrieved ones.
3. "Insufficient" as a legitimate answer.
4. A coverage field on `kb_search` and `web_search` results naming the scope
   searched and any truncation, so "nothing found" is never asserted from a
   ranked miss.
5. A support check per quoted span (supports, contradicts, says nothing),
   shown on the source chip as "not found in what we checked" rather than
   "fabricated". Steps 1 and 5 are already planned as R0 and R1 in
   [retrieval and citations](../2026-10-13-repository-improvements/retrieval-and-citations.md);
   the knowledge base's Jev citation cookbook is one way to run the check.
6. A rating with a cause (missing evidence, stale, conflict, badly found) that
   feeds a per-space gap list for the space owner.
7. A propose-edit mode for `kb_*` writes: a diff card, Accept publishes a
   version.

Items 1 to 3 are the Bandits Scout gap. Home: the answer and the knowledge
space. M per step.

**K7. Workflow steps beyond C2.** Bandits C2 adds approval and wait steps. Four
more come with it:

- the approval card keeps "approved" apart from "applied" and shows the receipt;
- an "unresolved effect" card names an owner when a run cannot reconcile an
  unknown outcome, instead of leaving the model to decide alone;
- a dry-run mode stubs external-effect tools and shows what would have been
  sent (the designer's Test run is a real run today);
- a parallel step with an all-of join, because classify paths never rejoin.

Home: the workflow designer. M.

**K8. Governed Monitor trigger.** The planned Monitor trigger
([monitor trigger](../2026-10-14-trigger-workflow-unification/monitor-trigger.md))
ships with the knowledge base's accepted no-bypass rules:

- robots.txt and Content Signals honoured;
- a per-host interval and budget;
- a target quarantined on a challenge, 403 or repeated 401, reported through
  [capability health alerts](../../standards/capability-health-alerts.md);
- no IP or fingerprint rotation;
- a cheap unchanged check before any model wakes.

`web_fetch` gets robots.txt and a real, versioned user agent; today it sends
`NessieWorker/0.0.0` (`worker/src/run/content-tools.ts`). Feeds the Market
watcher listing. M.

**K9. Runs page detail as a trace waterfall.** Bandits C1 lists runs. Its
detail view shows tool calls, delegated workers, waits and approvals on one
time axis. Retries are kept, denied and failed calls are steps of their own,
cost sits on its own span, and unknown cost shows as unknown rather than zero.
Run timing is a flat list on the usage page today. Home: run details. M.

**K10. Skill quality before publication.** `nessie-skills` already defines
eval cases for all 56 skills (`evals/workflow-cases.json`); its README says
they have never been run against a model. Run each case with and without the
skill on the same model before a release is pinned, and again when the default
model changes. Record false triggers, missed triggers and outcome per skill.
New skills, including every skill in this plan and the Bandits wave, ship
should-trigger and should-not-trigger cases. Today's content check covers
safety, not usefulness. A runner in `nessie-skills` plus a pin-bump rule. M.

**K11. Document extraction quality.** Three parts:

- an invoice gold set and scorer using query 31's method (field statuses,
  multiset row matching, critical-error rate, supplier-grouped splits). The
  [finance plan](../2026-10-05-finance-agent/overview.md) names extraction
  quality as an open risk.
- a structured fast path: ISDOC, ISDOCX and PDF/A-3 with embedded ISDOC are
  parsed exactly, with no OCR or model cost. Nessie has no ISDOC handling.
- character offsets on extracted fields, shown as "show in source" in the
  Docs viewer.

Home: document extraction and the CFO. M.

**K12. Ticket work that ends.** Ticket work deliberately has no per-ticket wake
ceiling ([ticket work](../../standards/ticket-work.md)), so a failing fix can
loop until the spend limit stops it. This adds four things:

- a final verdict: accepted, rejected or escalated;
- a cap on fix attempts;
- escalation when the same head meets the same failing checks twice;
- an escalation card assigned to the code owner.

A board-level cap on tickets in progress and in review stops a backlog import
from flooding CI and reviewers. Reverses a standing choice, so decision 1
comes first. M.

**K13. Team-owned sandboxed coding runner.** Boot the guest coding lane on
KVM, Hyper-V and macOS hosts. Make it the default for ticket work, and let a
project or organisation executor run it as a service identity with a
per-ticket, expiring repository credential. Add a network egress policy for
agent-launched processes, deny by default for unattended runs, shown beside
command rules; command rules default to "Allow all commands" today
([terminal sessions](../../executor-protocol/terminal-sessions.md)). Use query
25's negative canaries as the acceptance suite: host, sibling, metadata,
egress, browser escape, revocation and crash cleanup. Prerequisite for offering
the factory to a team. L, already in progress.

**K14. Memory quality** (remember.ninja). Facts get validity time and
supersession links, so a late-ingested old source cannot override a newer
correction. Learned procedures and decisions land as candidates a person
accepts rather than as memory straight away. Bulk forget runs as a dry run
first. A fixed eval covers correction, abstention, permission, deletion and one
hostile step hidden in an old page. M, in the memory repository.

**K15. Sandboxed HTML answers.** An agent answers with a small page: an
attachment rendered in an opaque-origin iframe with a strict content security
policy and no network, kept as a revisioned file. Karpathy's explanation
ladder, fx0 and ChatGPT's generative UI make the case. Cards and dashboards
deliberately forbid HTML today, so decision 3 comes first. L.

On demand only:

- an SPF, DKIM and DMARC check on the newsletter's sending domain (S);
- a review sample for channel decisions: label recent Jev decisions, show the
  agreement rate and the threshold the labels support (M);
- a `decision` kind for Docs annotations, dropped when its anchored text
  changes (M);
- an output schema a listing's procedure declares and a workflow step
  enforces (M);
- scheduled social posts behind an approval card (L);
- "Report on this" element feedback in the Site Agent embed (M);
- agent export as files, already designed in
  [agent package portability](../2026-09-17-agent-package-portability/overview.md) (M);
- an ACP adapter for the coding bridge (M);
- saved views on boards (M);
- a board timeline view (M);
- a "budget runs out on" projection in Usage (S);
- agent-maintained concept and entity pages per knowledge space, every claim
  tied to a source version (L).

## Skills wave two

Same pipeline as the Bandits wave: written in `UnlikeOtherAI/nessie-skills`,
imported at a pinned commit, published by a superuser, switched on per agent.
Every skill passes K10 before publication. The catalogue already holds 56
skills. Extensions to existing ones come first, because a second skill on the
same subject is the fork rule zero forbids.

Extensions to existing catalogue skills:

| Existing skill | Add |
| --- | --- |
| `diagnosing-bugs`, `test-first-development` | The ticket-to-PR ladder: a structured incident before any test; the test fails on the bad commit for the product reason; it then passes repeatedly with no retries; no sleeps, forced clicks or weakened assertions; a screenshot alone is a hypothesis |
| `code-review` | Evidence over votes: accept a finding only with a reproducer; at most two review rounds and two fixes, then escalate; never review rules from the branch under review |
| `blast-radius` | A veto rule (one critical axis holds the change) and an explicit "unknown" state |
| `benchmark-checklist` | Never edit the harness, keep a holdout, run an A/A comparison first |
| `writing-for-agents` | Rule-by-rule instruction audit: class, owner, keep or delete; always, ask-first and never tiers; re-check after a model change |
| `technical-seo-review`, `ai-search-content-optimization` | The knowledge base's primary-source corrections: no fixed title length; robots.txt blocks crawling, not indexing; truthful `lastmod`; Google needs no `llms.txt`; fix by impact |
| `landing-experience-review` | The 20-item website finish checklist and about-page structure |
| `marketing-campaign-planner` | One versioned campaign brief as a Docs page; a document trigger re-reviews dependent drafts when it changes; publish and spend are separate approvals |
| `show-me-your-work` | Chart choice by the reading task; units, period and coverage; missing kept apart from zero |

Viliam's three published skills (`public/skill-library/ours/`) fit the
catalogue with only category frontmatter added:

| Skill | Purpose | Note |
| --- | --- | --- |
| `test-value-audit` | Keep, rewrite, consolidate or remove a test by whether it protects an independent contract, with a fault probe as evidence | As is |
| `code-reuse-audit` | Prove code is unused or duplicated before removing or consolidating it | Widen the description, which names Viliam's libraries |
| `xstate-test-flows` | Plan stateful test paths from a small test-only model with coverage obligations | Niche and pinned to XState 5.33.3; re-check when version 6 ships |

New skills, grouped by the agent that loads them:

| Skill | Purpose | Loaded by | Main source |
| --- | --- | --- | --- |
| `coding-task-contract` | Brief a coding session (goal, non-goals, protected paths, required checks, budget) and demand a result report of checks actually run; PR, CI watch and merge are separate permissions | Agents doing ticket work; Personal Assistant driving a session | KB spec 08; query 13 blueprint §07; query 27 |
| `verification-tier-selection` | Pick the checks a change must pass; an unknown language means a stricter tier; tests and implementation changed together need a person | Same | KB spec 05, ADR-0002 |
| `merge-risk-review` | Score rollback, verification, blast radius, data and security apart; report the worst, not the average | Same; Software factory listing | F04 §6.28 |
| `ci-failure-triage` | Rerun on the same commit and test the base without the patch; keep first-attempt evidence; never call a retried pass clean | Agents with a GitHub connection | F14 §5.11; query 26 |
| `pr-lifecycle` | Modernise a stale PR, one watcher per PR, a review loop of at most five rounds, takeover that keeps authorship; merge only when told | Coding agents | F08 §7.14 |
| `software-factory-tasks` | Recipes for a lint ratchet, a fix factory capped at one repair, nightly architecture tickets and a PR retro | Software factory listing; Agent Designer | F12 §2, §3.30 |
| `retro` | From a run or session, propose the smallest enforceable fix per repeated mistake (lint, test, rule edit) with its evidence; apply nothing unapproved | Ordinary agents; Delivery Manager | F08 §7.4 |
| `quality-hotspots` | Rank change risk by complexity, coverage and churn; run a scoped mutation pass; report hotspots, never refactor to hit a number | Coding agents; Delivery Manager | F04 §6.10; F08 §7.13 |
| `migration-parity` | Port a UI or service against a pinned old version: identical scenarios, harness self-check, a deliberate fault, approved differences only | Coding agents | F04 §6.26-6.34 |
| `security-launch-review` | Threat model, hypothesis, reachable path, isolated proof on synthetic data, independent check; findings confirmed, needing validation or rejected, with a coverage ledger | Security reviewer listing; coding agents; the Nessie team | F08 §4.2-4.7 |
| `app-verification-harness` | Keep a per-project launch, doctor, drive, evidence and cleanup recipe; prove UI, side effect and stored state separately | QA engineer listing; coding agents | F04 §6.24 |
| `persona-launch-qa` | Walk a release as several personas; one ticket per reproduced finding; labelled exploration, not user research | QA engineer listing | Query 29 |
| `api-design-laws` | Additive changes only, idempotency keys, keyset pagination, rate-limit headers, enums over interacting booleans | Coding agents on users' SaaS | KB spec 03; F02 §1 |
| `repo-invariants` | Keep a repo's invariants in its agent file with rationale and an executable check; contradicting code is a finding | Coding agents; Project Manager on a code board | KB spec 02 |
| `incident-intake` | Turn a customer report into a structured, redacted incident on the ticket | Support engineer listing; Delivery Manager | KB spec 06; F05 §1 |
| `backlog-triage` | Propose fixed, duplicate, obsolete or insufficient evidence with counter-evidence; group duplicates; report coverage; never close | Project Manager; Support engineer listing | F05 §5-6 |
| `help-centre-from-conversations` | Draft help pages from solved Clients conversations into a review folder | Support engineer listing | F05 §8 |
| `verifier-column` | Set up a Review column owned by a separate agent with an evidence checklist; only it moves tickets to Done | Project Manager | Spotify Honk, baro, Next.js ledgers |
| `acceptance-criteria` | Goal, at most three blocking questions with defaults, assumptions in seven dimensions, Given/When/Then including the forbidden case, a log for conflicting requirements | Project Manager, Delivery Manager | KB spec 08; F04 §6.12-6.13 |
| `spec-edge-case-pass` | List edge cases in a spec and ask the owner to decide each behaviour; never invent it | Project Manager; Agent Designer | F15 §4.4 |
| `product-discovery-toolkit` | JTBD forces, opportunity tree, requirements reconciliation, tracking plan from questions; observed, inferred and unknown kept apart | Product discovery listing | F12 §7.3-7.15 |
| `decision-brief` | Decision first; open conditions; the cheapest test; what to cut; an optional six-perspective pass by workers; a later review grades process and outcome apart | Personal Assistant, Delivery Manager | F12 §7.2-7.11 |
| `automation-opportunity-assessment` | Interview the people doing a workflow; classify each step as rule, judgment or human decision; propose agents only for judgment steps | Agent Designer, Personal Assistant | F12 §7.4; Luke Pierce ledger |
| `specialist-team-design` | Add a specialist only for a distinct output, verifier, resource or approval boundary; start with three to five | Agent Designer | F03 §2 |
| `agent-eval-design` | Design a small eval for an agent: one capability per case, a programmatic check before any judge, a known-good and a known-bad case, infrastructure errors apart | Agent Designer; K3's Tests tab | F04 §6.1-6.8, §7 |
| `research-brief-that-closes` | Sharpen a vague request first; then question, decision and scope; end with findings, sources, unknowns and one next step | Personal Assistant; DeepWater users | F12 §2.4, §2.8; F08 §7.5.2 |
| `claim-support-review` | Check a draft or long document claim by claim against its sources, segment by segment with a coverage ledger; propose corrections, never strengthen silently | Research and document agents | F11 §5; F04 §6.33 |
| `knowledge-revalidation` | On a document change, list dependent pages and open a review task instead of rewriting them | Knowledge assistant listing | F12 §2.10.3 |
| `space-map-and-glossary` | Keep a section map and glossary page per knowledge space that agents read first | Knowledge assistant listing | KB navigation and glossary |
| `product-ui-design` | Design a screen: two or three directions under the same constraints, critique on named axes, a constraint ledger, microcopy per state | Coding agents; Personal Assistant | F13 §1 |
| `design-system-foundations` | Token layers, semantic pairs, measured contrast, prop grammar, a contract per component | Coding agents | F13 §2-6; query 11 |
| `saas-ui-catalog` | Pick and specify components by stable ID with states, keyboard and ARIA; truthful pending and unknown states | Coding agents; Agent Designer | F17; F18 |
| `interface-review` | Review a UI change state by state (empty, loading, error, denied, long content), keyboard and reduced motion; measured checks apart from taste | Coding agents; Dashboard Designer | F13 §9.5, §11.7 |
| `brand-kit` | Turn a reference into a brand rules Docs page with locked and variable elements; read it before composing anything | Marketing engineer listing | F13 §1.3, §1.10 |
| `data-question-discipline` | Agree metric definitions on a Docs page first; state units, period and population; label results complete, sampled or stopped | Dashboard Designer, CFO | F14 §6.5; F02 §4.5 |
| `invoice-extraction-verification` | Look for a structured e-invoice first; take values only from the document; mark fields present, absent or unreadable; never estimate a missing printed value | CFO | Query 31 |
| `lead-qualification-and-signals` | Fit apart from timing; unknown is not disqualified; signals with source and date; ranked handover, never auto-contact | Sales assistant, Market watcher | F06 §1.1-1.4 |
| `pull-discovery-and-offer` | PULL call preparation; CRM updates with verbatim quotes; an offer and first message grounded in buyer evidence, never invented ROI | Sales assistant | F06 §1.8-1.9 |
| `buyer-answer-content` | Real buyer questions, evidenced answers, a proportionate next step; visibility, visits and qualified leads measured apart | Marketing engineer listing | Query 32 |

The Bandits wave's Competitor watch skill takes the radar rules: HTTP first,
change-gated, snapshots in Docs, prices kept as observed or partially observed,
and stop on a challenge. Its Pipeline dashboard skill takes the GTM unit
definitions. Neither needs a new skill.

Ten more candidates from the registers wait for demand: email deliverability,
Czech fiscalisation, an AI-visibility panel, diagram design, product video,
website launch, codebase assessment, knowledge usability audit, long-document
authoring and a personal learning feed.

## Agent Store listings

Seven new prepared agents, each on tools Nessie already has, plus two Bandits
listings extended:

| Listing | Carries | Works today? |
| --- | --- | --- |
| Software factory | `coding-task-contract`, `verification-tier-selection`, `merge-risk-review`, `ci-failure-triage`, `pr-lifecycle`, `software-factory-tasks`, extended `diagnosing-bugs`; a ticket workflow; paused ratchet, nightly architecture and weekly retro schedules | Yes for one person on their own executor; for a team after K13. Better with K4, K5 and K12 |
| QA engineer | `app-verification-harness`, `persona-launch-qa`, `interface-review`, `test-value-audit`, `xstate-test-flows`; a browser grant; a paused schedule per release. Reports findings with a reproduction, never fixes them | Yes; screenshots reach tickets after K4 |
| Security reviewer | `security-launch-review`; read-only repository access through a coding session; a cloud browser on synthetic accounts | Yes, read-only |
| Support engineer | `incident-intake`, `backlog-triage`, `help-centre-from-conversations`; read-only investigation brief | Yes |
| Product discovery analyst | `product-discovery-toolkit`, `spec-edge-case-pass`, `acceptance-criteria`, `decision-brief` | Yes |
| Marketing engineer | `brand-kit`, extended `marketing-campaign-planner`, `buyer-answer-content`, the catalogue's content skills | Yes |
| SEO and AI-search analyst | The catalogue's six SEO skills with the corrections above; an evidence spreadsheet; a paused monthly re-measure | Yes |
| Sales assistant (Bandits, extended) | `lead-qualification-and-signals`, `pull-discovery-and-offer` | Yes |
| Market watcher (Bandits, extended) | Radar rules in Competitor watch | Yes; safer with K8 |

Every listing should declare its effects and a no-data or stale-data rule, and
start its schedules paused until one supervised run passes.

Parked until a capability lands: an ads analyst (needs K5's spend cap), a fleet
migration runner across many repositories (K13), and an improvement scout that
turns one production insight into one benchmarked pull request (K4 and K13).

## Practices for the Nessie team

How the knowledge base would change the way Nessie itself is built. Each was
checked against this checkout.

| Practice | Today | Change | Size |
| --- | --- | --- | --- |
| Supply-chain install policy | No `minimumReleaseAge` in `pnpm-workspace.yaml`; 35 `actions/checkout@v4` and 23 `setup-node@v4` uses float on a tag; no Renovate or Dependabot | Set a release-age delay with an emergency exception; pin every Action to a commit; one update bot owns the lockfile; branch jobs read the Turbo cache and only main writes it | S |
| Protected test oracle | No `CODEOWNERS`; any green PR merges | A second, independent review only for `.github/`, `scripts/lint-*`, `scripts/ci-*`, `turbo.json`, test fixtures and `api/prisma/migrations/`, plus auth, egress, billing and deploy files; everything else keeps auto-merge. Decision 2 | S |
| Team-boundary lint | The team boundary holds because every author calls the access predicate | A lint ratchet tracing each route, MCP tool and builtin to its database writes; a write without the access predicate, or an unresolvable path, fails CI, like the egress and navigation gates | M |
| Access-predicate tests | Example tests only; no property or mutation testing | Seeded property suites (fast-check) for the access predicates and the queue claim and fence, plus a nightly mutation pass proving tests notice a flipped condition | M |
| Browser suite sleeps | 284 `waitForTimeout` calls in 118 files under `admin/e2e` | A lint ratchet that blocks new sleeps and `networkidle`; an operation-state attribute on shared primitives for tests to wait on; burn down suite by suite | M |
| Design-system enforcement | Token rules are prose in the design-system standard | `lint:design-tokens` ratchet for raw colours; reduced-motion and 200 % zoom cases in the UI catalog; a pair-contrast test per built-in theme | S |
| Incident regression rule | Strong but unwritten | In the testing standard: a production-incident fix ships its regression test in the same PR, or a written reason why it cannot | S |
| Auto-review audit | Tool auto-review records its reviewer model, but nobody samples its verdicts | A weekly labelled sample of allow and deny verdicts; it must pass before the reviewer model or prompt changes | S |
| CI measurement | No timing data beyond the Actions UI | A Perfetto timeline from the Jobs API; a nightly affected-versus-full comparison; a red-main metric. Decide on a merge queue from the numbers | S |
| TypeScript 7 checker pilot | `typescript ^5.9.3`; the API compile sits at a 5 GiB heap cap | Run `tsgo` in shadow on the same inputs; compare diagnostics, heap and time | M |
| Database connection names | No service sets `application_name` | Name each pool by service and replica so locks and slow queries show their owner | S |
| Fresh worktree doctor | Two lookalike module errors catch every new worktree | One script that installs, builds dependencies, migrates, starts and checks `/health` and one UI flow | S |
| `security.txt` | nessie.works serves `llms.txt` and the AI catalogue, not `security.txt` | Add it | S |
| Compaction safety test | Protected boundaries survive compaction | A question bank about rules, decisions and open approvals, asked after repeated compactions | S |
| Ticket-work protocol model | Races are caught by database regressions and the chaos smoke | One small TLA+ model of pickup, reassign and teardown, kept only if it finds something the smoke misses | M |

## What Nessie already has

The knowledge base often describes, as a target, something Nessie ships:

- **Durable effects.** Unknown tool outcomes are never replayed
  ([work durability](../../standards/horizontal-scaling/work-durability.md)).
  Meta and newsletter sends are never repeated when uncertain.
- **Events.** Internal events fire inside the committing transaction with
  dedupe keys, and untrusted wakes are confined to their tool categories
  ([internal events](../../standards/internal-events.md)).
- **Approvals.** Approvals are cards claimed once, bound to frozen arguments,
  expiring, with no self-approval ([approval gating](../../approval-gating-spec.md)).
  Tool auto-review hands the decision to a person when the reviewer fails.
- **Pinned instructions.** Core documents and skill releases are pinned at
  run admission, and mandatory rules are never ranked out by a budget.
- **One action layer.** Assistant tools call the function the button calls and
  mirror its authorization
  ([personal-assistant tools](../../standards/personal-assistant-tools.md)).
- **Typed model judgments.** Jev decides channel replies, and `classify` steps
  have a confidence floor and a "Not sure" path
  ([workflow classifier](../../standards/workflow-classifier.md)).
- **Deterministic model replay.** The mock LLM harness covers contract tests.
- **Agent security.** Egress is pinned, and MCP and executor policy fail
  closed when a value is absent. Paired agents never exceed their person.
- **Documents.** Text layer first, then OCR on selected pages, with incomplete
  results marked
  ([document extraction](../../standards/document-extraction.md)).
- **Repository gates.** A test-discovery gate, one resolver per fact, immutable
  migrations, an upgrade-path check, affected-only CI with full nightly runs,
  exact-SHA deploy promotion and a file-size cap, each written after the
  failure the knowledge base warns about.

## What to skip

- **Design galleries, component kits, fonts, shaders and motion libraries.**
  About 40 % of the inbox. Reference for designers; the
  [design system](../../standards/design-system.md) already decides these.
- **Stack and runtime choices.** Effect, Rivet, Cloudflare, TanStack Start,
  BAML, alternative version control and hosted sandboxes are Viliam's factory
  stack, not Nessie's.
- **Video, 3D and motion production.** No rendering in the product. An
  executor could host one pipeline later if a customer asks.
- **Formal proof tooling.** Lean, Kani, Verus and Bend stay research. The one
  TLA+ model above is the exception.
- **Decision-model and benchmark vendors.** Model choice sits behind Ledger;
  Nessie's own work is calibration.
- **Outbound automation that breaks platform terms.** Account warming, bulk
  directory submission and people-search directories.
- **Model training and small-model economics.** These belong to Ledger.
- **The knowledge base's own housekeeping.** Indexes, the reader site and
  ADRs about its format.

## Order of work

| Phase | Work | Why this order |
| --- | --- | --- |
| 1 | K10 skill evals; Viliam's three skills; the nine extensions and the software-delivery and Agent Designer skills; the Software factory, QA engineer, Security reviewer and Support engineer listings; the supply-chain, sleep-ratchet, connection-name, `security.txt` and design-token practices | Instructions and config only. It puts the knowledge base's main theme in front of customers on today's primitives |
| 2 | K1 outcomes; K4 acceptance record; K5 action-history rules; K6 steps 1 to 4; Bandits C1 with K9 | Evidence and limits first: every later loop needs to know which runs were accepted and what they proved, and unattended agents need limits before more listings ship |
| 3 | K3 agent tests; K2 review loop; K7 with Bandits C2; K8 Monitor; K11 extraction; the remaining skills and listings | The compounding loop, built on phase 2's labels |
| 4 | K12 and K15 as decided; K13 sandbox runner; K14 in remember.ninja; K6 steps 5 to 7 | Decision-gated or long-running |

Each capability lands as its own PR, with the standard it changes updated in
the same change. Skills land in `nessie-skills`, one PR per group.

## Decisions needed

1. **Ticket work ceilings.** Keep "no per-ticket wake ceiling", or add a
   verdict, an attempt cap and escalation (K12).
2. **Protected oracle.** Allow an independent review gate on CI, test and
   migration files, against today's merge-as-soon-as-green rule.
3. **HTML in answers.** Allow sandboxed, scripted HTML attachments (K15), or
   keep the closed card vocabulary.
4. **Who sets outcome labels** (K1): people only, or goals and ticket
   acceptance too; and whether cost per accepted outcome replaces the Bandits
   time-saved estimate.
5. **Factory positioning.** Sell the Software factory listing to teams now as
   single-owner, or hold the team pitch until K13.
6. **Organisation-authored skills.** Already open from the Bandits plan; K2,
   K3 and K10 make a reviewed path possible.
7. **A list of what waits on a person.** The knowledge base keeps asking for a
   "needs you" queue, and the approval standard says there is no list of
   approvals. Keep the rule, or allow a read-only view.
8. **Shared dev database.** Keep one shared local database, or one database
   name per worktree on the same server. Branch migrations have drifted the
   shared ledger before.

## What this analysis did not do

It read the knowledge base, not the products it cites; their claims are theirs,
and most of the knowledge base is itself unbuilt design. Ten readers each
checked their Nessie claims with a few searches. Re-checked by hand for this
overview:

- the package-age setting, `CODEOWNERS`, update bot and floating Actions;
- the `web_fetch` user agent;
- the sleep count in `admin/e2e`;
- `application_name`;
- the TypeScript version;
- ISDOC (one hit was an unrelated variable name);
- the unbuilt Monitor trigger and workflow steps;
- the 56 catalogue skills and their never-run eval cases;
- the planned retrieval and citations work;
- the executor's default command rule.

Other rows in the registers are one reader's pass and should be confirmed
before they are built. Nothing was run. Counts in the answer table are from the
sections above and can be recounted there.
