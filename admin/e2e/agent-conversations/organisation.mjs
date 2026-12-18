import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { seedDocumentReviewThread } from './documents-fold.mjs'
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
  apiOk, browser, cleanupScope, composer, expectTopHeading, goto, issueSessionToken, pipeline, screenshots,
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
    // Give the agent real project work before checking that neither fold
    // appears in its DM. The project Tickets tab later lists these same rows.
    const { tickets, visitor } = await seedTicketThreads(prisma, fixture)
    users.push(visitor.id)
    const { ensureDocumentReviewThread } = await import('../../../worker/src/control/document-trigger-run.ts')
    const { writeTicketWorkThreadRow } = await import('../../../worker/src/control/ticket-work-run.ts')
    await seedDocumentReviewThread(prisma, fixture, { ensureDocumentReviewThread, writeTicketWorkThreadRow })
    await seedConversationArchive(prisma, fixture)
    const seeded = await seedOngoingConversations({ apiOk, fixture, ownerToken, prisma })
    const flow = {
      apiOk, browser, composer, desktop: gallery.pages.desktop, ensureBoundConversation, fixture, gallery,
      goto, issueSessionToken, openTriggerConversation, ownerToken, prisma, screenshots, seeded, tokenFor,
      setNavigationStyle: (style) => setNavigationStyle(style, ownerToken),
    }
    await exerciseOngoing(flow)
    await exerciseMoveUpdates(flow)
    await exerciseConversationTickets({
      ...flow, ticketTitles: tickets.map((ticket) => ticket.title),
      // Messages can paint before the header knows this is a project thread.
      // Wait for the record that adds Tickets before opening its section picker.
      goto: async (page, path) => {
        const threadId = path.split('/').at(-1)
        const [response] = await Promise.all([
          page.waitForResponse((reply) => reply.request().method() === 'GET'
            && new URL(reply.url()).pathname === `/api/v1/agents/threads/${threadId}/conversation`),
          goto(page, path),
        ])
        assert.equal(response.status(), 200)
        const { data } = await response.json()
        assert.deepEqual(data.source, { kind: 'project', projectId: fixture.scope.projectId })
        await expectTopHeading(page, data.title, 'the project conversation is on top')
      },
    })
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
