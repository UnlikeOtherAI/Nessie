import type { TaskAttachmentRecord, TaskRecord } from '@nessie/schemas'
import { applyOverflowFixture } from './overflow-fixture'

export const IMAGE_ID = '40000000-0000-4000-8000-000000000001'
const PDF_ID = '40000000-0000-4000-8000-000000000002'
const LINK_ID = '40000000-0000-4000-8000-000000000003'
const FAILED_ID = '40000000-0000-4000-8000-000000000004'
const REMOVED_ID = '40000000-0000-4000-8000-000000000005'
export const COMMENT_IMAGE_ID = '40000000-0000-4000-8000-000000000006'
export type RemoverId = NonNullable<NonNullable<TaskAttachmentRecord['removed']>['byUserId']>

export const createFixtureAttachments = ({ task, at, personId, sourceId, colleagueId, mirrored, params }: {
  task: TaskRecord; at: string; personId: NonNullable<TaskRecord['assigneeUserId']>; sourceId: string
  colleagueId: string; mirrored: boolean; params: URLSearchParams
}) => {
  const attachment = (
    id: string,
    filename: string,
    mime: string,
    extra: Partial<TaskAttachmentRecord> = {},
  ): TaskAttachmentRecord => ({
    commentId: null,
    createdAt: at,
    downloadPath: `/api/attachments/${id}`,
    external: null,
    filename,
    hasThumbnail: false,
    height: null,
    id,
    inline: false,
    kind: mime.startsWith('image/') ? 'image' : 'file',
    mime,
    removed: null,
    sizeBytes: '48213',
    taskId: task.id,
    thumbnailPath: null,
    uploaderUserId: personId,
    width: null,
    ...extra,
  })

  let attachments: TaskAttachmentRecord[] = [
    attachment(IMAGE_ID, 'profile.png', 'image/png', {
      hasThumbnail: true, height: 180, inline: true, sizeBytes: '184320',
      thumbnailPath: `/api/attachments/${IMAGE_ID}/thumbnail`, width: 320,
    }),
    attachment(LINK_ID, 'Design spec', 'text/uri-list', {
      downloadPath: 'https://www.figma.com/file/abc/checkout',
      external: {
        externalUrl: 'https://www.figma.com/file/abc/checkout', provider: 'linear', sourceId,
        status: 'link', title: 'Checkout redesign — Figma',
      },
      sizeBytes: '0', uploaderUserId: null,
    }),
    attachment(FAILED_ID, 'trace.har', 'application/json', {
      downloadPath: 'https://uploads.linear.app/abc/trace.har',
      external: {
        externalUrl: 'https://uploads.linear.app/abc/trace.har', provider: 'linear', sourceId,
        status: 'failed', title: 'trace.har',
      },
      sizeBytes: '0', uploaderUserId: null,
    }),
  ]
  if (!mirrored) attachments = [attachments[0]!, attachment(PDF_ID, 'requirements.pdf', 'application/pdf')]
  applyOverflowFixture(task, attachments, params.get('overflow') === '1', params.get('unsafeIssue'))
  // A file a colleague marked removed two hours ago, with a reason: still here,
  // still downloadable, and not counted on the card.
  attachments = [
    ...attachments,
    attachment(REMOVED_ID, 'checkout-v1.pdf', 'application/pdf', {
      createdAt: '2026-09-19T15:00:00.000Z',
      removed: {
        at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        byAgentId: null,
        byUserId: colleagueId as RemoverId,
        reason: 'Superseded by v2',
      },
      sizeBytes: '96256',
    }),
  ]
  return { attachment, attachments }
}
