# Public research tools backed by Treg

## Grant access to one tool

Each of the 49 public lookups has an independent built-in tool ID, schema and grant under Web in the agent’s access settings. For example, granting `web_google_keywords_ideas` grants neither `web_google_keywords_volume` nor `web_youtube_video_comments`. Only the runtime maps those IDs to provider operations. The agent cannot supply a different operation. Chat on web, iOS and Android uses the same [agent card](agent-cards.md) and prepared call. Automations and workflows cannot authorize this spend.

For private accounts use the provider’s existing OAuth authorization, for example Google Analytics. The public tools have no sign-in or account selector. They cannot use a person’s connection or switch to a personal account after a payment refusal. Treg is a server-side provider, with no Apps entry or MCP connection.

## First use

The agent selects a tool and supplies a public subject and a short reason in the person's language. The worker supplies the price and buttons. Only the named requester can answer within 15 minutes.

- **Yes, in this session** authorizes the service for the login that pressed the button. Without a session identifier, only the answer's own request can run.
- **No** closes the question without a prepared call or a grant.
- **Yes, for my account** covers the person's later requests for that service across agents in the selected team.

The durable grant is a resolved, server-bound card. It is scoped to the organisation, team, user, exact routed operation and commercial terms. A text answer, a model-authored card, an unanswered card or a different user cannot grant access. The prepared call runs through the normal tool policy. Removing the agent's grant disables further use by that agent. A change in the maximum or markup must change the scope.

## Enable funded calls

1. Deploy the additive card migration and matching Ledger provider. Configure a dedicated Treg team in Ledger without any connected personal accounts. Verify pricing and enable only the `treg/lookup` model and endpoint on the Nessie product grant.
2. Confirm UOA prepaid billing for Nessie with a 3,000 basis point markup. Configure Ledger's existing signed Nessie context and UOA delegation. Keep the Treg key in Ledger.
3. Enable the individual public tools on the intended agent. No Treg catalogue sync is needed. Use a test team to check a refusal, both approvals, a second user and a new login.

A lookup reserves at most USD 0.05 in raw cost. At 1,000 credits per USD and a 30% markup this is 65 prepaid credits. Ledger checks the reservation before dispatch and settles raw provider cost once through UOA. For a receipt of 179 micro-USD the customer pays 0.2327 credits. Unused funds are released. A provider may charge for an empty result. Investigate ambiguous receipts in Ledger before retrying.
