# Communication list scope

The Clients, public-comment and newsletter list contracts carry the person's
requested filters into the model's call. An explicit target is not optional
just because the schema also permits a broad read. The model judges what the
person requested; production code does not infer intent from words or phrases.

| Operation | Requested scope |
| --- | --- |
| `clients_list` | Use the supplied Clients channel ID unchanged as `endpointId`, the requested conversation `state`, and the requested maximum as `limit` (1–25). |
| `social_comments_list` | Use supplied `endpointId` and `postId` unchanged, include requested `since` and `unanswered`, and use the requested maximum as `limit` (1–50). |
| `newsletter_campaign_list` | Include the requested campaign `status`, including `status: "draft"` for drafts, and use the requested maximum as `limit` (1–100). |

A count never selects a channel, post or campaign state. Filters remain optional:
a request across accessible channels or all campaign states is valid within the
selected team. A social comment wake defaults to its own post when neither
`endpointId` nor `postId` is supplied. An explicit endpoint without a post lists
that endpoint across posts. `unanswered: false` includes answered comments.

A list-only request ends with the requested list. It does not authorize reading
individual conversations, campaign emails or newsletter recipients, sending a
reply or first text, handing over a conversation, hiding a comment, creating or
changing a campaign, or saving a template. A wider task may require those
operations under their existing authority and approval rules.

These instructions improve the model-facing contract; they do not grant access
or replace dispatch validation. The selected team and each channel's live
authority still bound every read. A wrong-team ID must be refused as an
unreachable ID, including when the person can manage that resource after
switching teams. Ordinary email still requires human Send, and no newsletter
tool sends a campaign.

The existing channel readers require `teamId` in their database predicates:
`listAgentClientChannels` and `agentHasClientChannel` in
`packages/team-admin/src/comms-channel-responder.ts`, and
`listSocialCommentChannels` and `hasSocialCommentReach` in
`packages/team-admin/src/comms-meta-comment-reach.ts`. The team limits every
manager, organisation administrator and wake arm. Worker callers supply the
canonical `resolveRunTeamId` result for catalogue admission, reads, approval
target lookup and the final social send recheck. A stale run cannot substitute
its agent's home team for the selected team. A valid unattended wake still
reaches its own endpoint inside that team.

Social fixtures expose the team created with their endpoint and carry it on
the agent, actor tenant/action and owning channel. A fixture without a selected
team is a denial case for both comment wakes and manager requests; reads,
replies and hides return no content and produce no provider or database effect.
The ordinary social tools and approval regressions use the same scoped fixture.

`packages/runtime/test/builtin-communication-scope.test.ts` checks the optional
filters, count bounds and complete catalogue projection. Dispatcher regressions
in `worker/test/db/tool-argument-scope.test.ts` exercise explicit filters,
legitimate broad reads, wrong-team IDs and unchanged communication records.
They include an organisation administrator who manages both teams' social
channels and a stale Clients context that selects the sibling team while
retaining the home team's agent. Deterministic fixtures prove those boundaries;
they do not prove that a provider model will retain every requested filter.
The reviewed reliability plan requires separate measured model acceptance.
