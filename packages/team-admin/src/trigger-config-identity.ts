import { mergeScheduleTiming } from '@nessie/runtime'

const SERVER_OWNED_TRIGGER_CONFIG_KEYS = new Set([
  // Who set the trigger up, for every type. Authorship only: it grants
  // nothing, and no fire path reads it as the identity a run acts as. That
  // identity is `createdByUserId` with `launchOrigin`, a schedule's alone.
  'mailboxRouting',
  'managedMailSource',
  'managedClientsEndpointId',
  'emailSource',
  'emailReplyBehavior',
  'authorUserId',
  'createdByUserId',
  'visibilityRevision',
  'createdViaTool',
  'scheduleRequestKey',
  // Whose standing an internal event's recheck asks
  // (docs/standards/internal-events.md): stamped by the server on every
  // create, config edit and resume by a person, never given by a client.
  'installedByUserId',
  'launchOrigin',
  'authorizerOrigin',
  'boardResearchAuthorization',
  // Whose approval a schedule's carried client-record reads hold
  // (`trigger-carried-authority.ts`), and what a scheduled task's
  // instructions were written from (`scheduled-task-disclosure.ts`): stamped
  // by the server only, never given or cleared by a client.
  'carriedAuthority',
  'taskDisclosure',
  // The unsigned webhook's bearer secret. The server mints it from
  // `issueWebhookSecret` and never takes one from a client.
  'apiKey',
  'repositorySource',
  // An arrival watch (docs/standards/arrival-watches.md): stamped by the
  // Personal Assistant's `watch_for` after it has checked the account and
  // senders, ended by the expiry sweep or `stop_watch`. A generic trigger
  // write can neither turn an event trigger into a watch nor change one.
  'watch',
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
): Record<string, unknown> => {
  // A one-off given a cron or interval stops being one (`mergeScheduleTiming`).
  const merged = mergeScheduleTiming(asRecord(existing), stripServerOwnedTriggerConfig(patch))
  if (merged.admission !== 'assignment_and_column') delete merged.combinedColumnIds
  return merged
}
