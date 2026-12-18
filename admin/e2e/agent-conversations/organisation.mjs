import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { saveFailureEvidence } from './failure-evidence.mjs'
import { seedFixture, seedTicketThreads, tokenFor } from './fixture.mjs'
import { seedConversationArchive } from './home-column.mjs'
import {
  exerciseConversationTickets, exerciseMemberTriggersTab, exerciseMoveUpdates, exerciseOngoing,
  exerciseTriggerTarget, seedOngoingConversations,
} from './ongoing-and-move.mjs'
import { openGallery } from './viewports.mjs'

// Keep this history independent of the other conversation cases. In particular,
// the exact Ongoing order and the Chats page boundary must come from this seed.
export const exerciseOrganisation = async ({
  apiOk, browser, cleanupScope, composer, goto, issueSessionToken, pipeline, screenshots,
  seedScope, setNavigationStyle,
}) => {
  const { ensureBoundConversation, openTriggerConversation } =
    await import('../../../packages/team-admin/src/agent-source-conversation.ts')
  const { prisma } = pipeline
  const fixture = await seedFixture(pipeline, seedScope, async () => null)
  const ownerToken = await tokenFor(issueSessionToken, fixture.owner, fixture.scope)
  const gallery = await openGallery(browser, { screenshots, token: ownerToken })
  const users = [fixture.outsider.id]
  try {
    await seedConversationArchive(prisma, fixture)
    const seeded = await seedOngoingConversations({ apiOk, fixture, ownerToken, prisma })
    const flow = {
      apiOk, browser, composer, desktop: gallery.pages.desktop, ensureBoundConversation, fixture, gallery,
      goto, issueSessionToken, openTriggerConversation, ownerToken, prisma, screenshots, seeded, tokenFor,
      setNavigationStyle: (style) => setNavigationStyle(style, ownerToken),
    }
    await exerciseOngoing(flow)
    await exerciseMoveUpdates(flow)
    const { tickets, visitor } = await seedTicketThreads(prisma, fixture)
    users.push(visitor.id)
    await exerciseConversationTickets({ ...flow, ticketTitles: tickets.map((ticket) => ticket.title) })
    await exerciseTriggerTarget(flow)
    await exerciseMemberTriggersTab(flow)
  } catch (error) {
    const directory = resolve(screenshots, 'organisation')
    await mkdir(directory, { recursive: true })
    await saveFailureEvidence({ error, pages: gallery.pages, screenshots: directory })
    throw error
  } finally {
    await gallery.close()
    // The shell saves the device time zone on first visit. The organisation
    // owns these settings and must release them before their users can go.
    await cleanupScope(prisma, pipeline.pool, fixture.scope, [])
    await prisma.user.deleteMany({ where: { id: { in: users } } })
  }
}
