# Public research tools backed by Treg

## Search and load

Enable **Public research tools** under **Web** in the agent’s access settings. The single built-in `web_research_search` accepts a general task description and an optional result offset. Search is free. It never sends the original conversation or account credentials to the provider. A search for a weather forecast loads different functions from a search for backlink reports.

Ledger looks up the current public catalogue and returns up to five matches at a time from the first 100 results. Use `nextOffset` to see more, or narrow the query. Eligible tools have an explicit platform route, public scope, a known price and a GET or JSON POST request. Private connections, unpriced operations, writes and unrepresentable schemas stay out of the results.

Each match becomes a named Web operation in that run’s catalogue, with its own argument schema. The normal schema budget can unload a match. Load it again by name or search again in a new run. The agent and its inline workers authorize each loaded call against the same research grant. Revoking the grant also blocks prepared calls. The exact endpoint, schema and cost limit come from the match. The model supplies only the reason and parameters. Ledger checks the endpoint and its schema again before reserving funds.

Chat on web, iOS and Android uses the same [agent card](agent-cards.md) and prepared call. Automations and workflows cannot authorize this spend.

For private accounts use the provider’s existing OAuth authorization, for example Google Analytics. The public tools have no sign-in or account selector. They cannot use a person’s connection or switch to a personal account after a payment refusal. Treg is a server-side provider, with no Apps entry or MCP connection.

## First use

The agent selects a loaded tool and supplies its public parameters and a short reason in the person's language. The worker supplies the price and buttons. Only the named requester can answer within 15 minutes.

- **Yes, in this session** authorizes the service for the login that pressed the button. Without a session identifier, only the answer's own request can run.
- **No** closes the question without a prepared call or a grant.
- **Yes, for my account** covers the person's later requests for that service across agents in the selected team.

The durable grant is a resolved, server-bound card. It is scoped to the organisation, team, user, exact endpoint, schema revision and commercial terms. A text answer, a model-authored card, an unanswered card or a different user cannot grant access. The prepared call runs through the normal tool policy. Removing the agent's grant disables further use by that agent. A change in the maximum or markup must change the scope.

## Enable funded calls

1. Deploy the additive card migration and matching Ledger provider. Configure a dedicated Treg team in Ledger without any connected personal accounts. Verify pricing and enable only the `treg/lookup` model and endpoint on the Nessie product grant.
2. Confirm UOA prepaid billing for Nessie with a 3,000 basis point markup. Configure Ledger's existing signed Nessie context and UOA delegation. Keep the Treg key in Ledger.
3. Grant Public research tools to the intended agent. No Apps sync is needed. Use a test team to check a refusal, both approvals, a second user and a new login.

For paid calls, the default raw ceiling is USD 0.05. Higher catalogue estimates raise the ceiling to the next whole cent. At 1,000 credits per USD and a 30% markup, USD 0.05 allows up to 65 prepaid credits. A free listing has a zero ceiling. A route whose reservation would exceed the approved ceiling stops without automatically trying a more expensive tool. Ledger checks the reservation before dispatch and settles raw provider cost once through UOA. For a receipt of 179 micro-USD the customer pays 0.2327 credits. Unused funds are released. A provider may charge for an empty result. For supported background jobs the initial hold is never treated as the final charge. Ledger waits for settlement and reads the stored result or result link. Investigate pending jobs and ambiguous receipts in Ledger before retrying.
