# Weekly publication fixture

Run the product candidate and fixture in the same checkout. The focused check uses Node, pnpm and Docker with the pgvector PostgreSQL 16 image. From the repository root run:

```sh
node api/test/fixtures/run-weekly-publication.mjs
```

The destination and both control channels are protected standard channels. Each control thread contains a matching `29` post. Ben can open the Studio control (`sameTeamTwin.threadId`, `sameTeamTwinMessageId`). Dev and Rae can open the Workshop control (`twin.threadId`, `twinMessageId`). Cy and the bound Fern agent can open the destination. The consent and delivery checks use `personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1`. Each private delivery receipt links the published message to the grant. Recipients see only the count.

The runner starts an empty loopback database, applies the product migrations, then copies the empty database once per scenario. Each real scheduler sees only its own due trigger. The runner builds API dependencies and runs the three scenarios. It stops its container at exit.

To retain the seed for manual inspection on Mac, use a migrated loopback database named `weekly_projection_test` and export its connection string as `DATABASE_URL`. Run `pnpm --filter @nessie/api exec tsx test/fixtures/seed-weekly-publication.ts`. The command prints fixture IDs. Each invocation creates its own organisation. For the organisation-owner control, use Rae (`siblingOwner`) in the Workshop team (`sibling.teamId` and `sibling.projectId`). Rae can read the post `twinMessageId` in `twin.threadId`. The Studio thread `destination.threadId` and weekly permission for `triggerId` belong to the other team.

Ada's local account owns the selected team's personal calendar. The ordinary consent route creates the grant with the product's unmodified timestamps. The test reads PostgreSQL's commit timestamp from the saved grant's transaction and checks that both creation and commit precede the first scheduled occurrence.

The seed prints `firstWednesday`, `secondWednesday` and `additionalStart` along with the IDs. Its schedule is `0 9 * * 3` in `Europe/London`. It uses the next autumn change with at least one day to obtain consent, starting with 2026. For a December 2026 setup, the two Wednesdays are October 27, 2027 at 08:00 UTC and November 3, 2027 at 09:00 UTC. The cron library resolves both to 09:00 in London and reports offsets of +60 and 0 minutes. The two fires are 169 elapsed hours apart. The expected values are 17 and 29, or 17 and 30 after the extra start. An environment with database, native Prisma and application clocks before the 2026 cutoff uses October 21 and 28, 2026 with the same values.

The worker sweeps at the printed occurrence times. Query observation counts event reads and message inserts. In the original scenario, a child process exits after the second delivery commits and before the scheduler releases its claim. After withdrawal, a recovery sweep reclaims the occurrence before either recipient reads it.

Cy can find the exact count in full-text search across the team and inside the protected channel. After Cy leaves, both searches return no hits, the thread returns 404 and Cy's existing paired credential loses the same read. Fern stays bound to the channel.

The HTTP fixture supplies synthetic local session identities to the real local authority checks. Autonomous Fern reads through the worker tools as the bound agent and quotes through the worker reply writer. The paired program verifies its sponsor's credential on each MCP call. This shared-agent run has no live requester to delegate private ticket tools. The tests use direct tool dispatch and Fastify injection. Hosted UOA sign-in, provider chat and websocket delivery require separate evidence.
