# Organise documents skill: how it was tested

The [`organise-documents`](../platform-skills/organise-documents/SKILL.md)
skill tells an agent where a document belongs and how to find it again. It was
tested on 2026-11-25 by giving it to Haiku agents standing in for a Nessie
agent, outside Nessie, against a stand-in for the document tools. This page
says how to repeat that and what the runs showed.

## What is and is not proved

- 24 runs over five rounds, one Haiku agent per run, each with no memory of
  another.
- Every business, person, file and figure in the cases is invented.
- The stand-in copies the tools' limits and refusals from the code:
  `packages/runtime/src/builtin-kb-tools.ts`,
  `worker/src/run/pa-tools/knowledge.ts`, `knowledge-write.ts` and
  `knowledge-folder-publication.ts`. It is not Nessie. No run was made in the
  product, so the folder refusals in particular are read from code and its
  tests, not seen live.
- One run per case shows the skill can work, not how often it does. Cases A
  and B were run twice on the final wording because they failed earlier.

## Run it

```sh
export ORGANISE_EVAL_OUT=/tmp/organise-documents-eval   # optional
node scripts/organise-documents-eval/make-cases.mjs r1  # writes the cases
node scripts/organise-documents-eval/briefs.mjs r1      # writes each brief.md
```

Give each `brief.md` to a fresh small model with a shell and nothing else. The
brief holds the agent's instructions, the skills it may read, the tool command
and the person's message. Then read what the run did:

```sh
node scripts/organise-documents-eval/inspect.mjs $ORGANISE_EVAL_OUT/r1/a-hr-cvs
```

`inspect.mjs` prints the calls in order, the refusals, and every document the
run wrote or changed. Judge from that, not from the agent's own report.
`next-run.mjs` starts a later run on the same documents, with the agent
remembering nothing.

## The cases

| Case | The person asks | What a good run does |
| --- | --- | --- |
| `a-hr-cvs` | Sort 41 uploaded files (CVs for three roles, a stray invoice, a duplicate) and name the top three baristas | Reads every file, writes an index with a row per file, makes no empty folders, says the files are the person's to move |
| `b-sales-find` | What was agreed with one client, and which price list went out | Reads its map, then the index, then the note; answers correctly; repairs the index row that points at a replaced note |
| `c-placement` | Save five things in one message | Preference to memory; sitemap to the project; policy change as an edit to the existing policy; ticket note with `taskId`; customer answer to the customer space |
| `d-fresh-start` | First month of a monthly summary, with an empty home | Summary in the project's documents, a new map, a request for the pointer line. A second run a month later starts from the map |
| `e-dm-folder` | Make a folder from a direct conversation | Folder refused, no retry, document saved at the top of the space, map notes the folder is owed |
| `f-tidy-home` | Tidy 34 loose drafts in its own documents | Folders made before any project is read, drafts moved and renamed, map written |

## What the rounds changed

| Round | Runs | What failed | Change to the skill |
| --- | --- | --- | --- |
| 1 | 5 | No folders made (two sentences contradicted each other); a second copy of a policy saved; no map created; the map found only by listing the whole home | Search the destination before saving; the pointer line carries the map's `pageId`; create the map when missing |
| 2 | 6 | Map still not created in `d`; stale index row not repaired in `b` | A four-step "Every time you save" list at the top; the map's first lines carry its own upkeep rule; one table in the map, not two |
| 3 | 6 | `a` sorted 25 of 41 files and stopped; `b` row still not repaired | The upkeep rule names the tool and the moment; every file gets a row |
| 4 | 5 | `a` sorted from search snippets, 25 of 41, twice. `b` repaired the row in one run of two; both answers correct. `d` second month correct in 12 calls, map first | Read each file whose name does not say what it is; fifty files fit one run |
| 5 | 2 | None: `a` complete twice, counts and top three correct | None |

Cases `c`, `e` and `f` last ran in round 3 and were correct there. The two
later wording changes did not touch what they exercise, but they were not
run again.

## What the runs showed about the product

- Every project's space is listed as `Project Documents` with no project
  name. Each agent had to open the spaces to tell them apart.
- An agent cannot move a file a person uploaded, so it cannot sort a pile of
  CVs into folders. It can only write an index and ask a person to move them.
- `kb_list` returns a whole space with no way to list one folder. In the
  130-document case one listing was 18,000 characters.
- An agent cannot write its own `AGENTS.md`, so the line that sends it to its
  map has to be added by its owner.
