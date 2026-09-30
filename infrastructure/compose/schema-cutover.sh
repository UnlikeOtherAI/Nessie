#!/usr/bin/env bash
# Cohesive deploy phase: detect incompatible schemas, drain and preserve legacy data.
# Sourced by redeploy.sh, which owns the deployment lock and container selectors.

prepare_schema_cutover() {
  local compose_command="$1"
  local image_tag="$2"
  local incompatible_migrations incompatible_pending has_migration_table pending_values
  local legacy_ids running_ids backup_dir backup_file scope_installed legacy_worker_ids
  local legacy service remaining
  local INCOMPATIBLE_MIGRATIONS_MANIFEST
  if [[ "$image_tag" == *[^A-Za-z0-9_.-]* ]]; then
    echo "Invalid immutable image tag; refusing schema cutover." >&2
    return 1
  fi
  # Migrations run below, BEFORE the container swap, while the previous build's
  # API and worker replicas still serve. A migration that drops or retypes what
  # the old generated clients still read (DROP COLUMN, DROP TABLE, SET NOT NULL,
  # a type change) breaks them for the whole build+swap window — P2022 on every
  # query of the table — so those migrations must never apply over a live old
  # generation. They are listed in api/prisma/deploy-incompatible-migrations.json
  # (lint-migrations.mjs fails any migration carrying such a clause that is not
  # listed), and while ANY of them is pending this gate drains every old API and
  # worker replica before Prisma runs. Every ordinary migration keeps the
  # health-gated blue-green path below.
  INCOMPATIBLE_MIGRATIONS_MANIFEST='api/prisma/deploy-incompatible-migrations.json'
  if [ ! -f "$INCOMPATIBLE_MIGRATIONS_MANIFEST" ]; then
    # The manifest is the only record of which migrations are unsafe over a live
    # old generation; guessing here is exactly the gap this gate exists to close.
    echo "Missing $INCOMPATIBLE_MIGRATIONS_MANIFEST — refusing to deploy without the drain list" >&2
    exit 1
  fi

  # This phase does not need jq or Node; the preflight checks Python separately.
  # The manifest keeps
  # one entry per line and the name pattern is anchored in the grep itself, which
  # makes every extracted value [0-9a-z_] by construction — safe to interpolate
  # into the SQL below without further quoting. grep -o prints each match on its
  # own line, so even a reformatted multi-entry line cannot smuggle a name past.
  # The `|| true` keeps an EMPTY manifest from aborting the deploy: grep exits 1
  # on no match, and under `set -euo pipefail` that would kill the assignment.
  incompatible_migrations="$(
    grep -oE '"migration"[[:space:]]*:[[:space:]]*"[0-9]+_[A-Za-z0-9_]+"' "$INCOMPATIBLE_MIGRATIONS_MANIFEST" \
      | sed -E 's/^.*"([0-9]+_[A-Za-z0-9_]+)"$/\1/' || true
  )"

  incompatible_pending="f"
  has_migration_table="$(
    $compose_command exec -T nessie-postgres psql -v ON_ERROR_STOP=1 -U nessie -d nessie -tAc \
      "SELECT to_regclass('public._prisma_migrations') IS NOT NULL;" | tr -d '[:space:]'
  )"
  if [ "$has_migration_table" != "t" ] && [ "$has_migration_table" != "f" ]; then
    echo "Cannot establish migration state; refusing to deploy." >&2
    exit 1
  fi
  if [ "$has_migration_table" = "t" ] && [ -n "$incompatible_migrations" ]; then
    # Same pending semantics as the original single-migration gate, widened to a
    # list: a migration is pending unless _prisma_migrations records it finished
    # and not rolled back, and a database too fresh to have the table at all has
    # nothing old serving, so it reports false.
    pending_values="$(printf '%s\n' $incompatible_migrations | sed "s/.*/('&'),/" | tr -d '\n')"
    pending_values="${pending_values%,}"
    incompatible_pending="$(
      $compose_command exec -T nessie-postgres psql -v ON_ERROR_STOP=1 -U nessie -d nessie -tAc \
        "SELECT EXISTS (SELECT 1 FROM (VALUES $pending_values) AS manifest(name) WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = manifest.name AND finished_at IS NOT NULL AND rolled_back_at IS NULL));" \
        2>/dev/null | tr -d '[:space:]'
    )"
  fi

  if [ "$incompatible_pending" != "t" ] && [ "$incompatible_pending" != "f" ]; then
    echo "Cannot establish pending migration state; refusing to deploy." >&2
    exit 1
  fi
  if [ "$incompatible_pending" = "t" ]; then
    echo "==> Draining every API and worker replica before pending deploy-incompatible migration(s)"
    $compose_command stop --timeout 60 nessie-api nessie-worker
    for legacy in api worker; do
      legacy_ids="$(running_service_containers "$legacy")"
      if [ -n "$legacy_ids" ]; then
        echo "$legacy_ids" | xargs docker stop --time 60 >/dev/null
      fi
    done

    running_ids="$(
      for service in nessie-api nessie-worker api worker; do
        running_service_containers "$service"
      done
    )"
    if [ -n "$running_ids" ]; then
      echo "API or worker containers remained running; refusing incompatible migration" >&2
      exit 1
    fi

    # Preserve all legacy content before any ownership/quarantine change. The
    # archive is private and outside the synced checkout; no content reaches logs.
    backup_dir='/var/lib/nessie/upgrade-backups'
    install -d -m 700 "$backup_dir"
    umask 077
    backup_file="$(mktemp "$backup_dir/$(date -u +%Y%m%dT%H%M%SZ)-${image_tag:-manual}-XXXXXXXX.dump.incomplete")"
    echo "==> Saving private pre-migration database archive"
    $compose_command exec -T nessie-postgres pg_dump -U nessie -d nessie --format=custom > "$backup_file"
    $compose_command exec -T nessie-postgres pg_restore --list < "$backup_file" > /dev/null
    mv "$backup_file" "${backup_file%.incomplete}"

    # Legacy storage URLs live for 60s. Stop the dedicated store to end existing
    # transfers, wait out every old issuer's capability, then reopen it only for
    # the new authenticated gateway. Its named volume is retained.
    scope_installed="$(
      $compose_command exec -T nessie-postgres psql -v ON_ERROR_STOP=1 -U nessie -d nessie -tAc \
        "SELECT to_regprocedure('security.verified_scope()') IS NOT NULL;" | tr -d '[:space:]'
    )"
    if [ "$scope_installed" = "f" ]; then
      echo "==> Closing legacy storage transfers and expiring issued download capabilities"
      $compose_command stop --timeout 10 nessie-minio
      for remaining in 6 5 4 3 2 1; do
        sleep 10
      done
    elif [ "$scope_installed" != "t" ]; then
      echo "Cannot establish scope migration state; refusing to deploy." >&2
      exit 1
    fi

    # The old worker held the fixed `nessie-worker` container name. It has now
    # stopped cleanly, so remove it before the compatible worker starts later.
    legacy_worker_ids="$(legacy_service_containers worker)"
    if [ -n "$legacy_worker_ids" ]; then
      echo "$legacy_worker_ids" | xargs docker rm >/dev/null
    fi
  else
    # Normal redeploys retain blue-green API availability. Only the renamed
    # worker has a fixed container name, so release a pre-rename one here.
    legacy_worker_ids="$(legacy_service_containers worker)"
    if [ -n "$legacy_worker_ids" ]; then
      echo "==> Removing pre-rename 'worker' container(s); it now runs as nessie-worker"
      echo "$legacy_worker_ids" | xargs docker rm -f >/dev/null
    fi
  fi
}
