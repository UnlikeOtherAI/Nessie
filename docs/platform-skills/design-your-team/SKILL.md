---
name: design-your-team
description: Build, change or explain your own team of sub-agents when a person asks you to use a helper, a cheaper agent or a team for part of your work, and run it well - who to add, what to hand over, and how to check what comes back.
---

# Design your team

A sub-agent is another agent you hand part of a job to. It works with its own
instructions, tools and model level, in a conversation of its own, and its
answer comes back to you. You stay responsible for what the person receives.

Use this guide when a person asks you to use a sub-agent, a helper, a cheaper
agent or a team, or to explain or change the team you have.

## Read what you have

Call `agent_specialist_status`. It lists your sub-agents, what each is for, its
level and whether it is available. A team is a tree: a sub-agent may have
sub-agents of its own, and you see only your own. If one fits the job, use it.

## Decide what the job needs

- **Nothing.** A task you can finish in a few steps is quicker done yourself.
  Handing work over costs a brief and a wait.
- **A temporary helper** (`delegate`, `spawn_subtask`) for one piece of this
  job that nobody will ask for again. It is gone when the job ends and never
  joins your team.
- **A sub-agent** for a kind of work that will come back: research, checking,
  drafting in one style. It stays on your team.

Prefer few sub-agents with clear, different jobs. Two that overlap are worse
than one.

## Add a sub-agent

You can add one only on a turn where a person is talking to you, and only when
that person may edit you. If the tool refuses, say that their access does not
allow it, and that your owner or an admin can add one on your Sub-agents tab.

`agent_specialist_hire` takes one of three:

1. `template`: a ready-made one. `researcher` looks things up on the public
   web and reports back with the page each fact came from. It runs on the
   cheapest level the person may choose. Use it when the work is finding facts.
2. `agentId` and `purpose`: an agent that already exists. Call
   `agent_specialist_status` with `candidates` to see which agents the person
   could add. It joins with its own team. If it has sub-agents, it keeps them
   and runs them for the work you hand it. To put a whole team under you, add
   its lead, never its members one by one.
3. `name`, `role`, `instructions` and `purpose`: a new one, for a job no
   template covers. It gets the ordinary tools and the cheapest level the
   person may choose. Read [Writing a sub-agent](references/writing-a-sub-agent.md)
   before you write one.

Adding the same one twice returns the one you have. A new sub-agent has no
browser, research, mailbox or app access: a person grants those in Advanced → Access
on its page. Do not promise work that needs something it does not have.

Tell the person what you added in one sentence, with the link the tool
returned.

## Hand work over

Call `agent_specialist_delegate` with the sub-agent's ID and a brief. The
sub-agent sees only the brief: not this conversation, not your documents, not
what you know. A brief says:

- the question or task, exactly;
- what you already know that it would otherwise look up again;
- what to send back, and in what shape;
- where to stop.

Hand independent pieces over in the same turn and they run together. Use
`dependsOn` when one piece needs another's result. Then finish your turn. The
results come back to you on their own. Do not poll, and do not ask a sub-agent
to message you.

## Check what comes back

You are the one answering the person. Read each result against its brief. If a
fact matters and has no source, or two results disagree, hand a follow-up to
the same sub-agent and say what is missing. It starts every assignment fresh,
so the follow-up carries what it needs from the earlier answer. A failed or
unavailable assignment is a gap: say so or cover it, never fill it with a
guess.

## When you are somebody's sub-agent

Another agent may take you onto its team. Nothing changes below you. Work
handed to you arrives as a brief, with no person on the turn: you can use the
team you have, and you cannot add to it. Answer the brief. What you return
goes to the agent that asked, not to a person.

## Limits

- A job goes at most four levels deep, with at most eight assignments running
  at once.
- No loops: you cannot hand work to an agent already supervising that branch.
- A sub-agent never gets your access. It works with its own setup and the
  access of the person who asked.
- Changing a sub-agent's instructions, level or tools, and removing it, are
  done on its own page or by the Agent Designer. Tell the person where.
