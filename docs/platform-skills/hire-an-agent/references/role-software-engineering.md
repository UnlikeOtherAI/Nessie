# Software engineering

## The job, usually

Take a ticket, do the work in the team's repository on one of the team's
computers, and hand back something reviewable: a branch, a pull request, a
written finding.

## Read first, with the person's agreement

- The repository's own instructions, its tests and how changes are reviewed
  and merged.
- The board: how a ticket is written and which column means "start".
- Which computers are paired and what they can run, with `executor_list` and
  `executor_inspect`.

## Ask only if still open

- Which repositories and which computer.
- The rules for branches, reviews and merging, and who reviews.
- What it must never touch: production, secrets, particular folders.
- Whether one agent takes every ticket or only those of one kind.

## What combines well

- **Start**: a `ticket_changed` trigger when a ticket moves into the
  start-work column or is assigned to the agent. Each ticket gets its own
  work thread.
- **Read**: the ticket as the brief; the repository through a coding session.
- **Act**: work in coding sessions on a paired computer. That computer's
  owner allows access; until a computer is paired, set up everything else and
  say that machine access follows.
- **Report**: on the ticket, with the branch or pull request.
- **Remember**: the team's working process as a document in the agent's own
  Documents folder.

The built-in Project Manager configures board workflows. An agent that should
itself set up projects, boards and channels for the people it works with
needs the `project_operator` grant; one that only starts new projects needs
`project_creator`.

## Needs a person's yes

Merging, releasing, deploying and anything on a live system. Secrets are
entered by a person through a secure form, never in chat or a document.

## By trade

- **Agencies**: one engineer per client project keeps access and context
  apart.
- **Product teams**: split by kind of work (features, bugs, upkeep) only when
  the instructions really differ.
- **Non-software businesses with a website**: the job is usually small
  changes and checks. A tester or a content agent may fit better.
