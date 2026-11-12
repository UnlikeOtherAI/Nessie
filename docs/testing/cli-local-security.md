# Local launcher security candidate

## Release hold

This candidate is not verified for release. No real installation has been
started, reset, copied or rotated during implementation on Minis. Full tests
and regular-user verification belong on Maxis. No native inputs changed.

The home is the existing `nessie local` CLI. Help lists `up`, `doctor`, `logs`,
`reset --yes` and the explicit `migrate-storage [source-directory]` recovery
command. No browser controls change; the installation guide gains prose.

## Keys and legacy activation

`~/.nessie/local-keys/keys.json` contains separate random 256-bit signing and
encryption roots. POSIX directories/files use 0700/0600. Windows sets an
owner-only protected inheritable DACL before writing bytes. Flush plus an atomic
no-clobber hard link publishes initial keys; concurrent losers read the winner.
Invalid key files fail closed. Back up this directory with the database.

Configured signing roots and complete encryption rings win. The known former
signing constant is rejected, including explicit configuration. It is retained
only as an encryption read root when no explicit ring exists, under both the
old `local-ephemeral` envelope version and the unversioned legacy decoder. New
writes use `local-install-v1`. There is no old-key JWT verifier.

**Legacy activation remains held.** Normal refresh validates the database token
hash and can issue a token with the new signer. However,
`api/src/services/refresh-token-family.ts` derives replay descendants with the
signing root: replaying a token rotated before the change can report reuse and
revoke a family. Proposed interaction, only if this cannot be preserved: one
fresh sign-in for affected legacy replay families. That proposal requires actual
user approval; this candidate does not authorise rollout or forced sign-in.
Do not activate this candidate against a legacy installation to discover the
effect on its users.

Before retiring the encryption compatibility roots, complete this bounded
maintenance sequence on fixtures, then obtain rollout approval where needed:

1. Stop old writers; back up the database and protected key directory together.
2. Use the generated protected config through `NESSIE_CONFIG_PATH`, and export
   its database connection privately as `DATABASE_URL`. Run the existing
   `pnpm --filter @nessie/api rotate:at-rest-secrets` operator command. Never
   paste key values into shell arguments, logs or review evidence.
3. Require zero failures and zero conflicts. The inventory includes UOA
   assurance/refresh credentials, MCP/OAuth/push/browser/dashboard credentials,
   product webhooks, board credentials/webhook epochs, comms/mailbox/Meta
   credentials, import staging, cloud sessions, executor commands and Kelpie
   jobs. Inspect the inventory against all current consumers before retirement.
   Browser secret-fill, executor session answers and local-inference attempt
   ciphertext need a separate drain/expiry proof; do not assume rotation covers
   temporary stores simply because they are encrypted.
4. Restart and actually use a saved connector and refresh session. Resolve the
   legacy replay case above. Retire roots only after those checks: set an
   explicit ring with the existing `local-install-v1` root and active version,
   omitting `local-ephemeral` and `legacyKey`. Keep that protected explicit
   configuration on subsequent starts. Never generate a replacement root.

This is a bounded procedure, not automatic retirement: until its inventory,
drain and interaction checks pass, finding 4 is only partially addressed.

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
parameters. libpq gets the URI in `PGDATABASE`, not process arguments. Database
creation uses psql literal interpolation and PostgreSQL `format('%I', ...)`,
with `ON_ERROR_STOP`; no identifier is pasted into SQL. Failed subprocesses
report executable/status/code and suppress raw child stdout/stderr. Explicit
log viewing streams sanitised lines. Protected service log files may still
contain service-generated secrets and are not public diagnostic attachments.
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

The API suite includes `at-rest-secret-rotation`, its CLI test and refresh-token
tests. The CLI adds independent roots, restart/concurrent publication, explicit
rings, redaction/SDK sentinels, shared paths, interrupted copies and collisions.
The HMAC assertion is not a route-level JWT rejection test: verify the real API
rejects a JWT signed with the public default while its original session remains
active. Add/execute a fixture journey combining legacy encrypted connector
rotation and restart; unit crypto tests alone do not satisfy that acceptance.

Through the actual CLI, run `up --no-docker --no-open`, `doctor`, `down`, `up`
again, open the admin and use the saved connector. Exercise Docker mode too.
Verify first startup, restart, unreachable DB, malformed URL, subprocess failure,
current refresh and pre-change replay refresh. Test Windows ACL denial from a
different ordinary principal and concurrent initial starts. Verify explicit
keys survive unchanged. Upload through one disposable checkout and read through
another after removing the first. Test `reset --yes` only on fixture state and
prove external storage and keys survive. Verify non-follow and follow logs.

Windows pnpm/tsx command-shim launch behaviour, database SQL execution,
SDK capture types, DACL behaviour and all integration flows remain unverified.
The English installation paragraph also needs desktop/mobile rendered review;
no screenshots were taken on Minis.
