const SERVER_OWNED_TRIGGER_CONFIG_KEYS = new Set([
  // Who set the trigger up, for every type. Authorship only: it grants
  // nothing, and no fire path reads it as the identity a run acts as. That
  // identity is `createdByUserId` with `launchOrigin`: a schedule's and a
  // Personal Assistant trigger's. A workflow trigger stores the pair too, but
  // only for whom its run's Ledger-signed steps are attributed to — a workflow
  // fire acts as its installation (`workflow-trigger-create.ts`).
  'authorUserId',
  'createdByUserId',
  'createdViaTool',
  // Whose standing an internal event's recheck asks
  // (docs/standards/internal-events.md): stamped by the server on every
  // create, config edit and resume by a person, never given by a client.
  'installedByUserId',
  'launchOrigin',
])

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}

/**
 * Launch identity is written only by authenticated server-side creation paths
 * such as schedule_task. Generic trigger APIs may edit schedule behavior but
 * cannot mint or replace user/team billing provenance.
 */
export const stripServerOwnedTriggerConfig = (
  config: Record<string, unknown> | undefined,
): Record<string, unknown> => Object.fromEntries(
  Object.entries(config ?? {}).filter(
    ([key]) => !SERVER_OWNED_TRIGGER_CONFIG_KEYS.has(key),
  ),
)

export const mergeTriggerConfigPreservingIdentity = (
  existing: unknown,
  patch: Record<string, unknown>,
): Record<string, unknown> => ({
  ...asRecord(existing),
  ...stripServerOwnedTriggerConfig(patch),
})
