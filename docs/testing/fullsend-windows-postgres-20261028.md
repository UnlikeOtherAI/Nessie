# FullSend Windows PostgreSQL fixture — 28 October 2026

The focused FullSend database regression gates use a disposable PostgreSQL
16.15 cluster on Windows Maxis. Its files live outside every checkout. This
note records the fixture and its provenance; it does not claim that Nessie's
migrations or regression gates have passed.

## Connection and ownership

Only this FullSend verification task owns the cluster and its two databases.
Both URLs use the fixture-only `nessie_fixture` superuser with loopback trust
authentication and no password:

```text
DATABASE_URL=postgresql://nessie_fixture@127.0.0.1:55432/nessie_fullsend_20261028?schema=public
WORKER_TEST_DATABASE_URL=postgresql://nessie_fixture@127.0.0.1:55432/nessie_fullsend_worker_20261028?schema=public
```

The listener binds only `127.0.0.1:55432`; `pg_hba.conf` permits only
`127.0.0.1/32`. The cluster uses UTF-8, C collation, UTC, 64 MiB shared buffers
and at most 100 connections. Run Node verification with `TZ=UTC` too, as
required by the [testing standard](../standards/testing.md).

The setup created no Windows service, firewall rule, machine-wide environment
variable or scheduled task. The existing PowerShell execution policy was left
unchanged. An unrelated PostgreSQL 17 instance on port 55499 was left untouched.

## Files and lifecycle

The task root on Maxis is:

```text
D:\BuildArtifacts\nessie\fullsend-postgres-20261028
```

Its `data` directory holds the cluster; `tools\pgsql` holds the portable tools.
`postgres.log`, `initdb.*.log` and `pgvector-build.*.log` record startup,
initialization and compilation. Task-scoped temporary files use
`D:\Temp\nessie-fullsend-postgres-20261028`.

Run the native helpers directly in PowerShell on Maxis:

```powershell
& 'D:\BuildArtifacts\nessie\fullsend-postgres-20261028\start-postgres.cmd'
& 'D:\BuildArtifacts\nessie\fullsend-postgres-20261028\stop-postgres.cmd'
```

The start helper runs `pg_ctl -w` and a readiness SQL query. The stop helper
uses `pg_ctl -m fast -w` against this data directory only. Do not wrap startup
in `Start-Process -Wait`: on Windows that waits for the server's descendants
and leaves the SSH wrapper waiting after the server is ready.

Keep the cluster available until the coordinator finishes its database gates.
Stop it before removing these task-owned artifacts. Removing a Git worktree
does not remove this cluster.

## Provenance

[PostgreSQL's Windows download page](https://www.postgresql.org/download/windows/)
links to [EDB's portable binary archives](https://www.enterprisedb.com/download-postgresql-binaries).
The PostgreSQL 16 Windows x64 link was
`https://sbp.enterprisedb.com/getfile.jsp?fileid=1260623`, which resolved to:

```text
https://get.enterprisedb.com/postgresql/postgresql-16.15-5-windows-x64-binaries.zip
```

The archive size was 373,254,386 bytes, matching EDB's HTTP response.
These SHA-256 values were measured after download/build:

| Artifact | SHA-256 |
| --- | --- |
| EDB ZIP | `43bb45f173a6f08cf1d29a97a6d8deb119e8e8093a24c00d2d1001a0ccaa8281` |
| `tools\pgsql\bin\postgres.exe` | `19e73deb1152b3b505f2e1fd579191427f9eb3b3f800754968e7214b24edf31d` |
| `tools\pgsql\lib\vector.dll` | `66bea8ced38e65425b9d1f53252616780fbf75b39bdb02dee1e675924d9f0b03` |

The downloaded `postgres.exe` is not Authenticode-signed. The EDB page did not
provide a checksum or signature for comparison. The recorded ZIP digest is a
local artifact identifier; provenance rests on the official HTTPS download.

pgvector was cloned from [its upstream repository](https://github.com/pgvector/pgvector)
at tag `v0.8.7`, pinned to commit
`f37c13f68b57d2c3472b2214fbcff699d6d34876`. Its upstream Windows recipe,
`nmake /F Makefile.win` followed by `nmake /F Makefile.win install`, ran with
`PGROOT` pointing to this task's portable `tools\pgsql` directory.

Compilation used the existing Visual Studio 2022 Build Tools installation:
Developer Command Prompt 17.14.42, x64 tools, NMake 14.44.35229.0. No compiler
was installed. The server reports PostgreSQL 16.15, Visual C++ build 1944,
64-bit.

## Verification and limits

Both databases loaded `vector` 0.8.7, `pgcrypto` 1.3 and `pg_trgm` 1.6.
The SQL expression `'[1,2,3]'::vector <-> '[4,6,3]'::vector` returned `5` in
each. A subsequent SSH session verified the server version, role, database,
UTC setting and loopback listener after the startup connection ended.

The databases have these extensions but no Nessie schema migrations yet.
The coordinator must migrate each database before its tests. This is native
Windows PostgreSQL with C collation; it does not reproduce the Linux container
or its locale. Follow the normal [Turbo and database isolation rules](../standards/testing.md)
when selecting and running the focused gates.
