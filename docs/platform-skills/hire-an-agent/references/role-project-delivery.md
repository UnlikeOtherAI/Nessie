# Project delivery

## Check the built-in colleagues first

Two built-in agents already do parts of this job:

- **Project Manager** organises project boards and configures which agents
  work tickets and how their workflow runs.
- **Delivery Manager** leads one requested outcome through planning,
  specialist work, checking and delivery.

Introduce the right one when the request is "set up our board" or "get this
piece of work delivered". Hire a separate agent for a standing routine on a
project: a morning summary, chasing tickets nobody has touched, a weekly
status note for a client.

## Read first, with the person's agreement

- The project's boards, columns and channels with `project_structure_read`.
- Connected ticket sources and their state with `agent_design_discover`.
- A recent status update the person wrote, for the format.

## Ask only if still open

- Which board, and what "stuck" means on it.
- Whom the agent may chase, and where: on the ticket, in the channel, or in a
  direct message.
- Whether it may move or reassign tickets, or only comment.
- Who reads the status note and when.

## What combines well

- **Start**: a schedule for summaries and chasing; a `ticket_changed` trigger
  when a move into a column should start work.
- **Read**: the board and its tickets, including tickets mirrored from a
  connected source.
- **Act**: comment, label and move tickets. Board tools are off until
  granted, so grant each one the routine needs.
- **Report**: in the project's channel.

The agent reaches a project's board only from a channel of that project, so it
is a team agent bound to one of those channels.

## Needs a person's yes

Changing priorities or deadlines, reassigning people's work and anything sent
to a client.

## By trade

- **Agencies**: one status note per client, in the client's own terms.
- **Construction and trades**: the job diary is the board; weather and
  deliveries move dates.
- **Events**: a fixed date makes the countdown the report.
