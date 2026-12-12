// Local mode has no live UOA alert-reader authority. Use a schema-checked
// projection of this run's real persisted alert for browser-only rendering.
// Owner/team visibility and alert lifecycle remain in the Postgres API gate.
import { UserAlertRecordSchema, createApiResponseSchema } from '@nessie/schemas'
import { z } from 'zod'

export const installLocalAlertFixture = async (page, prisma, executorId) => {
  const stored = await prisma.userAlert.findFirstOrThrow({
    where: { executorId, kind: 'executor_folder_sync' }, orderBy: { createdAt: 'desc' },
  })
  const alert = UserAlertRecordSchema.parse({
    id: stored.id, kind: 'executor_folder_sync', executorId, executorFolderSync: { type: 'conflict' },
    messageId: null, rootMessageId: null, threadId: null, channelId: null, channelLabel: null,
    projectId: null, taskId: null, knowledgePageId: null, triggerId: null, boardSourceId: null,
    workflowRunId: null, callId: null, metadata: null, actorUserId: null, actorAgentId: null,
    actorDisplayName: null, readAt: null, createdAt: stored.createdAt.toISOString(),
  })
  await page.route((url) => url.pathname === '/api/v1/messaging/alerts' || url.pathname.startsWith('/api/v1/messaging/alerts/'), async (route) => {
    const path = new URL(route.request().url()).pathname
    const data = path.endsWith('/summary')
      ? { assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 }, unreadCount: 1 }
      : path.endsWith('/read') ? { read: 1, unreadCount: 0 } : [alert]
    const response = createApiResponseSchema(z.unknown()).parse({
      data, meta: { nextCursor: null, prevCursor: null, hasMore: false, total: 1 },
    })
    await route.fulfill({ json: response })
  })
}
