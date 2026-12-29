# Executor AI connections and owner confirmation

Public executor changes use `pnpm exec turbo run '//#test:ai-connections'
--root-turbo-json=scripts/turbo.public.json --concurrency=2` inside `executor/`.
The shared console is checked locally with
`node tray-windows/test/renderer-harness.mjs --ai-only`; native control changes
are checked on Windows and macOS. These browser journeys never run in CI.

Run `pnpm --filter @nessie/api test:executor-owner-confirmation` with
`DATABASE_URL` pointing at a dedicated migrated PostgreSQL database. The
suite covers the owner-only notice and explicit confirmation, then exercises
the actual enrollment, signed connection, session issuer, encrypted custody,
grant change, concurrent repairs and HTTP computer detail. UOA responses
are synthetic. It covers pruned sign-ins after an epoch change, old pairings
without a generation, private history isolation, temporary refusal, and
revocation during the exchange. A missing database skips the recovery tests.

## Claude Code and Codex engines

`pnpm exec turbo run test:local-cli-engines --filter=@nessie/api --filter=@nessie/worker`
with `DATABASE_URL` exported covers the signed CLI-engine registration, daemon
authorization, selection, sharing and the attempt shape; see
[Claude Code and Codex as engines](../../standards/local-cli-engines.md#verification).

## Personal ChatGPT sign-in

The public `test:chatgpt-connection` Turbo gate covers personal PKCE OAuth,
loopback recovery, account-pinned inference and public errors. The local shared
console journey adds `--only=chatgpt` to the renderer harness for named sign-in,
failed checks and recovery in all seven languages and both native window sizes.
See [ChatGPT wire verification](../executor-chatgpt-backend.md#focused-invocation)
for the exact commands and native browser/inventory checks. These fixtures do not
claim real provider sign-in or installed-runtime custody.

Mac runtime replacement and retired host-admission recovery use the public
`test:runtime-recovery` gate through `executor/scripts/turbo.public.json` and the
Mac native tests. The real installed journey checks the protected runtime,
retained admission history and the unchanged OS boot ID before opening OAuth;
see [runtime custody](../../executor-protocol/managed-runtime-custody.md).

## ChatGPT connection model choice in Nessie

Run `pnpm exec turbo run test:chatgpt-model --filter=@nessie/api --concurrency=2`
with a dedicated migrated `DATABASE_URL`. The same six cases remain in
`test:chatgpt-auth` for full personal-inference regression coverage. It covers owner/selected-team isolation, current signed catalogue
and account source, optimistic revisions, private agent and built-in overlay
updates, unchanged run pins and refusal while a pinned task is active.

Run `pnpm --filter @nessie/admin test:e2e:chatgpt-model` locally. To reuse the
running admin with the local inference fixture enabled, set
`CHATGPT_MODEL_REUSE_SERVER=1`. The check exercises the shared controls at
1280/390 px, both doorways, all seven locales, and save refusal and retry.
After a choice conflict or catalogue change, the picker waits for the new
list. An explicit second choice sends the refreshed revision. Check the same
flow on iOS and Android with a mock connection. If the refresh fails, Retry
must reload the list without submitting a choice.
It captures no images unless `CHATGPT_MODEL_SCREENSHOTS` names a directory.
Keep PostgreSQL near the test process: the full authority suite uses short interactive
transactions and must not be verified over an SSH database tunnel.
Browser checks never run in CI. Actual account discovery and provider inference
still require the signed installed computer and the person's OAuth sign-in.

On a cold worktree, run `pnpm prisma:generate`, then build the admin's workspace dependencies with
`pnpm exec turbo run build --filter='@nessie/admin^...' --concurrency=2`.
This prepares packages such as `@nessie/client-core` without building an admin
production bundle. The fixture flag limits dependency discovery to its own HTML entry.
