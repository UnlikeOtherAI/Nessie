import type { PrismaClient } from '@prisma/client'
import { announcementAudienceProjectSelect } from './announcement-audience.js'

/** The room, people and agent bindings used by posting, mentions and live steering. */
export const readMessageDestination = (prisma: PrismaClient, threadId: string) =>
  prisma.thread.findUnique({
    where: { id: threadId },
    select: {
      channel: {
        select: {
          agentBindings: {
            include: {
              agent: {
                select: {
                  agentKind: true,
                  id: true,
                  name: true,
                  role: true,
                  systemPrompt: true,
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
          members: {
            select: {
              user: { select: { id: true, displayName: true } },
            },
          },
          id: true,
          organizationId: true,
          teamId: true,
          organization: { select: { externalOrgId: true } },
          team: { select: { externalTeamId: true, organizationWide: true } },
          project: announcementAudienceProjectSelect,
          adminOnlyPosting: true,
          mandatoryAnnouncements: true,
          systemChannelType: true,
          type: true,
          visibility: true,
        },
      },
      // The conversation this send may name: `agentId` says whether the thread
      // is a conversation with an agent at all, `title` whether it still
      // carries the placeholder one.
      agentId: true,
      title: true,
    },
  })
