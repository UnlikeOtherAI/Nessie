/**
 * The addresses another service calls to fire a webhook trigger, in one place:
 * the API serves these routes (`api/src/routes/trigger-intake.ts`) and every
 * screen that shows an address builds it from here. They are not under
 * `/api/v1`: a service that was given one keeps it.
 */
export const TRIGGER_WEBHOOK_ROUTE = '/api/triggers/webhook'
export const SIGNED_TRIGGER_WEBHOOK_ROUTE = '/api/triggers/:triggerId/webhook'

/** The shared bearer-key address, or one trigger's own address for a signed request. */
export const triggerWebhookPath = (signedTriggerId?: string): string =>
  signedTriggerId
    ? SIGNED_TRIGGER_WEBHOOK_ROUTE.replace(':triggerId', encodeURIComponent(signedTriggerId))
    : TRIGGER_WEBHOOK_ROUTE
