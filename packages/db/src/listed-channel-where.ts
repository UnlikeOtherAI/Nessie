import type { Prisma } from '@prisma/client'

/**
 * The rooms a person's channel list can show, before the team boundary.
 *
 * A room lists when it is in the organisation, not deleted (not even with
 * `includeArchived`), not a dashboard's conversation, not a Clients activity
 * room, and public or joined by the person. The sidebar list
 * (`buildChannelListWhere` in the API) adds the selected team to this; the
 * phone's icon total (`loadPushBadgeCount` in the worker) counts across the
 * organisation through the same rule, so the icon never counts a room the
 * menu leaves out.
 */
export const listedChannelWhere = (
  userId: string,
  organizationId: string,
  options: { includeArchived?: boolean } = {},
): Prisma.ChannelWhereInput => ({
  organizationId,
  deletedAt: null,
  dashboardId: null,
  ...(options.includeArchived ? {} : { archivedAt: null }),
  AND: [{ OR: [{ systemChannelType: null }, { systemChannelType: { not: 'client_channel' } }] }],
  OR: [
    { visibility: 'public' },
    { members: { some: { userId } } },
  ],
})
