#!/usr/bin/env bash
# Called under the existing deployment lock, with deployment-state.sh loaded.
# SQL migration completion cannot stand in for application-data conversion.
prepare_secret_conversions() {
  local pending=t marker="$DEPLOYMENT_STATE/credential-conversion-pending"
  if [ -e "$marker" ]; then
    if [ "$(cat "$marker")" != 'v1 trigger-signing mcp-transports' ]; then
      echo 'Unknown credential conversion marker; refusing rollout' >&2
      return 1
    fi
  elif [ "$migration_history_exists" = t ]; then
    pending="$(
      $COMPOSE exec -T nessie-postgres psql -U nessie -d nessie -tAc \
        "SELECT EXISTS (SELECT 1 FROM (VALUES ('20261112012000_data_lifecycle_trigger_credentials'), ('20261112000100_mcp_connection_private_metadata')) AS required(name) WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = required.name AND finished_at IS NOT NULL AND rolled_back_at IS NULL));" \
        | tr -d '[:space:]'
    )" || return 1
  fi
  case "$pending" in
    t)
      # Persist before stopping holders or applying SQL. A crash at any later
      # point repeats the stop proof, even if Prisma has already completed.
      write_deployment_state credential-conversion-pending 'v1 trigger-signing mcp-transports' || return 1
      incompatible_pending=t
      ;;
    f) ;;
    *) echo 'Credential conversion history unavailable; refusing rollout' >&2; return 1 ;;
  esac
}

complete_secret_conversions() {
  local marker="$DEPLOYMENT_STATE/credential-conversion-pending" service ids
  [ -e "$marker" ] || return 0
  for service in nessie-api nessie-worker api worker; do
    ids="$(running_service_containers "$service")" || return 1
    if [ -n "$ids" ]; then
      echo 'API or worker holders remain; refusing credential conversion' >&2
      return 1
    fi
  done
  echo '==> Converting trigger and MCP credentials with stopped writers'
  $COMPOSE run --rm --no-deps nessie-api node scripts/migrate-trigger-signing-secrets.mjs || return 1
  $COMPOSE run --rm --no-deps nessie-api pnpm --filter @nessie/api exec tsx scripts/protect-mcp-transports.ts || return 1
  rm -f -- "$marker" || return 1
  sync -f "$DEPLOYMENT_STATE"
}
