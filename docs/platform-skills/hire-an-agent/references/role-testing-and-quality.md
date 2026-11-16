# Testing and quality

## The job, usually

When a change is ready, check it against what was asked for, run or read the
tests, report with evidence, and file what is broken so the right person can
fix it. Before a release, work through what must not break.

## Read first, with the person's agreement

Ask what the team uses, then ask to look at it. A repository shows how testing
really works here better than a description does.

- The code host: the README and contributor notes, how tests are run, the
  build and release workflows, and recent releases.
- The board: its columns, how a ticket states what "done" means, and recent
  bug tickets.
- Any existing test plan or checklist in Documents.

`agent_design_discover` shows connected ticket sources such as GitHub, and
`ticket_search_remote` searches them live. Reading repository files needs an
app connector with those operations or a coding session on a paired computer.
Say which you have.

## Ask only if still open

- What counts as tested here: automated tests passing, a manual walk through
  the feature, or both.
- Which environments, browsers or devices matter.
- Whether the tester may move a ticket back, and who triages new bugs.
- Where test accounts and test data live.

## What combines well

- **Start**: a `ticket_changed` trigger on the column that means "ready for
  testing". For new issues arriving from a connected GitHub repository, the
  `board.issue_arrived` event starts triage instead.
- **Read**: the ticket as the brief; the repository and test results.
- **Act**: comment on and move tickets, which needs the board tools granted;
  run the test suite in a coding session on a paired computer, which needs
  that computer's owner to allow access; click through a web app in the cloud
  browser when that is granted.
- **Report**: a comment on the ticket with what was checked, what failed and
  how to reproduce it.
- **Remember**: the team's test checklist as a document in the agent's own
  Documents folder.

An agent that works a project's board lives in a channel of that project.

## Needs a person's yes

Declaring a release ready, anything on a live system and any change to the
code itself, unless the team has asked the tester to fix what it finds.

## By trade

- **Agencies** with several clients: the tester reaches each client's board
  only from that client's project channel. Decide whether one tester serves
  them all or each client has its own.
- **Product teams**: release cadence decides the start; ask when releases
  happen and what has gone wrong before.
