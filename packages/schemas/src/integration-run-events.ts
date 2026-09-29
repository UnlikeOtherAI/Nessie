import { z } from 'zod'

/**
 * A product integration run changed — for a DeepWater research, its planner
 * answered, the research started or finished, its result was delivered or its
 * delivery was blocked (Water plan nessie.md §7.7).
 *
 * Content-free on purpose: the product and the run id, nothing else, and
 * strict so nothing more can ride along. The client refetches through the
 * viewer-scoped read (`GET …/research-runs/:runId`), the only place a run's
 * topic, brief or result is disclosed. It is published on the requester's user
 * lane, and on the origin channel's lane once the run has a card there (or an
 * agent opened it there), so there is no client polling. A new name inside the
 * unchanged envelope, so a replica or client that predates it ignores it.
 */
export const IntegrationRunUpdatedEventSchema = z
  .object({
    productSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    runId: z.string().uuid(),
  })
  .strict()
export type IntegrationRunUpdatedEvent = z.infer<typeof IntegrationRunUpdatedEventSchema>

/**
 * A team's use of a first-party product changed — for DeepCRM, its tool
 * projection or its sync state: the CRM choice turned it on or off, Refresh or
 * Sync as me re-read the list, or the six-hourly sweep found a new build or a
 * new health (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md step 7).
 *
 * Content-free on purpose: the product and the team id, nothing else, and
 * strict so nothing more can ride along. It is published on the organisation
 * lane — there is no team lane — so the team id reaches every member of the
 * organisation, and the client's refetch of the products list and of each
 * agent's tools read is the entitlement check (the `board.updated`
 * reasoning). A new name inside the unchanged envelope, so a replica or client
 * that predates it ignores it.
 */
export const IntegrationProductUpdatedEventSchema = z
  .object({
    productSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    teamId: z.string().uuid(),
  })
  .strict()
export type IntegrationProductUpdatedEvent = z.infer<typeof IntegrationProductUpdatedEventSchema>
