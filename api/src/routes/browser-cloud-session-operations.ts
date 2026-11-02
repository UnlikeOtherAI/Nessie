import type { PrismaClient } from '@prisma/client'

import { browserTeamForChannel } from '@nessie/browser-cloud'
import {
  BROWSER_HOMEPAGE_SETTING_KEY,
  resolveBrowserHomepage,
  type UoaSessionIdentity, type AuthorizedActionContext,
} from '@nessie/schemas'
import { resolveScopedSetting } from '@nessie/runtime'

import { findThreadForUser } from '../services/message-read-state.js'
/** Resolves server-owned browser settings for the guarded canvas. */
export const createBrowserSessionOperations = (
  prisma: PrismaClient,
) => ({
  async homepageFor(input: {
    organizationId: string
    teamId: string
    threadId: string
    userId: string
    sourceActor?: AuthorizedActionContext
    uoaIdentity?: UoaSessionIdentity
  }): Promise<string> {
    const thread = await findThreadForUser(
      prisma,
      input.threadId,
      input.userId,
      input.organizationId,
      input.teamId,
      input.uoaIdentity, undefined, input.sourceActor,
    )
    // The conversation's team, resolved like the sessions' own — never the
    // channel's `teamId`, which in an assistant home is a hidden system team.
    const teamId = thread
      ? await browserTeamForChannel(prisma, {
        channelId: thread.channel.id,
        organizationId: input.organizationId,
      })
      : null
    const resolved = await resolveScopedSetting(
      prisma,
      {
        organizationId: input.organizationId,
        teamId,
        userId: input.userId,
      },
      BROWSER_HOMEPAGE_SETTING_KEY,
    )
    return resolveBrowserHomepage(resolved.value)
  },
})

export type BrowserSessionOperations = ReturnType<typeof createBrowserSessionOperations>
