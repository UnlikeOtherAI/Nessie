#!/usr/bin/env bash
# Sourced under the held deployment lock; no stage runs merely by importing it.
prepare_credential_authority_cutover() {
  # Protected host authority survives release sync and rollback. Install once,
  # before the first mutation; never overwrite an existing guard from release code.
  DEPLOYMENT_STATE_DIR=/var/lib/nessie-deployment
  COMPATIBILITY_GUARD="$DEPLOYMENT_STATE_DIR/credential-authority-guard-v2.sh"
  if [ ! -f "$COMPATIBILITY_GUARD" ]; then
    if [ -e "$DEPLOYMENT_STATE_DIR/compatibility-floor" ]; then
      # Upgrade by installing a new protected filename; the version-one helper
      # remains intact and refuses floor 2, including historical launchers.
      if [ "$(cat "$DEPLOYMENT_STATE_DIR/compatibility-floor")" != 1 ] \
        || [ ! -f "$DEPLOYMENT_STATE_DIR/credential-authority-guard.sh" ]; then
        echo 'Compatibility floor exists without its guard; repair host guard, never reset floor' >&2
        exit 1
      fi
    fi
    install -d -m 700 "$DEPLOYMENT_STATE_DIR"
    install -m 700 infrastructure/compose/credential-authority-guard.sh "$COMPATIBILITY_GUARD"
  fi
  if [ ! -f "$DEPLOYMENT_STATE_DIR/promote-compatible-v2.sh" ]; then
    install -m 700 infrastructure/compose/promote-compatible.sh "$DEPLOYMENT_STATE_DIR/promote-compatible-v2.sh"
  fi
  bash "$COMPATIBILITY_GUARD" check-source < infrastructure/compose/deployment-compatibility
}

enforce_credential_authority_cutover() {
  # This release permanently retires credential authority even on a pristine
  # database. Floor first, complete stop proof second, migration third. Subsequent
  # compatible releases also stop legacy containers whenever retirement is pending.
  retirement_pending=t
  if [ "$migration_history_exists" = t ]; then
    retirement_pending="$($COMPOSE exec -T nessie-postgres psql -U nessie -d nessie -tAc \
      "SELECT NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name IN ('20261013120000_retire_server_codex', '20261208140000_squashed_baseline') AND finished_at IS NOT NULL AND rolled_back_at IS NULL);" \
      | tr -d '[:space:]')"
  fi
  # The final original-source migration is the completion marker for this UOA
  # cutover. A partial migration retry must repeat holder proof even if custody
  # tables were already created. A previously armed Codex floor is insufficient.
  uoa_authority_pending=t
  if [ "$migration_history_exists" = t ]; then
    uoa_authority_pending="$($COMPOSE exec -T nessie-postgres psql -U nessie -d nessie -tAc \
      "SELECT NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name IN ('20261018080000_capture_deepwater_run_authority', '20261208140000_squashed_baseline') AND finished_at IS NOT NULL AND rolled_back_at IS NULL);" \
      | tr -d '[:space:]')"
  fi
  previous_authority_floor="$(cat "$DEPLOYMENT_STATE_DIR/compatibility-floor" 2>/dev/null || true)"
  uoa_holder_stop="$(cat "$DEPLOYMENT_STATE_DIR/uoa-holder-stop-complete" 2>/dev/null || true)"
  bash "$COMPATIBILITY_GUARD" arm "$APP_IMAGE"
  if [ "$retirement_pending" != f ] || [ "$uoa_authority_pending" != f ] \
    || [ "$previous_authority_floor" != 2 ] || [ "$uoa_holder_stop" != 2 ]; then
    bash "$COMPATIBILITY_GUARD" stop-proof
    incompatible_pending=t
  fi

}
