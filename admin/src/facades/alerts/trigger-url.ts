import { z } from 'zod'

/**
 * The one doorway to a trigger's recovery controls.
 *
 * A trigger is its own screen, so this is a route rather than the list's
 * selection query it used to be. Links from the bell, workflows and agent
 * panels therefore all arrive at the same screen and survive a cold reload.
 * Schedules and triggers still forwards a `?trigger=` selection to it.
 */
export const triggerUrl = (triggerId: string): string =>
  `/admin/automations/triggers/${encodeURIComponent(triggerId)}`

/** The read-only doorway from a DM is a single record. The API decides whether it belongs to this person. */
export const isTriggerDetailAddress = (pathname: string, id?: string): boolean =>
  Boolean(id && z.string().uuid().safeParse(id).success && pathname === triggerUrl(id))
