# One-to-one chats with a team's agent

Who may start a chat that holds one of the team's shared agents, and the
switch that opens an agent to the team's people.

## The rule

`POST /api/v1/messaging/channels/conversations` starts a chat with the people
and agents it names. A chat that holds an agent is started by:

| Who | What they may start |
| --- | --- |
| An organisation owner or admin | Any chat with any agent of the team |
| The agent's owner | Their own one-to-one chat with it |
| Any member, for an agent **opened to the team's people** | Their own one-to-one chat with it |
| Anybody, for an agent that has a home with each person (the Personal Assistant, a global agent, a person's own private agent) | That home |

One person and one agent is the whole of what the switch opens. Placing an
agent among several people stays an admin's decision
([agent channel binding](agent-channel-binding.md)).

## The switch

`Agent.memberConversations`, off for every agent unless an admin turns it on.

- **Who changes it.** An organisation owner or admin, through
  `PUT /api/v1/agents/:agentId/member-conversations` (`{ allowed }`). Anyone
  else is `403 AGENT_MEMBER_CONVERSATIONS_REFUSED`. Opening the team's agent
  to everybody spends the team's allowance, which is why an owner who is not
  an admin cannot do it.
- **Which agents.** A shared, team-visible agent that is not built in and is
  nobody's sub-agent. Any other kind already has a home, or has one person, so
  the route answers `409 AGENT_MEMBER_CONVERSATIONS_UNSUPPORTED`.
- **The switch is the doorway.** A member otherwise reaches a shared agent
  through a room they can see it working in. An opened agent needs no room:
  every member of its team sees it in their lists and reads it like an agent
  in a public room (`memberConversationAgentWhere`, one arm of the single
  audience rule `buildVisibleAgentWhere`). A project guest still reaches only
  the agents in their projects' rooms. What a run may tell the whole team
  (`buildTeamReadableAgentWhere`) is unchanged.
- **The team is the boundary.** An agent of another team is `404`, and the
  switch opens nothing from another team. So is an agent the caller cannot
  see: a member asking about a closed agent in no room of theirs gets `404`,
  not a refusal that tells them it exists.
- **Audited** as `agent.member_conversations.updated`.

## What it does not change

- **The agent runs with the asker's access.** A member's chat with it shows
  the agent nothing that member cannot see.
- **A supervised member** is still refused an agent outside the ones an admin
  allowed them, and outside their hours
  ([member agent rules](member-agent-rules.md)). The switch opens the door;
  the member's rules still decide who walks through it.
- **Each person has their own chat.** Two people who open the same agent get
  two chats, and neither sees the other's.

## Told to every list

`AgentRecord.memberConversations` is present, and true, only while the switch
is on and the agent is still the kind it is for
(`opensMemberConversations`). The route asks the same question of the row
(`isMemberSharedAgentSingleDm`), so a list never offers a chat the route
refuses. It is read by:

- the work app's New message recipients (`selectAddressableAgents`), on the
  web and in the native apps,
- a family's New chat and a child's helpers on Home.

It is separate from `dmAddressable`, which says an agent has a home of its
own and never joins a group. An agent opened to the team's people can still
be placed in a group by an admin.

## Where a person meets it

- **Work:** the agent's Access tab, under "Who may use it": "People in the
  team can chat with it one to one". An owner or admin switches it; everyone
  else reads how it stands.
- **Family:** helpers are opened when they are added. A recruit's definition
  says so (`NessieRecruit.memberConversations`), the hire applies it, and the
  migration that added the column opened the helpers families already had. A
  parent can close one on the same switch in the work app.

## Checks

With `DATABASE_URL` exported for a migrated local database:

```sh
pnpm exec turbo run test:agent-member-conversations --filter=@nessie/api --concurrency=1
```

The same run reads a member's own hours and the session's age band.

- `api/test/agent-member-conversations.test.ts` (Postgres): only an admin
  changes it, only for the kind it is for, only in the team.
- `packages/db/test/agent-visibility.test.ts`: the opened arm is in a person's
  audience and not in the whole team's.
- `api/test/member-own-shared-agent-conversation.test.ts`: a member starts
  their own chat with an opened agent, each person gets their own, and a group
  with it is still refused.
