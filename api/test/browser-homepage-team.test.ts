import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { createBrowserSessionOperations } from '../src/routes/browser-cloud-session-operations.js'

/**
 * A browser's start page is a scoped setting, read for the conversation's
 * team as the sessions resolve it (`browserTeamForChannel`). In an assistant
 * home the channel's own `teamId` is a hidden system team, which holds no
 * setting: reading it skipped the selected team's start page.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const HOME = '22222222-2222-4222-8222-222222222222'
const SYSTEM_TEAM = '33333333-3333-4333-8333-333333333333'
const SELECTED_TEAM = '44444444-4444-4444-8444-444444444444'
const USER = '55555555-5555-4555-8555-555555555555'
const THREAD = '66666666-6666-4666-8666-666666666666'
const START_PAGE = 'https://intranet.example.com/'

type SettingClause = { scope: string; teamId?: string }

test('an assistant home opens on the selected team’s start page, not the system team’s', async () => {
  const teamsAsked: Array<string | undefined> = []
  const prisma = {
    thread: {
      findFirst: async () => ({
        id: THREAD,
        channel: { id: HOME, organizationId: ORG, type: 'dm', visibility: 'private', systemChannelType: 'personal_assistant' },
      }),
    },
    channel: {
      // The home sits under the organisation's shared root, whose project has
      // no owning team; the channel row itself names the hidden system team.
      findFirst: async () => ({ project: { teamId: null } }),
      findUnique: async () => ({ teamId: SYSTEM_TEAM }),
    },
    // Only the selected team has set a start page.
    scopedSetting: {
      findMany: async ({ where }: { where: { OR: SettingClause[] } }) => {
        const team = where.OR.find((clause) => clause.scope === 'team')
        teamsAsked.push(team?.teamId)
        return team?.teamId === SELECTED_TEAM
          ? [{ key: 'browser.homepage', scope: 'team', value: START_PAGE, locked: false, updatedAt: new Date() }]
          : []
      },
    },
  } as unknown as PrismaClient

  const homepage = await createBrowserSessionOperations(prisma).homepageFor({
    organizationId: ORG,
    teamId: SELECTED_TEAM,
    threadId: THREAD,
    userId: USER,
  })

  assert.deepEqual(teamsAsked, [SELECTED_TEAM])
  assert.equal(homepage, START_PAGE)
})
