-- DeepCRM's owner alerts reach the bell
-- (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md step 7,
-- team-enablement.md → "Sync and repair"; capability-health-alerts.md):
-- `deep_crm_tools_changed` once per DeepCRM build that adds or reclassifies
-- tools needing an owner's grant, and `deep_crm_sync_health` once per health
-- revision when the team's sync identity can no longer be signed as.
--
-- The enum values stand alone in this migration: a value added by
-- `ALTER TYPE … ADD VALUE` cannot be used in the transaction that adds it, so
-- nothing else rides along. Like `budget_alert`, both are written in the
-- deploy that adds them, and that is safe: nothing publishes them — no
-- realtime `alert.created` frame — and a replica of the previous build selects
-- bell rows only through its own `visibleUserAlertWhere`, which has no arm for
-- these kinds, so it never reads one. The values must exist before the new
-- build writes them, and `prisma migrate deploy` runs before the swap.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'deep_crm_tools_changed';
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'deep_crm_sync_health';
