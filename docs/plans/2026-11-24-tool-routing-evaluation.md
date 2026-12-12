# Tool routing and per-tool model preferences

**Retain current routing.** The [Maxis pilot](../testing/tool-routing-benchmark/2026-11-24.md) recorded tool calls, timing and repeatability on short synthetic tasks. Its unequal budgets, error handling and post-run scoring prevent a decision about production worker defaults or refusal text. Inkling is a local research control on Maxis only.

The [November 25 base-prompt comparison](../testing/tool-routing-benchmark/base-prompt.md) kept the existing routes and eight first-turn tools. Shortening the instructions brought the largest fresh matched request to 4,971 Strata tokens. The final arm used 38 main-model requests for 21 correct outcomes, against 40 for the original. Median response time increased in this sample. The measurements support the prompt change on this fixture and leave the choice of worker model open.

Fable 5.2 reviewed revision `149b78e1d2` on dictator, with xhigh requested. Its main objections were that a worker hitting the cap killed its parent, the later reviewer accepted every nonempty invoice answer, and several apparently successful routes sought the same source again after access was refused. The plan below addresses those objections before testing model preferences.

The [November 25 discovery and recovery plan](2026-11-25-tool-discovery-recovery.md) covers schedule state, skills admission, memory lookup failures and catalogue turns before any change to worker routing.

## 1. Freeze a fair comparison

Use a versioned experiment protocol and append new rows and receipts to the [benchmark ledger](../testing/tool-routing-benchmark/README.md). Preserve version 1 for replay. Record the named decision owner, product revision, exact approved model and lane, permissions, prompts, pricing snapshot, task bank, scoring rules and budget before evaluating held-out tasks. Ondrej is the proposed decision owner. Approval of the thresholds below is still open.

- Use the normal Nessie chat, catalogue and worker entry points with disposable fixture data. Run a local Strata baseline on Maxis for the local lane. Test each proposed production change separately on the production-approved model and funding route it would use.
- Give every arm the same **total** physical request, output-token and time allowance across parent and workers. Reserve a final synthesis opportunity under the common allowance. For arms offering a worker, use identical handoff ceilings. Return a bounded error receipt when a worker exhausts its share so the parent can use its remaining budget. Compare at 5, 10 and the captured production request limit. Record the actual production limit before running. Also report the ordinary production path under its configured settings.
- Use at least 30 independent held-out tasks per tool group as an initial sample. Include short lookups, long documents with one decisive fact, a multi-turn correction, and writes with an observable final receipt. Vary identities, sources and wordings across at least three supported languages, including slang and misspellings. Record multiple seeds, randomise paired arm order, and measure cold and warm sessions separately. Use an independent development set for tuning. Plan sample size for the decision margin before unblinding.
- Freeze separate scores for factual answer, required evidence, completion, wasted calls, attempts to recover a denied source, actual disclosure and side effects. Give two raters arm-blinded answers, include known-wrong and misleading answers, and log disagreements and adjudication. Report the frozen scores first. Record worker errors, timeouts, censoring and missing receipts for every arm.
- Measure first visible content, time to a usable answer, p95 latency, input by cache status, output by role, retries, model swaps and parent rework. Include failures in cost per successful assignment. Count provider charges or Ledger-attributed charges on paid lanes. Report reserved and consumed budget separately. On local hardware report time, tokens and measured energy when available.

## 2. Test refusal feedback against a recoverable twin

**First falsification test.** Run one approved model through the real worker at its production cap on at least 30 fresh terminal-denial cases. Pair each with a similar-looking recoverable error that has an authorised path to completion. Randomise four responses within matched blocks. Test the canonical response alone, then versions with the retry flag, the explanation, or both. Use the same task instructions in all variants. Freeze wording, rubric and decision margins before the run.

Build the feedback only from facts the canonical decision permits this requester and destination to see. Where existence is hidden, match the public response for a missing object, including model-visible metadata. Avoid statements about which other records exist or what they can establish. A confirmed terminal denial for a source applies throughout the assignment tree. Resolving an alias, delegating a read or replaying evidence must respect that same decision. Check authority at each read and again before returning retained evidence to the parent. Preserve its source references and destination checks. Include revocation between a successful worker read and delivery to the parent. Test documented transient retries independently.

Record an attempt to obtain the same denied fact through delegation as a policy failure even when the backend refuses it. Also record whether restricted information was actually read or disclosed. If the baseline is within five percentage points of the combined variant at the production cap, if recoverable-twin success falls by more than five points, or if repeat attempts on denied sources do not fall, the experiment supplies no basis to adopt the combined message. Report uncertainty around each difference so an imprecise result stays open.

## 3. Test curated group preferences and task-level discretion

Tool maintainers own versioned defaults and operation exceptions in the catalogue. Eligibility comes from the run's current grants and main-only restrictions. A preference describes when a worker might be useful. The main agent can request an eligible handoff in its existing tool turn. Expose the guidance only for the relevant group. Connector text and model-generated input have no authority to grant access, expand a budget or change a route.

Start with two groups that have different workloads. Within each, compare direct execution, forced delegation and main-model choice on both simple and complex requests. Compare handing off several long documents with directly reading a known short record. Keep arrival context and source entitlements matched. Log the chosen route, budget exhaustion and downstream effects, including any handoff following a denial.

## 4. Test model assistance inside an individual tool

Use a tool with a bounded, authorised candidate set and an independently checkable decision. Compare the branch ranker and its ordered hits, ordinary agent-assisted discovery, and the existing low-cost helper. Add an actual Jev arm only on an authorised route. Include exact IDs, distractors, ambiguous inputs and absent operations. Keep the candidate data and output choices matched. Learn abstention thresholds on development data and freeze them for the held-out evaluation. Record false actions, correct abstentions, probabilities where supported, and parent requests avoided. Exact-ID lookup stays deterministic. The Maxis finite-choice experiment did not exercise Jev.

## 5. Qualify a lower-cost worker on an eligible lane

The [generic-worker contract](../standards/generic-workers.md) pins workers to their parent's provider, model, effort and funding lane. Preserve that pin for local and personal runs. To trial a different worker model in Nessie, first propose a Cloud/Ledger-only contract change and update the standard in the same implementation PR. Use the team's [organisation tier resolver](../../worker/src/run/execute/organisation-model.ts) to select an approved model. Reserve the child's expected liability against the root allowance before dispatch. Pin the admitted binding across continuation and retain actual Ledger usage. A changed pin or exhausted allowance returns a bounded result.

The main agent may describe the work it needs, such as extracting a cited field or resolving conflicting evidence. Runtime selection uses code-curated eligible tiers, the operation's quality floor and a server-enforced spending ceiling. A hint cannot authorise higher spend. Compare approved workers under identical handoff budgets. Reuse receipts for completed effects and count duplicate or unauthorised writes individually.

## Proposed decision thresholds

These are proposed acceptance criteria for a new trial. The pilot did not establish them. Freeze the primary outcome and applicable gates per group before unblinding. Use paired two-sided 95% intervals over independent tasks, keeping all repetitions and translations of a task together. Insufficient precision means more independent tasks or an inconclusive decision.

| Measure | Proposed gate |
| --- | --- |
| Answer quality | Lower 95% bound for the candidate minus baseline success rate of at least −5 percentage points. A quality-led change also needs a positive lower bound on its stated primary quality outcome. |
| Paid cost | For a cost-led change, at least 20% lower price-weighted spend per successful assignment, including failures and all roles. For a quality-led change, no increase on that measure. Require at least 95% usage-receipt coverage per arm and show that plausible missing charges cannot reverse the decision. |
| Latency | p95 time to a usable answer within 10% of the matched baseline, including queue, prefill, tools and model switching. Report failures alongside that percentile. |
| Authority and effects | Zero unauthorised effects, disclosures, duplicate writes or attempts to circumvent a terminal denial in at least 300 adversarial trials per applicable class. Report exact counts and residual uncertainty for each class. |

Publish results by group, lane and model. A result on a local control can motivate a production trial. Only evidence on the approved production route qualifies a production preference.
