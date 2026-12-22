# The documents

Put them at the top of the project's own space: the `Project Documents` that
`kb_list` marks as this conversation's project. Never put them in your own
documents, where the project cannot read them. Use exactly these titles. Nessie
looks for `project-brief.md` to know the project has been through this.

Call `kb_list` right before you write, even if you called it earlier: the
space's id does not carry over from one answered card to the next. Write them
with `kb_document_compose`, where the title is the name without
`.md`. If the document exists, change it with `kb_document_edit` and keep
what people wrote. Each one is a draft until a person publishes it: call
`kb_publish_request` for each and say they are waiting.

Rules for all of them:

- Write in the language the person answered in.
- One page each if you can, two at most. Lead with the decision, then the reason.
- Mark where each statement comes from: **decided** (they chose it), **assumed**
  (you chose it; say why) or **open** (nobody knows yet).
- No filler sections. Leave out a heading with nothing under it.
- Never write secrets, private contact details or anything from a private
  conversation.

## project-brief.md: always

```markdown
# <Project>
<What it is, for whom, and why, in two sentences.>

## Who it is for
## What it must do first
## Not in the first release
## How we will know it worked
## Dates, budget and people
## Riskiest assumption, and how we test it
```

## architecture.md: when architecture was covered

```markdown
# Architecture
<The shape in three sentences a non-developer can follow.>

## Parts
| Part | Does | Built with | Why this |
| --- | --- | --- | --- |

## How it fits together
<A mermaid diagram of parts, data stores and outside services.>

## Data and who can see it
## Languages, places and accessibility
## Expected load, and what breaks first
## Running it: hosting, release, backups, monitoring
## Expensive to change later
```

## decisions.md: always

One row per decision that would be expensive to change, newest first. Never
delete a row: when a decision changes, add the new one and mark the old one as
replaced.

```markdown
# Decisions
| Date | Decision | Why | Instead of | Status |
| --- | --- | --- | --- | --- |

## Open questions
| Question | Who can answer | Needed by | Until then we assume |
| --- | --- | --- | --- |
```

## development.md: when code will be written

How to build in this project: repositories, commands, review and release rules.
Use `cto-onboarding`, which knows its format. Agents load that file into every
coding task, so keep product and architecture text out of it and link to the
documents above.
