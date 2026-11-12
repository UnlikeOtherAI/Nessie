# Local launcher security candidate

## Release hold

This candidate is not verified for release. No real installation has been
started, reset, copied or rotated during implementation on Minis. Full tests
and regular-user verification belong on Maxis. No native inputs changed.

The home is the existing `nessie local` CLI. Help lists `up`, `doctor`, `logs`,
`reset --yes` and the explicit `migrate-storage [source-directory]` recovery
command. No browser controls change; the installation guide gains prose.

## Signing-key change remains held

This integration contains the diagnostic and durable-storage fixes only. The
original candidate’s signing-key and encryption-root replacement is not enabled.
The existing configured roots and launcher signing behavior remain unchanged;
the known public-default signing-key finding remains open.

A signing-key change can invalidate replay of refresh tokens issued beforehand:
`refresh-token-family.ts` derives successors from the signing root. Replacing
that root requires a verified recovery design that preserves existing sessions,
or an explicit user decision if a fresh sign-in proves unavoidable. No such
sign-in or root retirement is authorized by this integration. Preserve the
original candidate branch for that work.

## Uploads, reset and diagnostics

The launcher preserves the canonical config loader's local storage path. Its
default is `~/.nessie/storage`, shared across checkouts. Explicit outside paths
are preserved; paths in the current checkout and symlink/junction traversal are
rejected. `up` copies legacy `.nessie/storage` bytes before services start;
`migrate-storage` makes retry and other-checkout copies reachable. A collision
with different bytes stops the copy. Partial successes are safe to retry and
originals remain unchanged. Keep old writers stopped during copying.
Completed automatic copies retain a protected receipt under
`~/.nessie/storage-migrations`; restarting cannot resurrect a subsequently
deleted upload from retained originals. The explicit copy command remains an
operator-requested copy and can restore a missing original deliberately.

Generated config and logs live in owner-protected
`~/.nessie/launchers/<checkout-path-hash>`. State JSON omits the database URL.
Legacy state is read only to stop/status existing processes; new writes use the
protected directory. Reset retains its `--yes` control and database reset,
deletes only the launcher's fixed owned state, and preserves uploads and keys.
It never recursively deletes a configured external path.

Database diagnostics show host, port and database, not userinfo or query
parameters. libpq receives separate decoded host, port, database and credential
environment variables: `PGDATABASE` does not expand a connection URI. Additional
connection options use an owner-protected temporary libpq service file that is
removed after psql exits; Prisma-only schema/pool settings do not enter libpq.
Neither passwords nor private connection options enter process arguments. Database
creation uses psql literal interpolation and PostgreSQL `format('%I', ...)`,
with `ON_ERROR_STOP`; no identifier is pasted into SQL. Failed subprocesses
report executable/status/code and suppress raw child stdout/stderr. Explicit
log viewing streams sanitised lines. Protected service log files may still
contain service-generated secrets and are not public diagnostic attachments.
Windows invokes only the fixed pnpm version/deploy/reset operations through
`cmd.exe`; no user arguments, paths or credentials enter its command text.
Vite and tsx use their Node entry points directly, so checkout paths containing
spaces or shell punctuation do not pass through a command shim. The portable
CLI gate exercises installed tool versions and literal detached-service argv.
Module resolution follows workspace hoisting. Upload migration flushes its
staged copy through a writable handle, which Windows requires; it never opens
the retained original for writing.
Protected state publication exercises both first-write and replacement paths.
Windows directory ACLs use the installed Windows PowerShell framework directly,
so a PowerShell 7 module path cannot prevent startup. The regression inspects
the actual protected DACL and checks that only the current SID has access.

Sentry retains SDK event processing with secret scrubbing at exception,
breadcrumb and final-event boundaries. Tests use an in-memory transport.

## Maxis acceptance commands and flows (pending)

Use the candidate revision and a dedicated fixture home and database. Do not
point these commands at a real account or existing install. Export the fixture
`DATABASE_URL` for every database-backed Turbo run.

```sh
pnpm exec turbo run lint typecheck test --filter=@nessie/cli --concurrency=2
pnpm exec turbo run test --filter=@nessie/config --filter=@nessie/runtime --filter=@nessie/api --concurrency=2
pnpm lint:local-state-paths
pnpm lint:translations
```

The CLI fixtures cover diagnostic and SDK redaction, shared paths, interrupted
copies and collisions. Refresh/signing-key replacement tests belong to the held
key work and are not claimed by this integration.

Through the actual CLI, run `up --no-docker --no-open`, `doctor`, `down`, `up`
again, open the admin and use the saved connector. Exercise Docker mode too.
Verify first startup, restart, unreachable DB, malformed URL, subprocess failure,
current refresh. Test Windows ACL denial from a
different ordinary principal and concurrent initial starts. Verify explicit
keys survive unchanged. Upload through one disposable checkout and read through
another after removing the first. Test `reset --yes` only on fixture state and
prove external storage and keys survive. Verify non-follow and follow logs.

Windows pnpm/tsx command-shim launch behaviour, database SQL execution,
SDK capture types, DACL behaviour and all integration flows remain unverified.
The English installation paragraph also needs desktop/mobile rendered review;
no screenshots were taken on Minis.
