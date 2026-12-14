# S1 — T3 Code environments and ticket threads

Apps connects a personal T3 Code account at its public HTTPS host. Dev registers that instance for one selected team. The owner can associate a computer they manage, change the association or remove the registration. Accounts grants an agent access to the environment. Dev Work lists the ticket and opens its linked sessions.

## Authority and storage

- The manifest's stable catalogue ID identifies T3 Code. The ordinary customer-host OAuth flow admits the host, discovers the issuer, registers a public client and binds the credential to the address. The common MCP transport enforces egress. T3 Code runs separately.
- A registration points to one personal instance. Its owner is the instance's installer and scope subject. The environment settings show T3 projects to the owner. A live run with the thread-start builtin and the environment grant can also read the project IDs and titles through `dev_machines`. Other team members can see registration health and the names of grantees they may see.
- A successful app probe projects one local explicit-grant descriptor, `nessie_ticket_thread_access`. Accounts uses its existing registry-policy writer and descriptor fingerprint. The worker checks the same effective policy and direct grant. Neither the cached discovery result nor the runtime tool projection offers T3's raw operations.
- Every worker call checks the registration, selected team, agent, current run, active ticket work and project. A private agent also needs its original live private-ticket authority. The alternative is the granted Personal Assistant on the environment owner's interactive turn, with the original requester and current ticket read access. Each successful authorization adds the ticket project and account owner to the run's consumed-source sink.
- `dev_thread_start` takes the ticket, registration and T3 project IDs, role, title, first message, request UUID and an optional parent link. A parent must already identify a launched thread on this ticket and registration. Parent and role are Nessie ticket relationships. T3 chooses its normal workspace and provider.
- Nessie commits the launch reservation **before** dispatch. The tuple of registration, ticket and request UUID selects the same receipt on a later live run, including on a different worker. The original agent/run and digest of the launch arguments remain on the receipt. Nessie uses the receipt UUID as T3's `clientRequestId`. T3 derives its launch command and thread identity from that key and its authenticated request namespace. Identical concurrent replies fill the receipt once. Changed arguments are refused. A lost reply leaves a visible starting session. Automatic replay requires the same credential digest because a fresh OAuth sign-in gets a new T3 request namespace.
- The other four tools accept a Nessie link UUID. Send and interrupt derive their request IDs from the link and the caller's operation UUID. Reads and waits are bounded. Removing a registration clears its instance and machine, revokes its grants and preserves the ticket history. Deleting the app also detaches the registration. A fresh registration cannot reopen the old links.

## Wire contract

The reference checkout on Minis was `pingdotgg/t3code@7ddc81d639aa75ca6e0cbffb0f394ea3f0d83308`. The published 0.1.12 tag resolves to `ca81b7b97a1c4b91e5ac25768d0f6629f37732fd`. Its thread read, send, wait and interrupt declarations match the inspected checkout. The release also retains the 30-day session, authorization-code-only grant and request-key launch identity. [T3 0.1.12 source](https://github.com/pingdotgg/t3code/tree/ca81b7b97a1c4b91e5ac25768d0f6629f37732fd)

Upstream's `apps/server/src/mcp/toolkits/project/handlers.ts` supplies the project and launch operations. The environment and thread toolkits, `apps/server/src/mcp/OrchestratorMcpService.ts` and `packages/contracts/src/orchestratorMcp.ts` supply the read and control contracts. The adapter reads MCP `structuredContent` and validates the fields below with Zod. Source and response bodies stay outside the Nessie catalogue.

| T3 operation | Inputs Nessie sends | Result Nessie consumes |
| --- | --- | --- |
| `t3_environment_read` | Empty object | `environmentId`, `label`, `serverVersion` |
| `t3_project_list` | Numeric `cursor` and `limit` | `projects[].{id,title}`, nullable numeric `nextCursor`. Up to 200 projects per environment. |
| `t3_thread_launch` | `projectId`, `clientRequestId`, `title`, `message` | `threadId`, matching `projectId`, nullable `runId` and `status`, `modelSelection.{instanceId,model}` and optional `link` |
| `t3_thread_send` | Linked `threadId`, `message`, `clientRequestId` | Matching thread, run and message IDs, run status and delivery disposition |
| `t3_thread_read` | Linked `threadId`, `view=activity`, one exclusive position, `limit` up to 100, `maxCharsPerItem=20000`, `runLimit=1` | Thread identity, project, title, state, archive/settlement flags, model, change time, pending count and optional link. Items include source thread, visibility, ID, position, type, status, time, text and truncation. `nextPosition` and `earlierPosition` drive paging. |
| `t3_thread_wait` | Linked `threadId`, `timeoutMs` up to 30000 | Matching thread, nullable run ID, status and `timedOut` |
| `t3_thread_interrupt` | Linked `threadId`, `clientRequestId` | Matching thread, nullable run ID and interrupt disposition |

The activity view contains messages and tool activity together. Only local items whose source is the linked thread enter the log. The adapter discards inherited fork history. Dev never calls `t3_thread_list`. A hosted HTTPS link or the versioned T3 application link can open the thread. T3's Markdown links are decoded as data.

In `apps/server/src/auth/McpOAuth.ts`, a PKCE authorization code lasts **60 seconds**. The issued outside-agent session lasts **30 days**, from `MCP_CLIENT_SESSION_TTL` in `apps/server/src/auth/EnvironmentAuth.ts`. T3 computes `expires_in` from that session's expiration and accepts only the authorization-code grant. The owner signs in again after expiry or revocation. A 401 records the existing credential-scoped health failure and stops dependent active triggers through their established alert path. A 403 can be a read-only approval denying one operation.

## Work list, stages and paging

The work list includes project tickets with an `AgentTicketWork` record, a T3 link or a refused start. A reader can open any ticket they may read in the selected team to choose its platform or pin a computer before work starts. The detail shows the ticket and its visible assigned agent. Until the first development activity its stage is `waiting` with no reason and its Dev timeline is empty.

A project ticket opens on its board. For a projectless task, the detail returns null for `project`, `board` and `column`. Its `ticketPath` is `/dev/work/:taskId?ticket=open`. Clients must accept a null project and open the shared ticket dialog at that address. The task's explicitly recorded team takes precedence. An older task without a recorded team belongs to the team of its creating run. Reading it also requires access to that run's sources. A person who can change the projectless task's priority can also save its placement.

Task visibility and run-derived disclosure apply before any remote thread is read. Native watches use the session's recorded computer. Only the reader's unassigned, unshared native sessions go in `other`. Dev reuses the native session access query, which excludes original T3 mappings. Detail links to the work conversation only when its own read gate allows it.

Once the ticket has development activity, stage precedence is highest first:

1. A done ticket or done work is `done`. A cancelled ticket is `done/cancelled`.
2. A delivery hold is `blocked/hold`.
3. A native request the reader can answer, a pending T3 request for its owner, or a ticket question for its human assignee is `needs_you/pending_request`. Other outstanding requests are `waiting/pending_request`.
4. Failed work is `blocked/work_failed`. Failing PR checks are `blocked/checks_failed`.
5. A live reviewer session or a ticket in review is `review`. An open PR is `merge_checks`. A merged PR awaiting delivery is `merge_checks/awaiting_delivery`.
6. A latest failed session with no active session is `blocked/session_failed`. When every live session belongs to a computer under Dev pause, the ticket is `paused/work_paused`. With no live session, the latest refused start gives `waiting` and its admission reason. A subsequent admission clears the refusal. A starting or working session is `working`. A session waiting on background work is `waiting` with no human-request reason. Active work with no such session is `working`.
7. Waiting for a computer is `waiting/waiting_machine`. Queued work is `waiting/queued`. The remaining cases are `waiting`.

The cursor orders `needs_you` first, then latest change descending, then ticket UUID ascending. List and detail reads can refresh four of the least recently checked accessible links. A database claim permits one sample per link per 30 seconds across API replicas. Opening a log always reads T3. Failed samples preserve the last known session and ticket. The environment shows `signed_out` or `unreachable`. A log has an explicit error response on failure.

## Contract limits and integration decisions

- A project is mandatory in the work list and optional in the detail. Native work has a project and the worker admits only project tickets. Historic native sessions with ambiguous or missing computer provenance can have a null watch path.
- `DevEnvironment.id` is the registration ID. The registered response omits the app instance ID used by Accounts. The UI can use the existing Accounts surface for grants. The agent obtains the registration ID and T3 project ID from `dev_machines`.
- `DevSessionLog` has only a success shape. The route uses the standard API error envelope for unsigned credentials (502, `signed_out`), unreachable or unrecognized responses (502), an unresolved launch (409), and a disconnected historical environment (410). The contract permits a 200-entry page, while T3's maximum is 100. Use the returned positions for the next page.
- A pending count can be authoritative even when the requested page lacks the matching request item. The session can be waiting with a null `waiting` object. A typed T3 request has `answerableHere=false` because the owner answers it in T3.
- The ticket exposes one PR. Its state and checks come from the ticket work's observed delivery PR. A T3 thread can mention or watch multiple PRs. A thread's watch list alone does not identify which PR delivers the ticket.
- Paging sorts eligible tickets for the selected team in memory to account for reader-specific pending requests. Large-team performance has not been measured. The remote refresh budget is independent of team size.
- The durable receipt reserves one slot before dispatch under the native executor lock. Recovery of the same request may arrive from a later run. When the OAuth credential has changed, the unresolved receipt needs owner reconciliation.

## Verification on Minis

Run the following in this worktree with a disposable PostgreSQL database on the C: drive. The example URL was the temporary database for this tranche.

```powershell
$env:DATABASE_URL = 'postgresql://postgres@127.0.0.1:29437/dev_t3_s1'
$env:TURBO_CONCURRENCY = '2'
git submodule update --init --recursive
pnpm install --frozen-lockfile
pnpm --filter @nessie/api exec prisma migrate deploy
pnpm prisma:generate
pnpm --filter @nessie/api exec prisma validate
pnpm --filter @nessie/api exec tsx src/db/sync-apps-cli.ts
pnpm exec turbo run build --filter=@nessie/worker --concurrency=2 --no-daemon
pnpm exec turbo run test:dev-t3 --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/mcp-manage --concurrency=2 --no-daemon
pnpm exec turbo run test --only --filter=@nessie/nessie-apps --concurrency=2 --no-daemon
pnpm exec turbo run lint typecheck --only --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/mcp-manage --filter=@nessie/nessie-apps --concurrency=2 --no-daemon
```

The database tests exercise the Accounts writer, concurrent and cross-run launch replay, replacement credentials, ticket and team boundaries, the owner's live assistant turn, and the real Fastify work and log routes. Removing the worker's explicit grant predicate made the ungranted-start and revoked-read assertions fail. Restoring the predicate restored authorization.

On Maxis, a loopback HTTP client opened an unstarted ticket, saved a Windows platform and a pinned computer, and read both preferences back. The ticket remained absent from the work list. The route tests compare the full 404 response for a missing ticket, an inaccessible project ticket and a ticket owned by the reader in another team.

The same HTTP suite opened a projectless task, saved and read back its Windows preference, and verified its absence from both work lists. An archived task refused the write. A task with a private run source and a task assigned to another team both returned 404. Removing the explicit-team check made the latter return 200 and failed the regression test. Restoring it passed all eight Dev work tests.

The adapter, worker and API gate ran ten cases with PostgreSQL enabled. The app catalogue ran 21 cases. Plain `git diff --check 24bfc624da HEAD` flags one CRLF at the end of line 43 of the first committed migration. The SQL was applied successfully. The repository's migration immutability rule preserves its checksum. `git -c core.whitespace=cr-at-eol diff --check 24bfc624da HEAD` passes.

A loopback HTTP smoke on the disposable database exercised owner registration, duplicate registration, editing, another member's denied removal, owner removal and the return to the unregistered list. It used real local membership admission and a synced app instance with no token, which reported `signed_out`. A direct MCP environment read from Minis reported server version **0.1.11**. Full sign-in to dictator's public T3 Connect environment, a real provider-backed ticket run and visual confirmation in T3 still require an owner-approved connection. The database launch tests simulate the T3 transport.
