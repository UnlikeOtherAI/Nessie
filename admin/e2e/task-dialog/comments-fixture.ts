import type { TaskAttachmentRecord, TaskCommentRecord } from '@nessie/schemas'

export const createFixtureComment = (
  taskId: TaskCommentRecord['taskId'], at: string, n: number,
  author: TaskCommentRecord['author'], body: string, extra: Partial<TaskCommentRecord> = {},
) => ({
  attachments: [],
  author,
  body,
  createdAt: `2026-09-20T1${n}:00:00.000Z`,
  editedAt: null,
  external: null,
  id: `60000000-0000-4000-8000-00000000000${n}`,
  taskId,
  updatedAt: at,
  viewerCanDelete: false,
  viewerCanEdit: false,
  ...extra,
}) as TaskCommentRecord

/** Comment scenarios use the real renderer; only the transport records are synthetic. */
export const createFixtureComments = (input: {
  taskId: TaskCommentRecord['taskId']; sourceId: string; agentId: Extract<TaskCommentRecord['author'],
    { kind: 'agent' }>['agentId']; userId: Extract<TaskCommentRecord['author'], { kind: 'user' }>['userId']
  at: string; imageId: string; pdfId: string; linkId: string; scenario: string; mirrored: boolean
  attachment: (id: string, filename: string, mime: string, extra: Partial<TaskAttachmentRecord>) => TaskAttachmentRecord
}): TaskCommentRecord[] => {
  const comment = (n: number, author: TaskCommentRecord['author'], body: string, extra: Partial<TaskCommentRecord> = {}) =>
    createFixtureComment(input.taskId, input.at, n, author, body, extra)

  const comments: TaskCommentRecord[] = [
    comment(1, { displayName: 'Petr Linear', externalUserId: 'lin-user-1', kind: 'external', provider: 'linear' },
      'Reproduced on staging. The cart API returns in 200 ms, so it is the render.', {
        external: { externalId: 'c-1', provider: 'linear', sourceId: input.sourceId,
          url: 'https://linear.app/acme/issue/ENG-142#comment-1' },
      }),
    comment(2, { kind: 'agent', agentId: input.agentId },
      'I profiled the checkout: `CartLine` re-renders **60×** per keystroke. Memoising it should fix most of it.'),
    comment(3, { kind: 'user', userId: input.userId }, 'Thanks — I will take the memoisation.', {
      editedAt: '2026-09-20T13:05:00.000Z',
      external: input.mirrored ? { externalId: 'c-3', provider: 'linear', sourceId: input.sourceId, url: null } : null,
      viewerCanDelete: input.scenario !== 'viewer',
      viewerCanEdit: input.scenario !== 'viewer',
    }),
  ]
  if (input.scenario === 'details') {
    comments[2] = { ...comments[2]!, external: null }
  }
  if (input.scenario === 'viewer-back') {
    // Exercise the shared preview/download surface with task-owned file paths,
    // plus a provider link, from the comment row itself.
    comments[1] = {
      ...comments[1]!,
      attachments: [
        input.attachment(input.imageId, 'render-trace.png', 'image/png', {
          commentId: comments[1]!.id, hasThumbnail: true, height: 180, sizeBytes: '65536',
          thumbnailPath: `/api/attachments/${input.imageId}/thumbnail`, width: 320,
        }),
        input.attachment(input.pdfId, 'performance-profile.pdf', 'application/pdf', {
          commentId: comments[1]!.id, sizeBytes: '96256',
        }),
        input.attachment(input.linkId, 'Linear reference.txt', 'text/plain', {
          commentId: comments[1]!.id,
          downloadPath: 'https://linear.app/acme/issue/ENG-142',
          external: { sourceId: input.sourceId, provider: 'linear',
            externalUrl: 'https://linear.app/acme/issue/ENG-142', title: 'ENG-142', status: 'link' },
        }),
      ],
    }
  }

  return comments
}
