# The CTO agent

A person should be able to open **Admin → Agent Store**, hire the official CTO into their selected team, and give it a project goal, assign the first piece of work and come back to an outcome they can test or approve. The CTO owns the engineering decisions and follows the ticket through delivery. The project holds the brief and decisions. The board shows what can start and who needs to act. The ticket carries the coding session, pull request, acceptance evidence and handoff.

This is an engineering plan. For current product behavior, use [Ticket workflows](../standards/ticket-work.md) and [Computers for ticket work](../standards/ticket-work-machine-access.md).

## Software factory pilot

Start with the [CTO conversation and pilot](software-factory.md). It narrows the first release to one authorized ticket and a working preview. The [implementation contract](factory-contract.md) updates the December 2 baseline with current GitHub delivery, ticket Evals, Dev and Builderella. The [research notes](factory-research.md) link the four talks and supporting studies. Where the earlier sequence differs, follow the pilot for the first release.

## Hire the CTO

Offer a first-party recruit through the existing Nessie shelf. Each hire becomes an ordinary shared, team-owned agent. Include portable instructions, the engineering method, a feature-map example, and first-conversation setup for project, board, repository, computer and delivery target. Each team supplies its own grants and credentials. Include the capability in the catalogue by default for eligible hirers. Provisioning, board writes and merges still require the appropriate permissions. See [Nessie recruits](../standards/nessie-recruits.md) and [agent templates](../standards/agent-templates.md).

## Decisions

- Include review, repair, approvals and PR watching as standard Nessie capabilities. A project chooses which actions to authorize. Inference, storage and hosting still consume resources.
- Keep work ownership, durable progress and policy evaluation in Nessie. Give the CTO the judgment calls. Use ordinary code for admission, revocation, revision matching, approval and completion.
- Run implementation, builds and verification through an authorized Nessie Computer. A project can use its existing repository CI. Both return evidence for the revision they exercised.
- A standalone full-MCP service at appbuildbox.com was considered. It would have to own repository credentials, durable PR watches, configuration, availability, recovery and merge-policy enforcement even with every client disconnected. Keep those responsibilities with the system that already owns the ticket. AppBuildBox may later provide revision-bound test environments, previews and artifacts through MCP. A downloadable build or the project's own staging environment must also work.
- Project Manager configures board automation. Computers manages machine access. The CTO uses these grants as the agent. People can reach the work from project chat, the board, ticket activity or the existing started-work message.
- The project sets a default delivery target. A person can override it for one ticket. A Testing or Final Approval handoff is a successful outcome in its own right. The team defines whether Done requires merge or verified deployment.

## Read by task

| Question | Document |
| --- | --- |
| What should happen from a project goal through handoff? | [Operating workflow](workflow.md) |
| What landed in the parallel ticket trial and where is the code? | [Implementation baseline](baseline.md) |
| How do review, repair, approval and recovery fit together? | [Review and delivery](review-and-delivery.md) |
| What should we implement first and how will we know it works? | [Sequenced implementation and acceptance plan](implementation.md) |
| What exactly was in the supplied Claude Ship research? | [Access and commands, sections 1–4](research-access-and-commands.md), [review, stewardship and approvals, sections 5–7](research-review-steward-approvals.md), [costs, hosting and evidence, sections 8–13](research-cost-hosting-and-evidence.md) |

The three research chapters preserve the supplied December 2026 report, including its disagreements, figures, provider-specific rules and evidence limits. They are background for the design. Anthropic documents the division between findings, repairs and approval policy, with GitHub enforcing repository branch rules. [Claude Ship](https://code.claude.com/docs/en/claude-ship) · [Code Review](https://code.claude.com/docs/en/code-review) · [PR Steward](https://code.claude.com/docs/en/pr-steward)
