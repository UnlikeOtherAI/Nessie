import { isSelectedTeam } from '@nessie/db'
import {
  canonicalTimeZone,
  TIME_ZONE_SETTING_KEY,
  type AuthorizedActionContext,
  type ResolvedTimeZone,
} from '@nessie/schemas'
import { readTimeZone } from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { writeScopedSettingView } from './scoped-setting-management.js'

/**
 * A person's own time zone, read and set as one person
 * (docs/standards/person-settings.md → "Time zone"). Settings › Profile saves
 * through `PUT /api/settings/scoped/:key`; the paired-agent tools call these,
 * which write through the same audited writer.
 */

type Prisma = RouteDeps['prisma']

/** Who the zone is read for: the person, in their organisation and selected team. */
export const ownTimeZoneTarget = (actorContext: AuthorizedActionContext) => ({
  organizationId: actorContext.tenant.organizationId,
  teamId: isSelectedTeam(actorContext.tenant.teamId) ? actorContext.tenant.teamId : null,
  userId: actorContext.actor.actorId,
})

/** The zone the person keeps: their own, else their selected team's default, else the organisation's, else UTC. */
export const readOwnTimeZone = (prisma: Prisma, actorContext: AuthorizedActionContext): Promise<ResolvedTimeZone> =>
  readTimeZone(prisma, ownTimeZoneTarget(actorContext))

export type OwnTimeZoneOutcome = { ok: true; timeZone: string } | { ok: false; message: string }

/**
 * Set the person's own zone, chosen rather than taken from a device, so it
 * stays until they change it. Any spelling the runtime knows is stored in its
 * canonical form (`europe/prague` → `Europe/Prague`).
 */
export const setOwnTimeZone = async (
  prisma: Prisma,
  actorContext: AuthorizedActionContext,
  timeZone: string,
): Promise<OwnTimeZoneOutcome> => {
  const zone = canonicalTimeZone(timeZone)
  if (!zone) return { ok: false, message: 'Give a time zone such as Europe/Prague or America/New_York.' }
  const written = await writeScopedSettingView(prisma, actorContext, {
    key: TIME_ZONE_SETTING_KEY, scope: 'user', locked: false,
    organizationId: actorContext.tenant.organizationId, teamId: null,
    updatedByUserId: actorContext.actor.actorId, userId: actorContext.actor.actorId,
    value: { timeZone: zone },
  })
  return 'code' in written ? { ok: false, message: written.error } : { ok: true, timeZone: zone }
}
