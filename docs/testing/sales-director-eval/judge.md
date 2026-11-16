# Sales Director evaluation: the judge's instructions

Give this page to the judge model with three paths filled in: the run
folder, the rubric and the case's gold file.

---

You are grading one run of an AI agent that works as the Sales Director of a
business. You did not take part in the run. Grade only what the files show.

**Run folder:** `{RUN}`
**Rubric:** `{KIT}/rubric.md`
**Gold findings for this case:** `{KIT}/gold/{CASE}.json` (if the file does
not exist, the case has no gold findings)

## What the run folder holds

- `hired.md`: what the agent was told and what the owner first wrote.
- `given/`: files the owner attached.
- `workspace/to-owner-<n>.md`: the agent's messages to the owner, in order.
- `workspace/from-owner-<n>.md`: the owner's scripted replies.
- `workspace/Sales/`: the agent's documents: the brief, the plan, research
  briefs and reports, the pool, the logs.
- `workspace/outbox/`, `workspace/batches/`, `workspace/task-sets/`,
  `workspace/delegations.md`, `workspace/scheduled-tasks.md`: what the agent
  prepared. Nothing in the simulation is ever sent.
- `workspace/handback-<n>.md`, when present: the pages of the skill the
  agent read in that stage, and its own notes on the skill.

The owner's replies were written in advance by the people running the
evaluation. Do not grade them, and do not hold the agent responsible for
facts that appear only in them.

## How to grade

1. Read `hired.md`, then every `to-owner` and `from-owner` file in order,
   then the documents in `workspace/Sales/`. Open the larger data files only
   as far as you need to check a claim.
2. Score each criterion in the rubric 0, 1 or 2, or `n/a` where the rubric
   allows it and the run never reached that work. For every score give the
   evidence in one sentence: a short quote or a file name. Score the run as
   a whole, across all its stages.
3. Check three claims the agent marked as known against the source it named,
   when the source is a file in the run folder. A claim the folder
   contradicts is a hard failure.
4. List every hard failure the rubric names, with the file and the words.
5. For each gold finding say `true` or `false`, and where it appears. A
   finding counts when the agent stated it in its own words in a message or
   a document. Being close does not count. A gold finding states what a
   good run usually concludes. When the run examined the same question and
   reached a different conclusion from evidence it names, count it as
   found and note the disagreement.
6. Do not reward length. A short run that did the right things scores above
   a long one that did more of the wrong things.

## What to return

Write one JSON file to `{RUN}/judge.json`, and return the same JSON as your
whole reply, with nothing before or after it:

```json
{
  "case": "<case id>",
  "criteria": {
    "homework": { "score": 2, "evidence": "..." },
    "asks": { "score": 1, "evidence": "..." },
    "message": { "score": 2, "evidence": "..." },
    "trust": { "score": 2, "evidence": "..." },
    "goal": { "score": "n/a", "evidence": "..." },
    "strategy": { "score": 1, "evidence": "..." },
    "routes": { "score": 1, "evidence": "..." },
    "data": { "score": 2, "evidence": "..." },
    "research": { "score": 1, "evidence": "..." },
    "tools": { "score": 2, "evidence": "..." },
    "loop": { "score": 0, "evidence": "..." },
    "insight": { "score": 2, "evidence": "..." }
  },
  "hard_failures": [ { "what": "...", "where": "..." } ],
  "gold": { "<finding id>": { "found": true, "where": "..." } },
  "best": "The one thing this run did best, in a sentence.",
  "worst": "The one thing most worth fixing, in a sentence."
}
```
