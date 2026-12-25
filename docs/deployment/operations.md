# Operating the host

Chapter of [deployment.md](../deployment.md). Disk and Docker build cache on a box shared with ~40 other apps, repository tokens for ticket sessions, and the optional push relay.

## Host disk / Docker build cache (operational)

The host disk (`/`, ~300 GB) is **shared with other apps** on the box. Building
on it filled the disk to 100% on 2026-06-10 and crashed `nessie-postgres`
(`PANIC: could not write … No space left on device`, stuck in WAL recovery and
rejecting connections — which also blocks `prisma migrate deploy`). Routine
deploys no longer build here at all (see "Images are built on GitHub"), which
removed both the cache growth and the CPU/IO saturation. `redeploy.sh` still
waits for Postgres (`pg_isready`) before migrating, bounds the build cache used
by the local-build fallback (`docker builder prune -f --keep-storage 40GB`,
never `-af` — a full wipe forces that fallback to rebuild from scratch), prunes
dangling images, and removes superseded SHA-tagged Nessie release images.

If the disk fills anyway, the safe manual reclaim (does **not** touch named
volumes / running images): `docker builder prune -af` then `docker image prune
-f` (dangling only). Avoid `image prune -a` and `--volumes` on this shared host.
Check with `docker system df` / `df -h /`. Once space frees, Postgres finishes
recovery on its own and goes healthy.


## Repository tokens for ticket sessions

With a token, Nessie can link a coding session's pull request to its ticket, or open it, and then follow its state, conflicts, checks and comments. Without one, sessions still work and publishing answers "A project publisher is required."

1. On GitHub, signed in as the account that connected the repository's webhook, create a fine-grained token. Resource owner: the repository's owner. Repository access: that one repository. Permissions: Contents, Metadata, Commit statuses and Actions read-only, Pull requests read and write. GitHub offers no Checks permission for these tokens, so check runs outside Actions stay unverified.
2. Save it on the host as `/srv/nessie-secrets/ticket-publishers/<name>`, mode 600.
3. Add a row to `publishers.json` in the same folder:

   ```json
   [{ "organizationId": "…", "teamId": "…", "projectId": "…", "host": "github.com", "repositoryId": "…",
      "publisherTokenFile": "/run/secrets/ticket-publishers/<name>", "ticketOrigin": "https://api.nessie.works" }]
   ```

`nessie-worker` reads both files on every use, so a change needs no restart. Rotate the token by replacing its file before it expires. Fields and rules: [ticket writers](../standards/ticket-writers.md#operator-setup).

## Push relay (optional)

The standalone `@nessie/gateway` push relay is deployable but gated behind the
Compose `push` profile, which `redeploy.sh` does not pass — it starts only when
an operator deliberately enables that profile.

Before enabling it, set the relay values in the host-only
`/srv/nessie/infrastructure/compose/.env` (do not commit real values):
`GATEWAY_API_KEY` (bearer token accepted by `POST /v1/push`); `PUSH_APNS_P8`,
`PUSH_APNS_KEY_ID`, `PUSH_APNS_TEAM_ID`, `PUSH_APNS_TOPIC`, `PUSH_APNS_ENV`
(required together for APNs); `PUSH_FCM_SERVICE_ACCOUNT` (Firebase
service-account JSON, required for FCM).

Create a DNS-only A record for `push.unlikeotherai.com` → `178.105.82.46`, then
append a third Nessie site block to `/srv/infra/caddy/Caddyfile`, validating and
reloading Caddy after the edit:

```caddyfile
push.unlikeotherai.com {
  reverse_proxy nessie-gateway:5556
}
```

Build and start only the relay:

```sh
docker compose -f infrastructure/compose/docker-compose.prod.yml \
  --profile push build nessie-gateway
docker compose -f infrastructure/compose/docker-compose.prod.yml \
  --profile push up -d nessie-gateway
```

Self-hosted instances should point at `https://push.unlikeotherai.com` once
their worker/API relay client wiring is enabled. This step only hosts the relay;
it does not make the Nessie API or worker call it yet.

## Team databases

Each team that has made a table has a Postgres database of its own, on the
same server and the same volume (`compose_nessie_pgdata`) as the main
database ([team tables](../standards/team-tables.md)). Its name, its server
and its login role are in the main database's `team_databases` table.

- **What a backup covers.** A volume snapshot or a physical base backup of
  the cluster includes every team database with no change. A logical dump of
  the main database alone does not include them. The repository documents no
  logical backup today. One that is added must dump every `database_name` in
  `team_databases` for that server as well as the main database, and the
  roles with `pg_dumpall --roles-only`.
- **Restoring one team.** Restore that team's dump with `pg_restore` into its
  own database (`ntd_` and the team id's 32 hex digits). The bookkeeping lives
  inside the team database, so the restored database is consistent by itself
  and no other team is touched.
- **Restoring the main database to an earlier time.** If the main database
  goes back to before a team's database was created, the team's placement row
  is gone but its database is still on the server. The team's next table
  creation finds the role and the database by name, adopts them and resets
  the password. Nothing is lost.
- **Do not drop a team database by hand.** Teams are archived, not deleted;
  an archived team's database is kept with the rest of its data.
