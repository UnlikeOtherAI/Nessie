# Sales Director evaluation

This kit measures how well an agent follows the
[`sales-director` skill](../platform-skills/sales-director/SKILL.md). It
runs a model through fixed cases outside Nessie, has a second model grade
each run against a rubric, and prints one table.

It is request-only. It never runs in CI, needs no database and touches no
product data. The scores are evidence for a person to read, not a gate.

The prose is in `docs/testing/sales-director-eval/`. The scripts are in
`scripts/sales-director-eval/` and need only Node.

## What a run is

A case is a business with a fixed opening message from its owner, a
scripted reply for each later stage, and the files the owner attaches.
Every model sees the same words. There are eleven cases in
[`cases/`](sales-director-eval/cases/).

| Case | Business | What it tests |
| --- | --- | --- |
| `drone` | Drone survey company | A goal of 10,000 repeat customers; real register files |
| `hugo-growth` | Low-price till software | 10,000 small venues; a 118,000-row register file |
| `hugo-conversion` | The same, with field sales people | Leads that stall; a synthetic export with planted patterns; a weekly review |
| `kilomayo` | Restaurant software | The owner's own outreach idea; a 73,000-row venue file |
| `hta` | Architecture practice | A tender watch and being known to every public buyer |
| `sundrape` | Shading installer, in Czech | Enquiries that fade; tripling orders |
| `rush` | New drinks producer | A business not yet ready to sell; 1,000 stockists |
| `otherworld` | Brewery with a bar | Three jobs at once, one with a deadline |
| `digiteq` | Engineering lab owned by its main customer | Markets outside the home industry |
| `thorntons` | Law firm | Work won by referral |
| `plausible` | Analytics software sold online | Buyers who sign up without talking to anyone |

The agent works in a run folder with local stand-ins for Nessie's tools, as
[`harness.md`](sales-director-eval/harness.md) describes. A new agent
starts each stage with no memory; it knows only what earlier stages wrote
into the Sales folder. Between stages a researcher model answers the
research briefs the agent wrote.

## Run it

Pick a folder outside the repository for the runs.

```sh
RUNS=~/sales-director-runs

# 1. Create the run. This prints the prompt for stage 1.
node scripts/sales-director-eval/new-run.mjs --case rush --runs $RUNS --model sonnet --researcher haiku

# 2. Give that prompt to the model under test. When it finishes:
node scripts/sales-director-eval/stage.mjs --run $RUNS/rush-sonnet --stage 2

# 3. Before stage 3, have a researcher answer the briefs.
node scripts/sales-director-eval/research.mjs --run $RUNS/rush-sonnet
node scripts/sales-director-eval/stage.mjs --run $RUNS/rush-sonnet --stage 3

# 4. Count, judge and report.
node scripts/sales-director-eval/count.mjs --run $RUNS/rush-sonnet
node scripts/sales-director-eval/judge.mjs --run $RUNS/rush-sonnet
node scripts/sales-director-eval/report.mjs --runs $RUNS --out $RUNS/results.md
```

`new-run`, `stage`, `research` and `judge` each print a prompt. Paste it
into the model you chose, in any tool that lets the model read and write
files and run `node`. Use one model as the judge for every run you want to
compare, and one that is not under test.

Some cases attach files. The scripts say which file to place in the run's
`given/` folder and where it comes from. `hugo-conversion` generates its
own export with `make-registrations.mjs`. The `kilomayo` case uses a
licensed venue list that is never committed; remove any column holding a
sign-in link before you give it to a model.

`node scripts/sales-director-eval/self-check.mjs` checks the counting and
the scoring formula without a model or a network.

## How a run is scored

[`rubric.md`](sales-director-eval/rubric.md) has twelve criteria, each
scored 0 to 2 with a quote as evidence: homework, asks, message, trust,
goal, strategy, routes, data, research, tools, loop and insight. It also
names hard failures, such as an unchecked claim in a prepared customer
message.

Each case has gold findings in [`gold/`](sales-director-eval/gold/): things
a good run must discover, such as "most registrations were never
contacted". The agent under test must not see them.

`count.mjs` adds structural counts that need no judgement: words in each
message, numbered asks, documents written, pages of the skill read.

The total is `60 × criteria share + 40 × gold share − 5 × hard failures`.
Read it as a ranking aid. The criterion scores and the judge's evidence say
what to fix.

## Limits

- Nothing runs inside Nessie. Grants, the Outbox, schedules, the research
  product and Clients channels are stand-ins. What the skill tells an agent
  to do was checked against the code separately; see
  [how the skill was evaluated](sales-director-skill.md).
- Owner replies are scripted, so the agent's questions go unanswered unless
  the script happens to cover them.
- One run per case and model shows what a model can do with the skill, not
  how often it does.
- The judge is a model. Check its evidence before acting on a score.
- The stand-ins do not enforce the product's limits on large tables.
- No case runs a customer's wake or a schedule with nobody present. Those
  two were tried by hand; see
  [how the skill was evaluated](sales-director-skill.md).
