import { randomUUID } from 'node:crypto'
import { call } from '../navigation/lib/seed.mjs'

export const resultTitle = 'Release checklist'
export const resultUrl = 'https://example.org/checklist'
export const retiredTitle = 'Historical research result'
export const launcherLabel = 'Run this research again'

const search = {
  schemaVersion: 1, provider: 'fixture', query: 'release checks', page: 1, count: 1, hasMore: false,
  results: [{ position: 1, title: resultTitle, url: resultUrl }],
}

// Each historical payload was valid on its own. In particular, testing the
// launcher only on a removed deep_research card would never exercise it.
export async function withChatFixture(prisma, seed, run) {
  const me = await call('/api/auth/me', { token: seed.token })
  const channel = await call('/api/v1/messaging/channels', {
    token: seed.token, method: 'POST',
    body: { label: `Chat surfaces ${randomUUID().slice(0, 8)}`, scope: 'standalone', visibility: 'protected' },
  })
  let source
  try {
    const organizationId = me.context.organizationId
    source = await prisma.channel.create({ data: {
      label: 'Private release notes', slug: `release-notes-${randomUUID()}`, visibility: 'protected',
      organizationId, projectId: seed.project.id, teamId: seed.team.id,
    } })
    const threadId = channel.defaultThreadId
    const post = (content, metadata) => prisma.message.create({
      data: { threadId, role: 'assistant', content, metadata },
      select: { id: true, content: true },
    })
    const earlier = await post('Which checks are left?', {})
    const mixed = await post('The release checklist has one source.', {
      messageRef: { messageId: earlier.id },
      webSearch: search,
      uiCards: [{
        kind: 'integration', productSlug: 'deep-water', status: 'completed', title: 'Release summary',
        actions: [
          { label: 'Read release notes', type: 'link', href: 'https://example.org/notes' },
          { label: launcherLabel, type: 'open_deep_water_research_launcher', preset: { query: 'Release checks' } },
        ],
      }],
    })
    await prisma.messageBasisScope.create({ data: {
      organizationId, messageId: mixed.id, scopeType: 'channel', scopeId: source.id,
    } })
    const future = await post('A newer client can show this search.', { webSearch: search })
    const voice = await post('Voice call · 1 minute', { voiceCall: {
      voiceSessionId: randomUUID(), durationMs: 60000, turnCount: 0, transcriptAttachmentId: null, compacted: false,
    } })
    const draftId = randomUUID()
    const taskId = randomUUID()
    const historical = [
      await post('The draft was saved.', { card: { kind: 'gmail_draft', draftActionId: draftId } }),
      await post('The ticket moved.', { taskPresentation: { schemaVersion: 1, changes: ['status'], taskId } }),
      await post('The document was saved.', { documentRef: {
        title: 'Old document pointer', published: true, pageId: randomUUID(), spaceId: randomUUID(), sessionId: randomUUID(),
      } }),
      await post('The research finished.', { uiCards: [{
        kind: 'deep_research', productSlug: 'deep-water', title: retiredTitle, status: 'completed',
      }] }),
    ]
    const unavailable = await post('A ticket in this list was removed.', {
      taskListPresentation: { schemaVersion: 1, taskIds: [randomUUID()] },
    })
    const membership = { userId: me.user.id, channelId: source.id }
    await run({
      channel, threadId, earlier, mixed, future, voice, historical, unavailable, draftId, taskId,
      grant: () => prisma.channelMember.create({ data: membership }),
      revoke: () => prisma.channelMember.delete({ where: { channelId_userId: membership } }),
    })
  } finally {
    await prisma.channel.deleteMany({ where: { id: { in: source ? [source.id, channel.id] : [channel.id] } } })
  }
}
