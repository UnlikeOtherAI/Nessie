# Placing an agent in a channel

Open **Details → Members** to see the people, agents and assistants in a
conversation. The channel's **Agents** shortcut uses the same agent list
and placement controls. Old `?section=agents` links open Members with agents first.

**Add to this channel** lists agents eligible for the room. The reader must
be allowed to manage agents. Exclude existing members, private agents,
the Personal Assistant and built-in agents restricted to direct messages.
Keep **Add my assistant** separate. Confirm a removal by name before sending it.

**Open activity** goes directly to the agent’s Activity tab. Documents in
Activity lists review conversations. Open the agent’s folder from Files to
read the documents themselves. Back from a review returns to its group.
On web, the selected row waits for the page and navigation to settle before
taking focus. Changing teams or signing out clears return selections.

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
403 responses. Members shows the corresponding localized next step after a failed request.
The shared section constrains its grid to the available width so placed agents,
removal controls and refusal messages remain reachable on phones.

## Mentions and consent

Human @mentions may address eligible shared agents that work in the selected
team: team agents and visible organization-level system-managed agents such as
Project Manager. Personal Assistant presence and external-MCP agents are not
generic binding candidates. A mention of an unbound eligible agent commits the
human message without dispatching or binding that agent; the message response
returns it as a pending invitation. The channel composer names the exact
destination and offers an explicit **Add to channel & reply** action. Only that
action calls the existing binding route and replays the original message to the
newly bound agent; dismissing the invitation leaves the agent unbound and does
not start a run.

The mention lookup retains the selected-team, organization, agent visibility,
active-row and shared-agent eligibility filters. A system-managed agent may
pass the team boundary because it is intentionally organization-level, but it
must still belong to the current organization and be visible to the sender.

## Verification

`test:agent-email-identity` on `@nessie/api` through Turbo covers canonical
placement and typed refusal responses, with `DATABASE_URL` exported for an
exclusive migrated database. The local headless
`@nessie/admin test:e2e:channel-agent-controls` journey covers authority states,
all three refusals and successful retry at desktop and phone widths.
Run `test:agent-mentions` through Turbo on `@nessie/api` and `@nessie/admin`
with an exclusive migrated `DATABASE_URL`. It covers structured global-agent
mention resolution and visibility/eligibility refusals against PostgreSQL,
invite replay, localized send and binding refusals, and the composer action.
The local headless `@nessie/admin test:e2e:agent-mentions` journey also covers
the invitation confirmation, explicit destination, preserved draft on a typed
refusal, the no-bind-before-consent boundary, binding refusal copy, and the
non-admin next step at desktop and phone widths.
