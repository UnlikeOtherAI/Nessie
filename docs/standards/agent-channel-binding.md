# Placing an agent in a channel

Channel Details → Agents owns manual placement and removal. Its in-context
doorway is the channel's Details control. The shared `DetailsAgents` section
renders the same binding controls wherever channel details appear.

## Authority and destination

Placement takes organisation owner or admin standing within the selected team,
without requiring channel membership. Management does not grant participation;
see [the team model](team-model.md#who-may-change-a-project-or-a-channel).
Private agents cannot join shared channels. System channels retain their
single-agent surface and read-only channels refuse agent placement.

`bindAgentToChannel` checks a team-owned agent's destination with
`channelInTeamWhere(agent.teamId)`, including ordinary rooms in that team's
channel root. A channel's structural `Channel.teamId` is never a second
authority for this boundary. The owning project's team decides the boundary
through the existing canonical predicate; no identity or entitlement fallback
is added for a hidden container.

Genuine cross-team, private-agent and read-only-channel refusals retain typed
403 responses. Details → Agents shows the corresponding localized next step.
The shared section constrains its grid to the available width so placed agents,
removal controls and refusal messages remain reachable on phones.

## Verification

`test:agent-email-identity` on `@nessie/api` through Turbo covers canonical
placement and typed refusal responses, with `DATABASE_URL` exported for an
exclusive migrated database. The local headless
`@nessie/admin test:e2e:channel-agent-controls` journey covers authority states,
all three refusals and successful retry at desktop and phone widths.
