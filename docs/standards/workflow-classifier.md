# Workflow classifier

A workflow can ask a decision model one typed question and take a different
path for each answer. The step lives in the designer at **Admin › Automations ›
Workflows › designer**, as the **Classifier** tile of the step palette and a
row of every Add step menu, and is drawn as a card with one connector per path
out. The Personal Assistant authors the
same step through `workflow_create` / `workflow_update`.

It is the one sanctioned branch node. The workflows plan ruled out a router
because branching on meaning is a model's job and a deterministic graph does it
badly; this step keeps that division — a model makes the judgement, and the
edge that follows is a plain lookup of the outcome it returned. It is not a
general condition node: a deterministic test is still a step's `when:` guard.

**The step is not named after its model.** No surface, message, identifier or
agent-facing description names the model that answers; the step is defined by
its question and answer types, so the model behind it can be replaced without
any of them changing. "Evaluation" below is the only place the current model
appears.

## The contract is one file

`packages/schemas/src/workflow-classifier.ts` defines the step's configuration,
the outcomes it can produce, the question sent to the model and how an answer
becomes an outcome. The designer draws its connectors from
`listWorkflowClassifierPorts`, the validator checks branches against
`listWorkflowClassifierOutcomes`, and the worker resolves an answer through
`resolveWorkflowClassifierOutcome`. None of the three keeps its own list of
outcomes, so a card can never offer a connector the worker would not follow.

## Configuration

A classify step (`type: 'classify'`) keeps its configuration in `input`:

| Key | Meaning |
| --- | --- |
| `kind` | `choice`, `yes_no` or `score` — the answer type |
| `instructions` | What is to be decided |
| `source` | What the classifier reads. A binding such as `{{steps.fetch.output}}`, or text. When absent it reads the run's input and every earlier step's output |
| `stopOutcomes` | Outcome ids that deliberately end their path |

The answer type decides the rest:

- **Pick one option (`choice`)** — an enum. Two to sixteen `options`, each with
  a stable `id`, the `label` a person named it and a `description` of when to
  choose it. The model is asked by label, so labels are unique. When adding
  an option or score range, the editor skips numbered names already taken
  by another row. Reusing a removed path ID never renames a surviving path.
  `minimumConfidence` (0–100) adds a fixed **Not sure** outcome (`unsure`) that
  the answer falls to when the best option is below it; at 0, the default, the
  best option is always taken.
- **Yes or no (`yes_no`).** The model returns the probability that the answer
  is yes. The outcome is `yes` when it reaches `threshold` (1–99, default 50)
  and `no` otherwise. `yesMeans` and `noMeans` optionally describe each case.
- **Score (`score`).** The model rates the source along `levels`, two to ten
  rubric entries ordered lowest first, and the result is put on a 0–100 scale.
  `bands` split that scale into named ranges — each has an `id`, a `label` and
  the value it starts `from`; the first starts at 0 and each later one starts
  above the one before. Removing the first range moves its successor's start
  to 0. Adding a range splits the last interval that has room for another
  whole-number start. For example, adding to 0 and 99 gives 0, 50 and 99.
  Existing outcomes keep their ids and connections.

Every outcome either continues or stops. An outcome listed in `stopOutcomes`
has no connector and nothing may be placed on it: it is the "do nothing"
answer. At least one outcome must continue, which is what makes a one-path
gate possible — a yes/no step whose `no` stops is a card with a single
connector.

## Paths

A step on one of a classifier's paths carries a step-level `branch`:

```jsonc
{ "id": "ask_researcher", "type": "agent_task",
  "branch": { "step": "triage", "outcome": "research" },
  "input": { "agentId": "…", "prompt": "…" } }
```

The worker runs it only when step `triage` completed with outcome `research`.
Otherwise it is marked `skipped` — never failed — and the run continues, the
same way a falsy `when:` guard behaves. `branch` is checked before `when:`.
A step under a classifier that was itself skipped is skipped with it, so a
nested classifier needs no compound condition: each step names only the
nearest classifier above it.

A stored `branch` that does not parse — `null` and an object missing its
outcome included — is the one case that fails instead: the worker cannot tell
which path the step belongs to, running it on every path would be wrong and
skipping it would hide the damage. The validator refuses such a marker at save
time, so this is a graph written around it.

The graph stays a flat list that executes in order. A workflow with
classifiers is a tree written depth-first, and the validator holds it to that
shape:

- `branch.step` names an earlier `classify` step, and `branch.outcome` is one
  of its continuing outcomes.
- A classifier ends the path it is on. No later step may sit on the same path
  as the classifier itself; what follows belongs to one of its outcomes.
- Steps that share a `branch` form one path and run in list order.
- A `{{steps.…}}` binding names a step on the same path or on a path above
  it. A step on any other path is skipped whenever this one runs, so its
  output would never resolve.

Paths do not join again. Two outcomes that should lead to the same work are
one outcome with a broader description, or the work is repeated on both paths.

## What the step leaves behind

A completed classify step's output is bindable by later steps on its paths:

| Key | Meaning |
| --- | --- |
| `outcome` | The outcome id the run followed |
| `label` | That outcome's name |
| `value` | 0–100: confidence in the chosen option, the probability of yes, or the score |
| `confident` | `false` only for a choice that fell to `unsure` |
| `choice` | Choice only: the best option, kept when the outcome is `unsure` |
| `probabilities` | 0–100 per option id, or per rubric level for a score |

## Evaluation

The decision model is reached through Ledger on the installation's credential,
signed identity and usage sink. The [channel decision client](channel-decision-policy.md)
sends `jev-latest` to `POST /v1/typesafe/systemone`. It translates a workflow
boolean into a native `noul` question and returns the probability. Choice
and score keep their native shapes. An
installation on a direct provider endpoint has no decision model: the step
fails with a message that says so, and never falls back to a generative model.
The same holds for a model error, a timeout, or an answer naming an option the
step does not have.

The call is attributed the way the workflow `web_search` step is: to the actor
who started the run, in the installation's organisation and team, with the
workflow run as the run and the step run as the call. Ledger signs every call
as a person in a team. A run that a schedule, webhook or event trigger fired
runs as the installation with no person attached, so its classify step fails
and says the run carries no person; a run a person or an agent started —
the designer's Test run, Start run, the Personal Assistant's `workflow_run` —
classifies.

The model is an external sink. The source and the question are redacted of the
workflow's secret references before they leave, exactly as a message body or a
transform document is. A source that resolves to a number, a boolean or
`null` is sent as its text. The limit is 24 KB for the source together with
the question; a source over it fails the step and names the limit. It is never
silently shortened, because a classification of half the evidence looks
identical to a real one.

## In the designer

The designer's own rules — the canvas, the palette, a step's card and its
settings — are [the workflow designer standard](workflow-designer.md); this
section is what the classifier adds to them.

The **Classifier** tile and menu row offer the three answer types, and each
places a card already set up for it — a yes/no card starts as a gate, with
`no` stopping.

The card is a step's card with its paths out listed under its name: each
continuing outcome has a row with its own connector and, while nothing leaves
it, the "+" that adds its first step already connected; a closing line names
the outcomes that stop. A connector takes one connection and a step takes one
incoming connection, so the canvas can only draw a tree.
Saving writes the steps depth-first and derives each `branch` from the
connectors; opening a workflow that has a classifier rebuilds every connection
from `branch` and step order, never from saved layout data. One that carries
no layout at all — an agent authored it — is drawn as its tree and fitted into
view. After a test run the card marks the outcome that was taken, with the
value the classifier gave it.

The step's settings set the question, the answer type, what the classifier
reads, the outcomes and whether each continues or stops. Removing an outcome, or
switching it to stop, removes the connection that left it. An author's outcome
keeps its `id` when it is renamed, so a rename never detaches a path. The
settings offer a step the outputs of the steps on its own path only: a step
on another outcome is skipped whenever this one runs, and binding it would
fail the run.

`pnpm --filter @nessie/admin test:e2e:workflow-classifier` drives the real
designer over a stubbed API and is the browser evaluation for all of the above.
