# Executor AI connections and owner confirmation

Public executor changes use `pnpm exec turbo run '//#test:ai-connections'
--root-turbo-json=scripts/turbo.public.json --concurrency=2` inside `executor/`.
The shared console is checked locally with
`node tray-windows/test/renderer-harness.mjs --ai-only`; native control changes
are checked on Windows and macOS. These browser journeys never run in CI.

The API owner-recovery regression is `api/test/executor-owner-confirmation.test.ts`,
run with `pnpm exec turbo run test:executor-owner-confirmation --filter=@nessie/api
--concurrency=2` and an exported `DATABASE_URL`. It covers locally live but obsolete UOA
token epochs, same-person/team scope and explicit confirmation.

This fixture uses real encrypted UOA assurance custody in PostgreSQL, even though
executor rows are mocked. Supply a dedicated migrated database; a placeholder
URL is not sufficient. The fixture creates and removes only its own proof rows.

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
