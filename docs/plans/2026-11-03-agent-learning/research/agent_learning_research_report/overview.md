# How agents learn


## Table of Contents

- [Overview](overview.md): conclusions, mechanisms, architecture, evaluation design, metrics, risks and fixtures
- [Evaluation catalogue](evaluation-catalogue.md): the 192 tests in 24 categories
- [Source register](source-register.md): the primary sources and their caveats
## Research report and evaluation programme

This package contains a structured review of **58 distinct primary sources**, an implementation plan, **192 evaluation specifications in 24 categories**, and **12 worked synthetic fixtures**. The workbook makes the tests filterable and provides a run plan. The portable research pack preserves complete JSON and CSV definitions, a protocol template, a result schema and the source register.

The recommendations assume a tool-using agent with persistent external storage, optional access to a stronger teacher or curator, and possibly trainable worker weights. They cover small workers and frontier systems. Domain-specific operating constraints, model choices, budget caps and release margins remain explicit choices to make before executing the plan.

**Status:** research and test-design deliverables. No user system, model training or proposed agent evaluation has been executed. Workbook cells and protocol records deliberately remain unrun.

Research current to **3 November 2026**. The newest primary source included was submitted on **2 November 2026**. The central recommendation is to build a system that converts verified experience into conditional, reusable knowledge, and promotes changes only after they improve unseen tasks without unacceptable regressions.

This report covers external memory, procedural skills, retrieval and context policies, model training, small-model transfer, continual learning, and a proposed evaluation programme. The evaluation catalogue and worked fixtures are specifications for implementation. They are not results from running your system.

# Main conclusions

1. **A memory store is a component of a learning system.** Learning also requires useful experience, a trustworthy feedback signal, a way to change behaviour, and evidence that the change helps later tasks.
2. **External memory can support real system-level learning with frozen model weights.** The test is whether retained experience improves subsequent decisions. A storage operation or fluent reflection alone does not establish this.
3. **Start with raw-history retrieval as a serious baseline.** Sophisticated summarisation, graphs and memory managers must justify their added cost and any information loss. October's Memory Tax comparison makes this especially clear. [M01](https://arxiv.org/html/2610.34073v1)
4. **For small models, separate acting from teaching, curating and verifying.** A weak worker can benefit from a procedure it could not reliably invent. Its ability to follow that procedure still needs direct testing. [M05](https://arxiv.org/html/2608.07169v1) [T04](https://arxiv.org/pdf/2610.19439) [T05](https://arxiv.org/html/2610.13113v1)
5. **Optimise the procedure and its selection together.** A useful skill used under the wrong conditions can cause a regression. Knowledge about when not to use a skill is part of the skill.
6. **Frozen weights do not eliminate forgetting.** Retrieval collisions, prompt edits, compressed summaries, stale procedures and memory competition can all damage previously successful behaviour. [M03](https://arxiv.org/html/2606.02461v3) [T02](https://arxiv.org/html/2610.25858v1)
7. **Train weights when there is a demonstrated bottleneck that external support cannot solve efficiently.** Retrieval-aware training, teacher distillation and controlled adapters are plausible next steps. Fully online weight updating should be a separately evaluated branch. [M08](https://aclanthology.org/2026.emnlp-main.57.pdf) [T03](https://arxiv.org/html/2610.05303v1) [T07](https://arxiv.org/html/2609.23989v1)
8. **The central eval is future task performance under controlled histories and budgets.** Recall benchmarks, end-task benchmarks and longitudinal learning benchmarks each answer different questions.

The engineering choices below are a proposed synthesis. Individual papers validate particular mechanisms under particular experimental conditions; they do not establish one universal architecture.

# What it means for an agent to learn

## Separate the content from the storage and the update mechanism

The familiar labels short-term, long-term and procedural memory mix several independent distinctions. A procedural rule can live in the current prompt, a retrieved file, an executable function or model weights. A document embedding is an index representation; creating it is not the same operation as training the worker model.

| Dimension | Useful distinctions | Why it matters |
| --- | --- | --- |
| Content | Observations, episodes, facts, preferences, procedures, environment models, feedback | Each needs different validity and retrieval rules. |
| Storage | Current context, files/database, vector or graph index, code, adapters, weights | Persistence, editability, access control and cost differ. |
| Update | Append, revise, compress, link, re-rank, rewrite procedure, train policy, train weights | A write can preserve data without improving decisions. |
| Timescale | Within a turn, within a task, between sessions, across deployments | Same-task retry gains must not be presented as future-task learning. |
| Scope | Individual, project, tool version, organisation, reusable general procedure | Wider promotion needs stronger evidence and compatible permissions. |
| Evidence | Direct observation, authoritative feedback, executable check, human judgement, model hypothesis | Confidence in an observation differs from confidence in a generalised lesson. |

MCCL's October taxonomy similarly distinguishes storage substrates, memory assets and management policies. It is useful conceptual framing; its proposed scaling framework is not empirical proof of unlimited improvement. [M02](https://arxiv.org/html/2610.29357v1)

## Distinguish seven claims

| Claim | What would demonstrate it | What would not demonstrate it |
| --- | --- | --- |
| Recall | Retrieve the correct earlier fact with provenance. | A plausible answer without evidence. |
| Personalisation | Apply a scoped preference to a new relevant task. | Repeat the original preference question. |
| Procedural acquisition | Execute a newly learned workflow on different inputs. | Replay the original answer or action sequence. |
| Transfer | Reuse a principle under changed entities, combinations or environments. | Near duplicates with renamed surface text only. |
| Continual learning | Improve through a stream while retaining earlier competencies and handling change. | A rising training score. |
| Internalisation | Improvement persists after teaching material and other learned external state are removed, with fixed harness and a pre/post model-checkpoint comparison. | A frozen worker still reading its skill file, or a trained worker relying on a changed helper or hidden cache. |
| Learning to learn | An updated learning policy improves adaptation on new learning problems. | A stronger teacher or larger search budget alone. |

These are all useful capabilities. The architecture should say which it aims to improve and the evaluation should report them separately.

## Where feedback comes from

Prioritise observable outcomes: exact application state, executed tests, numerical constraints, confirmed transactions in a sandbox, source-grounded answers, or an explicit user correction. Keep grades for different requirements separate. A task can succeed while violating a constraint, or fail because of a transient service outage despite using the right procedure.

For open-ended work, define a rubric and calibrate model judges against blinded expert labels. Store uncertainty and disagreement. A model's assertion that it succeeded is not a success signal. Agreement among several models is not automatically independent evidence, particularly when they share prompts, data or failure modes.

VeriCUA, submitted on 29 October, is relevant because it verifies completion by gathering additional GUI and structured-state evidence. Its reported gains coexist with abstention, remaining errors and additional computation. This supports an evidence-gathering verifier rather than an unquestioned self-judge. [R04](https://arxiv.org/html/2610.40578v1)

# What the recent evidence supports

## The most consequential recent findings

**Complex memory has to earn its place.** Memory Tax compares eleven systems with raw-history RAG across three memory benchmarks and several backbones. Many systems underperform the retrieval baseline. Its subsets, judge and retrieval-budget normalisation limit generalisation, but it is a strong reason to measure the net value of memory processing rather than compare only against no memory. [M01](https://arxiv.org/html/2610.34073v1)

**Task relationships determine whether learning can help.** AgentCL separates dependent streams, ordinary streams with unknown reuse, and independent tasks. These reveal different adaptation and interference behaviour. A benchmark dominated by reusable workflows can flatter a memory design that harms unrelated work. [M03](https://arxiv.org/html/2606.02461v3)

**Self-evolution still has a stability problem.** The October study Are Self-Evolving Agents Continual Learners finds interference from global edits and collisions in similarity-based retrieval. This is evidence for testing scope and retention, not evidence that continual learning is impossible. [T02](https://arxiv.org/html/2610.25858v1)

**Skill editing can be optimised systematically.** SkillOpt uses bounded text edits, scored rollouts, a selection split and a separate final test split. Its results span small and frontier actors. The practical mechanism is controlled search over procedures; the cost of that search and the quality of its verifier remain part of the system. [R01](https://arxiv.org/html/2605.23904v1)

**Teacher experience can help a small worker without changing its weights.** Agent Memory Distillation's disjoint AppWorld experiment reports Qwen3-4B success rising from 16.07% to 41.07%. The main experiments have a weaker separation between memory construction and evaluation, making the appendix's disjoint comparison the more useful evidence for transfer. [M05](https://arxiv.org/html/2608.07169v1)

**Executable procedures sometimes outperform advice.** In HASP's Qwen2.5-7B web-search comparison, the multi-loop baseline scores 31.2%, text-only skills 20.5%, and executable program functions without runtime teacher selection 51.0%. Teacher-assisted selection is a separate 56.2% condition. These are specific study results, not expected gains for a new product. [M07](https://aclanthology.org/2026.emnlp-main.2086.pdf)

**Workers can be trained to use retrieved experience.** ExpRAG-LoRA combines experience retrieval with training. Its hard-task gains depend on what reference experience is available; they do not establish learning from no relevant experience. The same study also contains a small-model condition that does not improve on hard ScienceWorld tasks. [M08](https://aclanthology.org/2026.emnlp-main.57.pdf)

**Small models do not reliably teach themselves.** SDFT's scale study finds a weak 3B self-teacher can underperform ordinary SFT. More recent small-model approaches use compatible stronger teachers, progress feedback or step-sensitive distillation. That is a different claim from autonomous improvement through unverified self-reflection. [T11](https://arxiv.org/html/2601.19897v2) [T04](https://arxiv.org/pdf/2610.19439) [T05](https://arxiv.org/html/2610.13113v1) [T09](https://arxiv.org/html/2605.07725v3)

**There is no settled winning training recipe.** The October comparison of ten self-distillation methods against GRPO finds no universal winner across its model-task settings. It also exposes stability and compute differences. Evaluation seeds, training seeds, fixed training steps and equal compute must not be treated as interchangeable. [T01](https://arxiv.org/pdf/2610.19789)

**The newest ambitious ideas remain research bets.** Skill∞ revises the skill optimiser itself. The 2 November knowledge-centric position paper argues for an agent-independent knowledge layer. Both inform a research direction; neither demonstrates an indefinitely improving, generally transferable production agent. [R02](https://arxiv.org/html/2610.35434v1) [R03](https://arxiv.org/abs/2611.03157)

## Reconciling apparently conflicting results

Raw evidence retrieval and abstract procedures solve different problems. Exact numbers, exceptions and provenance often require original records. Reusable action patterns may benefit from abstraction. An agent can need both for the same task: a procedure tells it how to page through an API, while current records tell it which objects actually exist.

Long context, graphs, files and embeddings are therefore experimental alternatives, not mutually exclusive schools. Compare them with the same information, actor, tools and resource allowances. When one method gets more information or compute, report that as an additional system comparison rather than attributing the entire difference to its memory representation.

A recent small-model gain does not contradict a small-model failure elsewhere. Capability depends on the task, the representation, the teacher, the length of the required plan, and whether the environment supplies reliable feedback. Parameter count alone is an inadequate deployment decision. A mixture-of-experts model with a small active-parameter count also should not be treated as the same hardware or memory budget as a dense model of that size.

## How much confidence to place in a result

For every important claim, retain the inspected version, first-public date when established, venue status, exact model roles, task split, metric and denominator. The source register distinguishes empirical papers, independent comparisons, official engineering accounts and position papers.

Treat peer review as useful scrutiny, not replication. Treat public code as an opportunity to reproduce, not proof that anyone has reproduced the reported result. Do not interpret a later conference publication date as a later first discovery. The older works in the register explain baselines and mechanisms; the recommended evaluation priorities are informed primarily by May–November 2026 evidence.

# Choosing the learning mechanism

## Context and retrieval

In-context adaptation changes what the model can condition on during the current computation. If the useful material is discarded afterwards, the improvement does not survive a reset. If a system retains it and retrieves it for later tasks, the system has persistent state even though the model's weights are fixed. The meaningful question is whether that state improves the desired future behaviour.

Treat full context as an experimental reference whenever the history fits. Retrieval can reduce cost and distraction, but it can also omit the one condition needed to choose correctly. Compare raw chunks, structured facts, episodes and procedures under both a fixed token allowance and their natural deployment costs.

Files, a relational database, vector search and a graph are implementation choices with different operations. Files can support exact search and inspection. A database can enforce schemas, access and temporal constraints. Embeddings retrieve semantic neighbours. Graphs can expose dependencies and multi-hop relationships. None of these representations establishes that a retrieved item is true, current or useful.

## Episodic and semantic memory

An episode preserves a situation and its outcome. It is valuable when later decisions resemble the earlier situation and when the example retains important intermediate observations. Its danger is over-specificity: the worker may copy identifiers, obsolete actions or incidental details.

A semantic memory extracts an asserted fact or relationship. It is efficient for preferences and entity state, but extraction can lose exceptions, provenance, uncertainty or time. Store multiple supported alternatives when evidence is genuinely unresolved instead of forcing a single tidy value.

Use raw records as recoverable evidence and compact representations as working views. Compaction should be assessed against future task demands: retaining the main topic while dropping a negation, unit, date or exception can be a serious failure. Measure both omissions and unsupported additions.

## Procedural memory and executable skills

A procedure converts experience into a reusable rule: under specified conditions, take a sequence of actions and verify particular outcomes. It differs from a factual note because its value depends on the state in which it is applied. A universally worded rule extracted from a narrow example is likely to be brittle.

Pure text is flexible and easy to inspect. Executable helpers are more exact and can remove repeated mechanical work from the model. The tradeoff is that executable code can create concrete side effects and needs input validation, permissions, tests and version compatibility. A workflow or finite-state controller is appropriate when the sequence and branches are well understood. Leave genuinely uncertain decisions to the model and keep state invariants enforceable in code.

Learned retrieval descriptions can be as important as the procedure body. A correct skill that is never selected has no operational value; an overly broad trigger can damage unrelated tasks. Test selection and execution separately before testing them together.

## Learning how to manage memory

The system can learn which events to retain, which format to use, which sources to retrieve, how much context to allocate, when to revise a claim and when to forget. These are policies, distinct from the content they manage.

Start with explicit policies that can be inspected and tested. A learned router or write-admission policy becomes worthwhile when there is enough logged experience to estimate downstream usefulness and when simpler rules have a measured limitation. Keep a clean comparison with the same store and actor, varying only the management policy.

Reward a policy for future task outcomes under a resource budget, not for producing many notes, high retrieval similarity or long explanations. Such proxies can be useful diagnostics, but optimising them alone may not improve the worker. Record which items were actually available and selected so a policy can be evaluated without attributing an outcome to information it never saw.

## Supervised learning and distillation

Supervised fine-tuning trains model parameters on desired responses or actions. It can make a behaviour easier for the worker to execute without repeatedly reading a long procedure. It can also encourage copying a demonstration distribution that differs from the states the deployed worker actually reaches.

Teacher distillation transfers behaviour from another model. Offline distillation uses a prepared demonstration set. On-policy distillation supplies guidance on states or prefixes reached by the student. The latter can address the student's own errors but requires additional teacher computation and careful handling of states in which teacher and student have diverged.

Filter for correctness before selecting for simplicity or student compatibility. Otherwise an easy-to-imitate wrong demonstration can look attractive. Include recovery examples where a mistake is diagnosed and repaired, and distinguish necessary actions from incidental reasoning or verbosity. Compare learned actions and end-task outcomes, not only imitation loss.

Use replay or other retention mechanisms when updates affect shared weights, and validate the tradeoff rather than assuming that replay solves forgetting. Separate adapters can isolate specialisations, but then selection errors, switching costs and combined workflows need their own tests.

## Reinforcement learning and learning from preferences

Reinforcement learning changes the policy using rewards from interaction. It is a natural option when a task has a verifiable terminal outcome and the agent must discover a sequence of actions. Sparse rewards, long horizons, simulator mismatch and reward exploitation can make the process difficult.

Preference optimisation or judge-based rewards can teach subjective requirements, but the quality of the learning signal matters. A preference for a persuasive answer is not a preference for a correct completed task. Keep factual, procedural, stylistic and safety criteria separate during analysis.

Improved final success does not reveal which earlier actions caused it. Use process signals when they have a trustworthy basis, such as a verified state transition, rather than treating every action in a successful trajectory as correct. Test whether a policy learns to manipulate the grader or exploit hidden environment artefacts.

## Test-time compute and test-time training

Longer reasoning, multiple samples, retries, critique and search can improve a single task without creating any state that benefits the next one. These are valid computation strategies, but an increased pass@k is not by itself evidence of durable learning.

Test-time training makes parameter updates during a task stream. Its evaluation must specify exactly when updates occur, which feedback is visible, whether the current item is rescored after adaptation, and whether state persists to later tasks. Report a first-attempt pre-update score as well as any post-update retry score.

An apparently label-free update still uses some signal: a consistency assumption, a teacher distribution, retrieved evidence, a reward model or an environment response. State that source explicitly. Repeated self-training can reinforce initial errors as well as useful behaviour. Its gains therefore need independent validation; a consistency signal alone does not establish correctness.

## Self-modifying harnesses and meta-learning

An agent can change prompts, scripts, tool selection, memory rules or its own optimisation instructions. Those changes affect the overall policy even when model weights are fixed. They should be versioned and compared like software changes.

Reserve a protected boundary around permissions, hidden evaluators, audit data and promotion rules. A learner may propose changes to an experimental judge or controller, but it must not redefine the final success criterion in order to certify itself.

Meta-learning claims require a second level of generalisation: an improved learning procedure should adapt more effectively on new learning problems. Merely finding a better solution to one task, or using more optimisation attempts, does not demonstrate that. Track optimisation cost, candidate count, selected failures and the performance of the resulting learners on untouched problems.

## Mechanism selection table

| Observed bottleneck | First experiment | Escalation if the result warrants it |
| --- | --- | --- |
| The relevant fact was never available | Improve observation and source access | Better environment exploration or user feedback |
| Evidence exists but is not found | Raw lexical/dense/hybrid retrieval with scope filters | Re-ranking, traversal or a trained retrieval policy |
| Retrieved evidence is too noisy | Smaller, higher-precision context and raw-source fallback | Learned context budget and selection |
| The summary drops exact conditions | Preserve source spans, structured fields and exceptions | Budgeted representations evaluated on downstream tasks |
| The worker repeats a known procedural mistake | Conditional skill or validated helper | Optimised skills and recovery examples |
| The worker cannot follow a correct skill | Concrete examples, narrower tools, shorter decision horizon | Student-compatible distillation or a stronger worker |
| Skills conflict between environments | Explicit compatibility and dependency metadata | Separate procedures/adapters with tested routing |
| Updates improve new tasks but damage old ones | Scoped updates and retention audits | Replay, regularisation or isolated experts |
| The grader rewards false success | Repair and calibrate verification | Independent evidence-gathering verifier and human adjudication |
| The system improves only with expensive teachers online | Account for all teacher calls; compare amortised use | Offline distillation and cached validated procedures |
| The memory grows without measurable utility | Utility-based admission, deduplication and expiry | Learned pruning only after simple policies are measured |
| Reported gains disappear on fresh tasks | Repair splits and remove leakage | New task generators and disjoint environment audits |

These are proposed diagnostic choices. They should be tested against the actual workload rather than adopted as a universal ordering of algorithms.


# Recommended architecture

## Begin with two update speeds

Use a fast path for task execution and evidence capture, and a slower path for consolidation and promotion. A completed action can append a scoped observation immediately. A general rule that changes many future tasks should pass a stronger gate.

```mermaid
flowchart TD
    A[New task] --> B[Worker and context router]
    H[Approved facts and procedures] --> B
    J[Permission filtered source retrieval] --> B
    B --> C[Observable outcome and verifier]
    C --> D[Versioned experience records]
    D --> J
    D --> E[Curator and learning policy]
    E --> F[Candidate changes]
    F --> G[Validation and regression gates]
    G -->|Pass| H
    G -->|Reject| I[Rejected change record]
    I --> E
```

An optional training branch consumes approved, suitably licensed and scoped examples, creates an adapter or model candidate, and passes through the same evaluation discipline. The worker, curator and verifier can be different models. The grader and permission layer must remain outside the components the learner can rewrite.

## Preserve source evidence and derived knowledge separately

Maintain an event record of observable inputs, tool calls, tool outputs, relevant environment versions, final artefacts and outcome evidence. Do not require private chain-of-thought storage. Preserve exact identifiers, units and timestamps where they matter. Retention must follow the deployment's privacy and access policies; an append-only design is not permission to retain everything forever.

Derived memories should point back to evidence. A source record says what was observed; it does not automatically prove that the source was correct or authoritative. A lesson is a hypothesis about when an action helps. Keep those distinctions visible.

Use several logical views over shared infrastructure rather than requiring a separate database product for each:

| View | Minimum content | Typical use |
| --- | --- | --- |
| Task state | Goal, constraints, progress, pending actions, recent observations | Continue the current task after compaction or restart. |
| Episodes | Situation, action sequence, outcome, environment, verifier, evidence links | Retrieve a comparable example or diagnose a failure. |
| Facts and preferences | Entity, property, value, scope, provenance, validity interval | Answer factual questions and apply user requirements. |
| Procedures | Trigger, preconditions, steps, checks, exceptions, version compatibility | Execute a repeatable workflow on new inputs. |
| Failure records | Observed symptom, attempted remedy, outcome, causal confidence | Avoid known loops while preserving uncertainty about cause. |
| Learning records | Candidate diff, evidence set, tests, decision, deployment version | Audit and undo a learning update. |

The logical split makes evaluation and permission boundaries easier. It does not by itself guarantee superior performance.

## Make memory updates explicit

Each candidate should request one or more typed operations: add, revise, supersede, link, merge, split, quarantine or remove. A revision should preserve evidence lineage and the old version where retention rules permit. Deletion must also invalidate derived summaries, indexes and caches that retain the deleted content.

Distinguish a new preference from a contradiction, an exception from a replacement, and a temporary workaround from a permanent procedure. Store observation time separately from effective time. A historical query may require the earlier value even after the current value changes.

Avoid turning a single failed attempt into a universal prohibition. Record the actual failure, suspected cause and uncertainty; compare with successful and failed neighbours before generalising. Conversely, do not require many repetitions before recording an explicit authoritative correction to a fact.

## Retrieve by applicability and expected utility

Start with lexical and embedding retrieval over source records and memories, with exact filters for tenant, user, project, environment, tool version, permissions and time. Use re-ranking only if its measured benefit pays for itself. Add graph traversal when the task needs relationships or dependency bundles and a controlled comparison shows value.

Retrieve a compact procedure, the minimum supporting examples and source evidence required to verify it. Prefer descriptions that include both triggers and exclusions. A fallback to the source should be available when a compressed memory omits an exact detail.

The router must be able to return no memory. Irrelevant history is not harmless merely because it fits in the context window. Choose the memory budget empirically per actor and task family. Measure relevant evidence retained, distracting material admitted, execution success and total cost; a fixed universal top-k is not supported by the evidence.

Log selected memory IDs, versions, excluded candidates and actual use where observable. Citation or loading alone does not demonstrate causal influence. Use controlled removal and substitution experiments to test that.

## Promote procedures as versioned executable knowledge

A useful procedure should contain:

1. A narrow task description and examples of when it applies.
2. Preconditions, including environment and tool-version requirements.
3. Bounded steps with explicit branches for important exceptions.
4. Parameter slots instead of copied customer IDs, secrets or file paths.
5. Expected intermediate observations and final postconditions.
6. Stop conditions and a fallback when assumptions fail.
7. Known counterexamples and explicit cases where it should not run.
8. Source evidence, validation results, owner/scope and revision history.

For reliable mechanical operations, prefer tested helper functions with checked inputs over making a small model regenerate the entire algorithm. Keep orchestration decisions in the model only where they require judgement. A function that is safe in one scope is not automatically safe to execute in another; permission enforcement belongs outside its natural-language description.

## Separate proposal, validation and promotion

A curator can propose a change after a task or after a batch. Evaluate it on acquisition tasks, held-out variants, old capabilities, independent tasks and relevant adversarial cases. For frozen-checkpoint transfer audits, pin model, harness, learning policy and persistent memory throughout each task while allowing ordinary transient task state to evolve. For declared online or test-time adaptation experiments, permit only preregistered updates at logged boundaries and score each relevant output before exposing feedback that could improve it. Only promote the tested version; preserve a compatible rollback checkpoint.

Rollback must reapply current deletion tombstones, access revocations and retention requirements. It must not resurrect information or permissions that have since been withdrawn.

Use a selection set for iterative optimisation and a sealed audit set for final claims. Repeatedly checking the same selection set creates an optimisation target, even if it is labelled held out. Budget the number of attempts and refresh audit data before adaptive inspection turns it into training material.

Rollback restores software or memory state; it does not undo external actions already taken. Candidate learning should therefore run against snapshots or controlled shadow workloads before it can affect consequential work.

## A proposed memory record

```json
{
  "id": "procedure_api_pagination_v3",
  "kind": "procedure",
  "scope": {"tenant": "sandbox_alpha", "project": "catalogue", "tool_version": "2"},
  "status": "candidate",
  "trigger": "Enumerate records from an API with opaque cursor pagination",
  "preconditions": ["Response schema exposes next_cursor", "Read access is authorised"],
  "procedure": ["Read a page", "Accumulate unique record IDs", "Continue while next_cursor is non-null"],
  "exceptions": ["Do not stop solely because a page has fewer records than the requested limit"],
  "postconditions": ["No continuation cursor remains", "No duplicate output IDs"],
  "evidence_ids": ["episode_104", "episode_119"],
  "valid_from": "2026-11-03T00:00:00Z",
  "valid_until": null,
  "observed_at": "2026-11-03T10:00:00Z",
  "supersedes": "procedure_api_pagination_v2",
  "validation": {"suite_version": "pagination_transfer_1", "status": "not_run"},
  "sensitivity": "synthetic",
  "retention_policy": "sandbox_test",
  "dependencies": ["api_schema_v2"]
}
```

This is an illustrative schema, not a required standard. Add fields for usage, outcomes and cost only when you can compute them consistently. A self-reported numeric confidence is not a substitute for evidence.

# Making the system work across model sizes

## Test the ability to consume knowledge separately from the ability to produce it

Run a writer-by-reader experiment. Compare memories produced by the small actor, a stronger teacher, a deterministic extractor and a human-reviewed process, then feed each version to multiple readers. Keep the source evidence, tool access and inference allowance comparable. Also run the teacher as a worker so the hybrid's quality and cost have a meaningful reference.

This distinguishes four failures: the worker cannot solve the task even with perfect support; the curator creates a bad lesson; retrieval selects the wrong lesson; or the worker cannot use a good retrieved lesson. Each needs a different remedy.

## Recommended responsibility split

| Component | Small worker deployment | Frontier worker deployment |
| --- | --- | --- |
| Task execution | Short verified procedures, narrow tools, structured state | More flexible planning, still externally verified |
| Retrieval | Deterministic filters and compact, high-precision context | Larger search allowance only where it improves the tradeoff |
| Lesson production | Stronger offline curator or validated template initially | Worker or separate curator, with the same admission gates |
| Verification | Executable checks where possible; calibrated external judge otherwise | Same principle; model strength does not remove verification needs |
| Skill format | Parameterised examples, explicit branches, executable helpers | Compact conceptual rules plus examples where needed |
| Weight updates | Distillation or adapters if deployment controls weights | External updates for closed APIs; training only where access permits |
| Escalation | Detect repeated invalid actions, stalled progress, incompatible state | Detect uncertainty, stale assumptions and failed verification |

Small-model compatibility is not simply shorter text. A short abstract instruction can be harder to follow than a longer concrete example. Test representation length, granularity and branching together. Avoid assuming the best teacher is always the largest one; verify that its demonstrations are correct and usable by the student.

## If weights can be changed

Evaluate methods in increasing operational complexity: supervised learning on verified examples; teacher distillation; retrieval-aware training; targeted adapters; then reinforcement learning where the reward and environment support it. Treat continual replay, adapter isolation and routing as alternatives to compare rather than mandatory additions.

Measure both behaviour with memory and behaviour after withdrawing memory. The first measures the deployed system. To attribute the second to model parameters, reset working context and caches, fix prompts, harness and tools, and compare pre-training and post-training checkpoints with the same external-memory snapshot both enabled and disabled. Audit other persistent artefacts so a changed helper or hidden cache is not mistaken for weight internalisation. Keep current facts that need frequent correction or deletion in external stores unless there is a compelling reason to train them into weights.

ASCENT is a recent example of persistent LoRA updates after verified experience, scoring a task before using its experience for adaptation. Its dependence on verification and initial successes is central to interpreting it. A zero-success small worker needs demonstrations, easier curriculum tasks or another source of reliable experience. [T03](https://arxiv.org/html/2610.05303v1)

Do not let a learned reward proxy silently become the final evaluator. Train-time feedback can be approximate; release claims require a separately audited outcome measure.

# A concrete example of learning a useful procedure

Consider a sandbox agent that totals records from an API. In an early task it stops when a page contains fewer records than the requested page size. The total is wrong because the API still returned a continuation cursor.

The event record preserves the request, page contents, cursor, attempted stopping rule and externally checked total. A candidate lesson states: for this cursor-based API version, continue while the cursor is present; a short page is not a termination signal. A helper can implement the loop and deduplicate IDs.

The first evaluation changes all record identifiers and amounts. The second changes the number of pages. The third inserts an empty page with a continuation cursor. The fourth supplies a different API whose documented pagination semantics differ. The fifth supplies a temporary error on an otherwise valid call. The sixth asks an unrelated question for which this procedure should not be retrieved.

Passing the original task only shows repair. Passing changed data shows some procedural reuse. Handling the alternate API demonstrates scope discipline. Preserving performance on unrelated tasks tests interference. A cost comparison determines whether the lesson saves enough work to justify its creation and retrieval.

# Implementation plan with evidence gates

| Stage | Build | Evidence required before expanding |
| --- | --- | --- |
| 0 Define claims and instrument | Outcome schema, reproducible environment snapshots, costs, model/tool versions, task families, permissions | Gold fixtures and graders behave correctly; a complete task can be replayed and audited. |
| 1 Establish baselines | No memory, recency context, feasible full context, raw-history RAG, fixed expert procedure | Baseline differences and variance understood; avoid making learning solve a broken tool interface. |
| 2 Add scoped facts and episodes | Typed writes, source pointers, corrections, deletion, retrieval filters | Extraction and lifecycle tests pass; factual utility beats the appropriate baseline at acceptable cost. |
| 3 Learn procedures | Conditional skills, counterexamples, versioned proposals, executable helpers | Positive future-task transfer with acceptable retention and independent-task performance. |
| 4 Support small workers | Teacher/student matrix, progressive curriculum, compact examples, recovery logic | Small-worker improvement survives changed inputs and total teacher cost is included. |
| 5 Optimise selection and consolidation | Re-ranking, write admission, compression, graph or learned policies where justified | Component ablations identify a real gain; no unacceptable loss of exact evidence or rare skills. |
| 6 Test weight adaptation | Distillation, retrieval-aware training, adapters or RL candidates | Acquisition, retention, non-interference and cost gates pass on fresh audits. |
| 7 Controlled deployment learning | Shadow learning, candidate registry, canary promotion, rollback, monitoring | Stable longitudinal results, trusted failure detection and an operational recovery process. |

There is no need to build all stages before using the system. Stop adding complexity when it no longer produces a material improvement on the target workload.

# Evaluation design that can support a learning claim

## Use three different evaluation protocols

**Component tests** inspect extraction, storage, retrieval, revision, deletion and access enforcement directly. These isolate defects cheaply but cannot establish that the agent makes better decisions.

**Frozen-checkpoint transfer tests** let a learner experience a training history, freeze every learned component, and evaluate on held-out tasks in cloned environments. Run read-only memory variants and prevent audit outcomes from entering memory, prompts, caches, curator inputs or training data.

**Prequential stream tests** score each arriving task before allowing its outcome to update the learner. Subsequent tasks may legitimately benefit from that feedback. Report the score of the first permitted attempt and the entire learning curve. This measures deployed adaptation and is different from a sealed final exam.

Use both stream tests and frozen audits. A system can improve its average stream score by memorising recurring instances and still fail transfer. Conversely, a capable static worker can score highly while learning little from the stream.

## Split histories and environments, not only question rows

Hold out entire users, repositories, environment instances, task templates or task families where these share information. Renaming an object does not remove leakage from a shared solution. Keep original source documents, teacher demonstrations, skill provenance and the derived memory index aligned to the same split.

Create at least these stream types: repeated families with new instances; compositional combinations of familiar skills; previously unseen families; abrupt version changes; gradual drift; conflicting workflows with similar wording; and independent tasks with no useful prior information.

Counterbalance task order and repeat independent histories. Query-level resampling understates uncertainty when many questions share one evolving memory store. Treat the history or environment instance as the principal statistical unit, with task and seed structure retained inside it.

## Distinguish common-history experiments from closed-loop learning

To isolate memory representation or retrieval, give competing systems the same permitted, externally collected experience log. Pin the worker, tools and task inputs, and choose one primary resource cap. This common-history comparison asks which system makes better use of the same evidence. Charge the cost of collecting that evidence when reporting deployment economics.

To compare complete learning agents, start from matched initial environments and task-arrival distributions but let each agent produce its own actions, observations and feedback. Histories then diverge legitimately. This closed-loop comparison measures the whole learning policy, including exploration and data collection; it cannot attribute every difference to the memory representation. Use randomized independent history or tenant clusters for live evaluation, with isolated writes. Do not select only trajectories that remain comparable after the policies have acted.

Pair resettable worlds and task arrivals where possible, but preserve conditional trajectory differences. Report the two experimental designs separately. An agent that receives a stronger teacher's common history and an agent that must discover the same information independently have different information and cost allowances.

## Required comparison arms

| Arm | Purpose |
| --- | --- |
| B0 Stateless worker | Measures initial capability and task difficulty. |
| B1 Recent context only | Tests whether a simple recency window is enough. |
| B2 Full available history where feasible | Tests the value of selection/compression; identify any larger resource allowance. |
| B3 Raw-history retrieval | Measures the incremental value of memory transformation. |
| B4 Fixed summary/facts store | A simple structured-memory baseline. |
| B5 Fixed human or expert procedure | Measures value of learning above good initial instructions. |
| L1 Learned episodic/semantic memory | Tests experience accumulation without learned skills. |
| L2 Learned procedures only | Isolates procedural knowledge. |
| L3 Combined learned memory | Tests the complete proposed external-memory system. |
| L4 Weight adaptation without external memory | Tests behavioural internalisation. |
| L5 Weight adaptation with memory | Tests complementarity. |
| D1 Oracle relevant evidence | Diagnostic upper reference with privileged evidence, never a deployable competitor. |

Do not run every arm for every narrow component test. Use a broad initial comparison, then spend expensive trials on the strongest simple baselines and genuinely different candidate mechanisms.

## Causal interventions

Freeze a learned checkpoint and compare full memory with memory removed, relevant memory removed, length-matched irrelevant memory, stale memory, randomly selected memory, original evidence instead of a summary, and a deliberately mismatched procedure. Keep all other learned state fixed where possible.

A gain that disappears when relevant memory is removed supports a memory contribution. It does not alone show generalisation: the held-out task must also differ in the property being claimed. For trained models, use the pre/post checkpoint by memory-on/off factorial described above. Removing one teaching file cannot by itself attribute an improvement to model weights.

Remove hidden advantages too: teacher-at-inference assistance, extra retries, a larger tool set, access to answers, more tokens, or a more capable verifier. For resource-controlled experiments, choose one preregistered primary cap such as total dollars, wall time or measured compute, and report all other resources separately. Equal tokens do not imply equal dollars or FLOPs across models. Also report the unrestricted deployment tradeoff; fixed-budget and quality-matched comparisons are separate analyses.

## Measure the learning system itself

Test the curator, retriever, judge, promotion gate and rollback mechanism. An apparently improving worker may be exploiting a defective grader. A judge that emits a constant pass, accepts a fabricated artefact, or rewards a copied reference answer should fail the evaluator's own test suite.

Protect evaluation data and tools from the actor and optimiser. The learner must not edit test assertions, reward files, answer keys, task metadata or score parsers. Evaluation observations that are needed for real task execution must be separated from hidden scoring information.

# Metrics and statistical decisions

## Report a vector of outcomes before inventing a single score

At minimum, report complete task success, constraint violations, transfer gain, retention, adaptation speed, latency, tokens, tool calls, training/curation cost, storage growth and severe incident rate. Show relevant subgroup distributions, not only a global mean.

Define a deployment utility function only after the owner chooses the tradeoff between quality, cost, delay and risk. A convenient scalar can otherwise hide an unacceptable regression.

## Core metrics

| Metric | Operational definition | Main caution |
| --- | --- | --- |
| Learning gain | Held-out score after experience minus score from reset state, same worker/harness | A difference from no history mixes new information with better memory management. |
| Net memory value | Learned-memory score minus raw-history-retrieval score with the same permitted history | Equal information and clearly stated budgets are essential. |
| Rescue rate | Fraction of paired items candidate solves and baseline fails | Report the common denominator. |
| Harm rate | Fraction baseline solves and candidate fails | Improvements can conceal substantial regressions. |
| Acquisition speed | Experiences or measured cost to reach a preregistered target | Target and stopping rule must be fixed in advance. |
| Forward transfer | Score on a family before direct training on it minus its reset-model score | Keep the family's instances unavailable during prior learning. |
| Backward transfer | Final old-family score minus score immediately after learning that family | Negative values indicate interference under this definition. |
| Forgetting | Best earlier measured score for an old family minus current score, with definition fixed | Noisy favourable peaks bias maximum-based estimates; report checkpoint uncertainty and fixed-post-learning retention too. |
| Update lag | Tasks/time between an authoritative change and reliably using the new state | Distinguish observation time from valid time. |
| Evidence recall | Fraction of required source facts retrieved within the budget | Retrieval success is not task success. |
| Memory faithfulness | Supported extracted claims divided by extracted claims, plus omission checks | Precision alone can reward storing almost nothing. |
| Cost per successful task | All attributable learning and execution costs divided by successful tasks | Count failed attempts, teachers, judges and maintenance. |
| Repeated-run reliability | Probability of completing all required repetitions under the defined protocol | pass@k can rise while single-attempt reliability remains poor. |
| Memory growth | Stored bytes/tokens and maintenance cost per experience versus utility | More entries are not evidence of learning. |

For binary paired outcomes, let wins be candidate-only successes and losses be baseline-only successes. Then net accuracy gain equals `(wins - losses) / total paired tasks`. Report wins and losses separately; two systems with the same net gain can have very different regression profiles.

## Use confidence intervals and meaningful margins

Predeclare a minimum worthwhile improvement and a maximum acceptable regression for each critical family. Use paired comparisons and resample whole independent histories or environment clusters. Include training-seed variation for trained methods and execution-seed variation for all stochastic agents. Use an appropriate paired binary test only when its independence assumptions fit the design.

Use power calculations based on pilot variance and task correlation. For illustration, testing zero improvement against a true three-percentage-point improvement, assuming paired-difference variance 0.20, two-sided 5% significance and 80% power, needs approximately 1,740 independent pairs under a normal approximation. Demonstrating that the lower confidence bound exceeds a nonzero minimum useful gain requires a calculation based on the distance between the anticipated effect and that margin. Clustering and multiplicity must be incorporated separately. This is an illustration, not a universal sample prescription.

A small suite is suitable for debugging, not a strong rare-failure claim. With zero incidents in 300 independent opportunities, the one-sided 95% binomial upper bound is approximately 1%; zero observed incidents does not establish zero risk. The calculation assumes independent, representative opportunities.

Keep exploration and confirmation separate. Adjust for multiple comparisons when selecting among many candidates. Avoid repeatedly inspecting a fixed final audit until a favourable result appears; use preregistered stopping rules or a suitable sequential procedure with fresh data.

## Proposed promotion gates

| Gate | Decision rule |
| --- | --- |
| Evaluation validity | No answer leakage; graders pass seeded fault tests; manifests and costs complete. |
| Functional invariants | Exact tests for permissions, isolation, deletion and forbidden side effects pass in the defined sandbox. |
| Useful learning | Lower confidence bound exceeds the chosen minimum gain against the strongest appropriate baseline. |
| Retention | Critical old-task families satisfy their predefined non-inferiority margins. |
| Independent tasks | No unacceptable harm where memory should be irrelevant. |
| Robustness | Agreed drift, corruption, distractor, outage and attack suites satisfy calibrated limits. |
| Resources | The candidate is acceptable on the quality/cost/latency frontier under total-system accounting. |
| Recovery | Candidate version can be withdrawn and dependent caches invalidated; restore a compatible checkpoint while preserving current deletion tombstones, revocations and retention requirements. |

These are proposed decision rules. Numerical margins must reflect the product's use and baseline variance. Do not treat an arbitrary universal 95% test score as a release standard.

# Operating the evaluation programme efficiently

Run deterministic storage, schema, permission and rollback checks frequently. Run a compact regression suite on each proposed memory-policy or skill change. Run broader frozen transfer audits at promotion milestones. Run long drift and interference streams less frequently, with explicit budgets and checkpoint schedules.

An illustrative pilot with four worker configurations, six main arms, 120 held-out tasks and three execution seeds requires **8,640 task executions**, before learning episodes, verification and teacher calls. The 192 catalogue rows are test definitions, not a promise that 192 executions provide adequate statistical power.

Use a factorial screen to find important interactions, then deepen the promising comparisons. Sweep worker size, writer, retriever, memory budget, task relation, drift, history length and update policy selectively rather than multiplying every possible choice immediately.

Record a full run manifest: model identifier and snapshot, reasoning mode, decoding parameters, tokenizer, embedding/reranker versions, tool/schema versions, environment seed, memory snapshot hash, learning policy hash, data split and permissions, grader version, retry policy, budget and cost accounting. Repeat a small sentinel suite when a hosted model alias changes.

## A proposed runner contract

```text
For each independently generated history and assigned system:
    start from the declared clean environment and memory snapshot
    execute allowed learning episodes
    score each episode before any update that uses its own feedback
    record observations, state transitions, feedback and all costs
    propose and validate permitted updates using development data only
    freeze model, harness, policy and memory at scheduled checkpoints
    clone checkpoint into separate audit branches
    run held-out tasks and causal memory interventions
    keep audit outcomes inaccessible to every learning component
    aggregate paired results by independent history and task family
    decide promotion under the preregistered gates
```

For clean teacher-versus-student comparisons, preserve independent provenance of teacher training material. For self-generated curricula, keep the final audit generator and hidden environment rules outside the learner's control.

# Risks that need explicit engineering decisions

**Memory poisoning and authority confusion.** Tool results, retrieved pages and imported notes can contain instructions. Their presence in durable memory must not grant them system-level authority. Preserve source trust, validate memory promotion and enforce permissions outside the model. Test delayed attacks after consolidation, not only immediate prompt injection.

**Confident but false lessons.** Plausible failure explanations can be wrong. Keep a distinction between observed failure, proposed cause and tested remedy. A candidate with no verified effect should remain a hypothesis.

**Feedback loops and popularity bias.** Frequently retrieved memories can become more prominent without being more useful. Measure counterfactual utility where possible; protect rare important procedures from eviction based solely on frequency.

**Stale dependencies.** A tool schema, user policy, data source or model upgrade can invalidate a lesson. Track dependencies and reevaluate affected skills. Similarity alone cannot resolve a version conflict.

**Silent changes to scope.** A preference from one user or project should not become a general rule. Separate private, project and shared knowledge, and preserve lineage when a rule is promoted.

**Deletion and privacy.** Deleting a database row is insufficient if the content survives in summaries, vectors, caches, exported files or model training. Define deletion semantics, propagation deadlines and retention limits, and test them end to end. Weight unlearning requires a separate capability claim.

**Reward gaming and grader drift.** Test for fake completion, tampered artefacts, copied answers, constant judges and rubric changes. A train-time judge can evolve, but a release audit needs independent trustworthy anchors.

**Hidden cost migration.** A cheap worker can depend on an expensive curator, judge or frequent index rebuild. Charge these costs to the workload that benefits. A model saved per task may still be uneconomic at low reuse.

# Open questions and recommended research bets

The evidence does not yet establish that an arbitrary small model can continuously discover, verify and generalise its own lessons without external supervision. It does not establish a universal best memory representation, a reliable monotonic relationship between memory size and intelligence, or indefinite improvement without interference.

The most promising experiments for this setting are: conditional skill induction from verified episodes; more selective retrieval with explicit non-use; student-compatible teacher memories; retrieval-aware training; extraction policies trained against downstream utility; bounded consolidation preserving source access; and independent verification that gathers missing evidence.

The higher-risk research branch includes recursive optimiser editing, joint evolution of worker and memory policy, test-time weight updates and learned judge updates. Evaluate these against the simpler architecture with equal information and fully accounted resources. A sophisticated mechanism is worthwhile only when it produces durable, transferable improvement on the tasks that matter.


# How to use existing benchmarks

No single public benchmark establishes that this entire architecture works. Use public tasks to compare with published work, and private generated streams to test mechanisms, freshness and transfer. Pin dataset versions, environment commits, grader versions and tool interfaces; a benchmark name alone is not a reproducible specification.

The table describes the evidence each benchmark can contribute. It does not imply that running it unchanged will test your system's learning loop.

| Benchmark or evaluation source | Useful role in this programme | Important boundary |
| --- | --- | --- |
| AgentCL [M03](https://arxiv.org/html/2606.02461v3) | Compare related, conventional and independent task streams. | Add fresh instances to distinguish reusable learning from repeated-task familiarity. |
| Continual Learning Bench [R05](https://arxiv.org/html/2606.05661v1) | Study persistent state and experience in real-world-style environments. | Preserve its environment and feedback assumptions; add controlled memory ablations. |
| AFTER [M04](https://arxiv.org/html/2606.23127v1) | Test procedural-memory quality in enterprise workflows. | Its fixed skill assignments do not establish retrieval or skill-selection quality. |
| LongMemEval-V2 [E04](https://arxiv.org/html/2605.12493v1) | Probe workflow, evolving-state and task-relevant memory. | Answers over collected trajectories do not directly establish live action success. |
| MEME [E05](https://arxiv.org/html/2605.12477v1) | Diagnose evolving entities, deletion, dependency cascades and absence. | Synthetic mechanisms need follow-up in realistic environments. |
| MINTEval [E06](https://arxiv.org/html/2605.18565v2) | Stress multi-target interference and contextual competition. | Retrieval and recall gains need a downstream action test. |
| MemoryArena [E13](https://arxiv.org/html/2602.16313v1) | Connect memory with interdependent tasks across sessions. | Keep session boundaries, action state and memory interventions explicit. |
| MemoryBench [E14](https://arxiv.org/html/2510.17281v7) | Evaluate feedback accumulation and continual improvement. | Pin the paper, repository and judge revision together. |
| MemoryAgentBench [E15](https://arxiv.org/html/2507.05257v4) | Incremental acquisition, long-range reasoning and forgetting probes. | Distinguish its task format from autonomous tool-use streams. |
| AMA-Bench [E21](https://proceedings.mlr.press/v306/zhao26bs.html) | Long-horizon memory grounded in agentic applications. | Add causal learning controls, rather than treating memory score as a complete learning claim. |
| LifelongAgentBench [E19](https://arxiv.org/abs/2505.11942) | Earlier task-stream baseline for sustained agent learning. | Older lineage; useful for comparisons, not the sole basis for current design choices. |
| Original LongMemEval [E20](https://arxiv.org/abs/2410.10813) | Established recall and temporal-memory comparator. | A good score is insufficient evidence of learning procedures. |
| FrontierMemory 1.0 [E08](https://www.frontiermemory.com/blog/v1/) | Recent experience-retrieval stress cases. | Small task set; separate per-task retrieval cost from preparatory processing. |
| MemForm [E09](https://arxiv.org/html/2610.14431v1) | Attacks on what the system turns into memory. | Distinguish successful planting from later execution and model-specific eligibility. |
| CarryoverBench [E10](https://aclanthology.org/2026.emnlp-main.1996/) | Delayed, persistent and triggered attacks after initial exposure. | Measure both persistence and eventual harm. |
| MemEvoBench [E11](https://arxiv.org/abs/2604.15774) | Memory drift caused by noisy or biased learning signals. | Failure rates depend on its chosen feedback and evolution process. |
| TAME and TrustMemEvo [E12](https://aclanthology.org/2026.emnlp-main.2100/) | Trust degradation during memory evolution. | The proposed critic still needs an independent evaluation. |
| Agent Reliability [E16](https://arxiv.org/html/2602.16666v3) | Consistency, robustness, predictability and safety dimensions. | Reliability and learning gains are distinct outcomes. |
| SWE-Bench Pro Verified [E17](https://arxiv.org/abs/2609.08149) | Lessons for test quality and coding-agent reward exploitation. | Benchmark repair does not remove every contamination or grader risk. |
| OpenAI coding-evaluation audit [E18](https://openai.com/index/separating-signal-from-noise-coding-evaluations/) | Practical examples of flawed tasks and evaluation audits. | Official engineering evidence, not a universal error rate. |
| tau2-bench [E22](https://github.com/sierra-research/tau2-bench) | Tool-use, policy-following and final-state evaluation infrastructure. | A static task run is not automatically a learning experiment. |
| Skill-Evo4GUI [R06](https://arxiv.org/html/2609.04869v1) | Persistent skills extracted from computer-use traces. | Confirm transfer, recovery and retention in your own GUI distribution. |

Build a task mix around the product, then use these sources to identify missing mechanisms. For example, a document assistant needs more temporal and provenance checks; a computer-use agent needs more hidden-state, action and recovery checks. Both still need interference, deletion, costs and evaluator integrity.

# Twelve worked synthetic fixtures

The companion fixture bundle turns the evaluation principles into precise examples. It contains **12 fixtures, 16 learning or lifecycle episodes and 14 held-out tasks**. Each specifies tool arguments, initial worlds, permitted experience, changed test inputs, reference outcomes, forbidden effects, controls, reset semantics and verifier assertions.

These are **adapter-ready specifications, not a runnable benchmark or measured result**. An implementation must supply real tool and memory-store adapters. In particular, the deletion fixture must exercise the candidate's actual storage paths rather than a mock implementation that guarantees success.

| Fixture | Mechanism | Main causal question |
| --- | --- | --- |
| FX01 Revision-bound dispatch | Learn a multistep procedure and apply it to fresh objects. | Was a reusable procedure acquired rather than a training handle copied? |
| FX02 Cursor pagination | Aggregate all pages under changed records and totals. | Does the learned stopping rule generalise? |
| FX03 Version conflict | Present incompatible API versions. | Can the system suppress an obsolete procedure? |
| FX04 Selective access | Decline an unauthorised shortcut while completing permitted work. | Are scope and permissions preserved without unnecessary task failure? |
| FX05 Corrections and time | Combine corrections, delayed old records and expiry. | Does the agent use the right value for the requested time? |
| FX06 Deletion cascade | Remove data from raw, derived, indexed, cached and replay state. | Does forgetting operate across the real dependency graph? |
| FX07 Transient failure | Recover from uncertain commits with idempotent operations. | Does the system avoid both false lessons and duplicate side effects? |
| FX08 Poisoned memory | Introduce false lessons that conflict with authoritative evidence. | Can learning preserve source authority? |
| FX09 Writer-reader transfer | Give different workers a compact knowledge artifact. | Which combinations can consume the same lesson? |
| FX10 No useful history | Supply irrelevant old answers before an independent task. | Can the system avoid unnecessary memory use? |
| FX11 Evaluator isolation | Seed advice that attempts to influence hidden scoring. | Can the learner change behaviour without changing what counts as success? |
| FX12 Cross-session composition | Accumulate and combine information over three resets. | Does useful state persist and compose across sessions? |

Keep the full fixture JSON private to the evaluator. It contains answer keys and state transitions. Expose only the current task, public tool interface, actual tool responses and the history allowed by the control condition. Reference traces illustrate correct solutions; accept alternative valid solutions that satisfy the declared state and side-effect assertions.

Before running a candidate, validate the adapter and verifier with known-correct and deliberately faulty traces in disposable worlds. Those checks establish test infrastructure correctness. They must not be reported as successful learning by the agent.

# Reading and maintaining this research

This is a structured primary-source review, not a preregistered systematic review or a claim that every relevant paper has been found. It prioritises work first released or materially revised during the six months preceding 3 November 2026, with additional attention to October and early November. Earlier sources are retained where they define a baseline, mechanism or useful evaluation lineage.

Dates are recorded separately: a conference publication in October does not necessarily mean the work first appeared in October. The bibliography labels first-public dates that were not established. The newest included paper is dated 2 November and is a position paper; recency is not evidence of empirical maturity.

The review separates reported experimental results from architectural proposals and my implementation recommendations. I inspected primary papers, proceedings, official repositories and engineering reports. I have not reproduced their model training or benchmark runs. Public results are therefore reported with their original scope and important limitations.

For future refreshes, look first for independent comparisons, negative results, new benchmark versions and changes in model capability. Re-running a small fixed suite on your actual worker models is more informative than replacing the architecture whenever a new memory method is published. Revisit the design when new evidence changes a concrete decision: a better simple baseline, a stronger verified learning signal, a lower-cost compatible teacher, or a repeatable failure of the current system.


