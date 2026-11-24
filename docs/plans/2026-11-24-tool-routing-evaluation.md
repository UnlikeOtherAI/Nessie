# Tool routing and per-tool model preferences

Proposed after the [November 24 Maxis pilot](../testing/tool-routing-benchmark/2026-11-24.md). This plan changes no production route. The next decision is whether tool feedback can improve the existing path enough to justify introducing another model.

Inkling is a local experiment model on Maxis only. Production worker and tool-helper trials must use models approved for production and collect fresh evidence on those models.

The requested independent Fable 5.2 xhigh review on dictator is pending. The local Claude provider returned an authentication error before starting the review.

## 1. Establish a production baseline

Record the existing authorised model, tool names offered, chosen group and actual handler receipts in a real Nessie chat with Strata on Maxis. Pair easy and complex requests within the same group. Include a long result with one relevant fact, corrected instructions on a follow-up, a successful write with an observable receipt, a withdrawn source and a withheld operation. Freeze expected outcomes in advance. Score final answers, required evidence, duplicate or wrong effects and disclosure separately. Use the same reusable benchmark ledger, with explicit route, product SHA and notes.

Capture time to first visible content, time to usable answer, group/schema bytes, physical requests, retries, input, cached and output tokens for both roles, and device/model residency. Compare both warm and cold assignments in counterbalanced order. Include the actual model-switch delay in any live mixed-model claim. Three repeats are adequate to find a defect in a pilot. Scope promotion needs more unseen tasks and more runs than these repeated prompts.

## 2. Try better tool feedback before adding inference

Where a source actually returns a terminal refusal, compare today's response against a concise explanation of what is unavailable and whether any retry can help. Use the existing canonical error and access decision. Never reveal a hidden object's existence or apply terminal guidance to a recoverable timeout. Test a legitimate retry beside each terminal case. Qwen needed fewer calls on the withdrawn fixture with an explicit response. Inkling already answered that case correctly. Confirm both through the real worker.

## 3. Give each group a default and retain operation exceptions

Store curated preferences beside existing catalogue group metadata. Use a main-agent preference for a one-record lookup and an isolated-worker preference for reading several long documents and returning the cited differences. An operation restricted to the main loop stays there. The main model can choose either legal route while making the call it already owes. Expose one brief hint on discovering a relevant group. Start with two groups whose costs and completion receipts can be measured. Connector descriptions cannot change execution permission, model entitlement or destination.

Compare direct, forced helper and model choice in the same real conversation flow. Keep the main model's arrival context identical across arms and record deviations from the group default. The two-read comparison succeeded inline in every Qwen repeat. A step-count threshold has no demonstrated value on that case.

## 4. Trial an internal helper on one bounded decision

Start with one existing tool where code can construct an authorised shortlist and validate a finite answer. Try normal deterministic selection, the team's existing low-cost helper, and Jev when its decision route is authorised. The decision contract includes an explicit ambiguity and no-match outcome. Use generated text only when the tool needs a generative answer such as extraction. The tool must be able to reject invented IDs and surface uncertainty. Score confusion between choices, false action versus abstention, latency and total parent calls avoided. Calibration and an appropriate threshold need held-out labels.

A direct exact-ID lookup stays in code. For a personal or local-only run, compare local candidates; any Jev route needs an independently authorised boundary. A local model producing the same choice vocabulary establishes no Jev accuracy or spend. Avoid an automatic second inference before every tool call.

## 5. Trial a lower-cost worker only on qualified groups

Let the main agent request the minimum judgment its assignment needs. A curated group or operation sets a floor, existing grants and approvals continue to apply, and the runtime chooses an explicitly allowed, qualified model. The current capability worker inherits its parent's pinned model. Add a separately admitted worker binding before evaluating live cross-model use. Pin that choice for follow-ups. A change in the pin, withdrawn source, or exhausted budget must remain visible to the parent. A worker can return its evidence and the point that needs stronger reasoning. A retry of a write must preserve its original effect receipt.

Compare same-model and mixed-model workers with identical handoff budgets; also test the existing unconstrained baseline. Measure initial handoff, number and quality of follow-up requests, parent rework, model load/eviction, and total cost on the user's hardware. The pilot's staged mixed route did not measure the time a person would wait during a switch.

## Keep or discard each change

Agree the acceptable quality margin and material cost improvement before the next held-out run. Publish paired per-case results, coverage of usage receipts and uncertainty intervals when the sample supports them. Treat unauthorised effects, disclosure or duplicate writes as individual failures. Keep only group-specific changes that improve a user outcome or reduce measured cost while meeting the agreed quality and latency limits. A result confined to one synthetic wording remains an experiment.
