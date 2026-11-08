# T13 request and secret qualification

The [implementation boundary](../plans/2026-11-07-t3-coding-sessions/session-answers.md)
is source-only. Run only in the coordinator's serial Maxis window with at least
12 GiB free, concurrency one, compiler heaps at most 5,120 MiB and test heaps at
most 512 MiB. Own frozen dependencies and outputs are required.

The API's registered `test:secret-session` uses the normal Turbo `^build`
prerequisite. With an isolated migrated `DATABASE_URL`, `TZ=UTC` and the normal
test encryption ring exported:

```text
pnpm exec turbo run test:secret-session --filter=@nessie/api --concurrency=1
```

It discovers `api/test/secret-session-*.test.ts`: synthetic Infisical transport,
fingerprints/evidence and real canonical UOA/PostgreSQL use authorization. It
does not claim the proposed save-claim DDL is migrated or qualify save/decline,
delivery races, native files or an API route. Skipped database cases are not a
pass. New source has not run this gate yet.

In `executor/`, prepare only that checkout's frozen public dependencies, then:

```text
pnpm exec turbo run build typecheck --filter=@nessie/t3-session-source --concurrency=1 --config=scripts/turbo.public.json
pnpm exec turbo run test:t3-session-request-source test:t3-session-request-fixtures --concurrency=1 --config=scripts/turbo.public.json
```

Supply `T3_REQUEST_PRIVACY_SOURCE_REPOSITORY` pointing to the read-only pinned
T3 checkout, or this worktree's verified capsule via
`T3_REQUEST_PRIVACY_SOURCE_ARCHIVE`. The fixtures use the existing original
Effect module loader. The ordinary package build must separately validate new
exports/declarations and the shared graph. Four appended original-helper patches
change the privacy tuple; prior 7bfc7da acceptance does not qualify these bytes.

The still-required manual journey creates a disposable admitted T3 conversation
and native Codex/Claude sessions, answers original approvals/questions, securely
saves a short/Unicode/multiline synthetic value, retries a lost save response,
observes saved versus delivered receipts, and exercises revoked/expired/racing
callbacks through the real UI and each tool surface. Inspect actual vault
metadata, source/provider persistence, logs, model/tool history and final file
ACL/cleanup evidence. No retained personal conversation is used as a test.
