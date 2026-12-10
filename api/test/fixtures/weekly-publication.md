# Weekly publication fixture

Run the product candidate and fixture in the same checkout. The focused check uses Node, pnpm and Docker with the pgvector PostgreSQL 16 image. From the repository root run:

```sh
node api/test/fixtures/run-weekly-publication.mjs
```

The runner starts an empty loopback database, applies the product migrations, then copies the empty database once per scenario. Each real scheduler sees only its own due trigger. The runner builds API dependencies and runs the three scenarios. It stops its container at exit.

To retain the seed for manual inspection on Mac, use a migrated loopback database named `weekly_projection_test` and export its connection string as `DATABASE_URL`. Run `pnpm --filter @nessie/api exec tsx test/fixtures/seed-weekly-publication.ts`. The command prints fixture IDs. Each invocation creates its own organisation. For the organisation-owner control, use Rae (`siblingOwner`) in the Workshop team (`sibling.teamId` and `sibling.projectId`). Rae can read the post `twinMessageId` in `twin.threadId`. The Studio thread `destination.threadId` and weekly permission for `triggerId` belong to the other team.

Ada's local account owns the selected team's personal calendar. The ordinary consent route creates a grant. The test supplies a fixture clock at grant creation, set to October 13 to replay October 21 and 28, 2026. Query observation counts event reads and message inserts. In the original scenario, a child process exits after the second delivery commits and before the scheduler releases its claim. After withdrawal, a recovery sweep reclaims the occurrence before either recipient reads it.

The HTTP fixture supplies synthetic local session identities to the real local authority checks. Autonomous Fern reads through the worker tools as the bound agent and quotes through the worker reply writer. The paired program verifies its sponsor's credential on each MCP call. This shared-agent run has no live requester to delegate private ticket tools. The tests use direct tool dispatch and Fastify injection. Hosted UOA sign-in, provider chat and websocket delivery require separate evidence.
