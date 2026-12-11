import assert from 'node:assert/strict'
import test from 'node:test'

import { TaskIdSchema } from '@nessie/executor-protocol/ids'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { z } from 'zod'

import { BoardSourceFieldTargetSchema } from '../board-sources.js'
import { TaskActivityChangeSchema, WsEventNameSchema, WsEventSchema } from '../realtime-ws.js'
import {
  COMMENT_REMOVAL_REASON,
  INLINE_ATTACHMENT_PATH,
  RemoveTaskAttachmentBodySchema,
  TASK_ATTACHMENT_REMOVE_REASON_MAX_CHARS,
  TaskAttachmentRecordSchema,
  inlineAttachmentIds,
  inlineAttachmentPath,
} from '../task-attachments.js'
import { CreateTaskCommentBodySchema, TASK_COMMENT_MAX_CHARS } from '../task-comments.js'
import {
  CreateTaskLabelBodySchema,
  LabelColorSchema,
  TaskLabelIdsSchema,
  TaskLabelRecordSchema,
  TaskLabelSummarySchema,
  normalizeLabelName,
} from '../task-labels.js'

const A = '0b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'
const B = '1c7f2d3b-4e5f-4061-9b72-8394ab5c6d7e'
const C = '2d8f3e4c-5f60-4172-8c83-94a5bc6d7e8f'

test('inlineAttachmentIds finds images and links in the inline form, in order, once each', () => {
  const markdown = [
    '# Repro',
    `![screenshot](/api/attachments/${A})`,
    `See [the log](/api/attachments/${B} "server log") and again ![](${inlineAttachmentPath(A)}).`,
    `An angle-bracket destination: ![x](</api/attachments/${C}>)`,
  ].join('\n')
  assert.deepEqual(inlineAttachmentIds(markdown), [A, B, C])
})

test('inlineAttachmentIds ignores other URLs and near misses', () => {
  const markdown = [
    '![remote](https://uploads.linear.app/abc/def.png)',
    `![relative](api/attachments/${A})`,
    `![thumb](/api/attachments/${A}/thumbnail)`,
    `![query](/api/attachments/${A}?download=1)`,
    `bare text /api/attachments/${B} is not a reference`,
    '![short](/api/attachments/1234)',
  ].join('\n')
  assert.deepEqual(inlineAttachmentIds(markdown), [])
})

test('inlineAttachmentIds skips references inside code', () => {
  const markdown = [
    '```md',
    `![in fence](/api/attachments/${A})`,
    '```',
    `Inline \`![code](/api/attachments/${B})\` stays text.`,
    `~~~`,
    `![tilde fence](/api/attachments/${B})`,
    `~~~`,
    `![real](/api/attachments/${C})`,
  ].join('\n')
  assert.deepEqual(inlineAttachmentIds(markdown), [C])
})

test('inlineAttachmentIds tolerates escaped brackets in alt text and empty input', () => {
  assert.deepEqual(inlineAttachmentIds(`![a \\] b](/api/attachments/${A})`), [A])
  assert.deepEqual(inlineAttachmentIds(''), [])
})

test('INLINE_ATTACHMENT_PATH matches exactly the path the editor inserts', () => {
  assert.equal(INLINE_ATTACHMENT_PATH.exec(inlineAttachmentPath(A))?.[1], A)
  assert.equal(INLINE_ATTACHMENT_PATH.test(`${inlineAttachmentPath(A)}/thumbnail`), false)
})

test('labels: colour is lower-case #rrggbb, names normalise, ids are a set', () => {
  assert.equal(LabelColorSchema.safeParse('#3b82f6').success, true)
  assert.equal(LabelColorSchema.safeParse('#3B82F6').success, false)
  assert.equal(LabelColorSchema.safeParse('3b82f6').success, false)
  assert.equal(normalizeLabelName('  Bug '), 'bug')
  assert.equal(CreateTaskLabelBodySchema.safeParse({ name: 'x'.repeat(61) }).success, false)
  assert.equal(CreateTaskLabelBodySchema.safeParse({ name: 'perf', tone: 'red' }).success, false)
  assert.equal(TaskLabelIdsSchema.safeParse([A, B]).success, true)
  assert.equal(TaskLabelIdsSchema.safeParse([A, A]).success, false)
})

test('a label record names its board; the summary a card carries does not', () => {
  const record = {
    id: A,
    name: 'Bug',
    color: '#ef4444',
    external: false,
    projectId: B,
    boardId: C,
    source: null,
    createdAt: '2026-09-21T12:00:00.000Z',
    updatedAt: '2026-09-21T12:00:00.000Z',
  }
  assert.equal(TaskLabelRecordSchema.safeParse(record).success, true)
  const withoutBoard: Partial<typeof record> = { ...record }
  delete withoutBoard.boardId
  assert.equal(TaskLabelRecordSchema.safeParse(withoutBoard).success, false)
  assert.equal(TaskLabelRecordSchema.safeParse({ ...record, boardId: 'dev' }).success, false)
  assert.deepEqual(Object.keys(TaskLabelSummarySchema.shape).sort(), ['color', 'external', 'id', 'name'])
})

const attachmentRow = {
  id: A,
  taskId: B,
  commentId: null,
  filename: 'log.txt',
  mime: 'text/plain',
  kind: 'file',
  sizeBytes: '12',
  width: null,
  height: null,
  hasThumbnail: false,
  uploaderUserId: C,
  downloadPath: `/api/attachments/${A}`,
  thumbnailPath: null,
  inline: false,
  external: null,
  createdAt: '2026-09-21T12:00:00.000Z',
}

test('an attachment record always says whether it was removed, and by whom', () => {
  assert.equal(TaskAttachmentRecordSchema.safeParse(attachmentRow).success, false, 'removed is required')
  assert.equal(TaskAttachmentRecordSchema.safeParse({ ...attachmentRow, removed: null }).success, true)
  const removed = { at: '2026-09-21T13:00:00.000Z', byUserId: C, byAgentId: null, reason: 'Superseded by v2' }
  assert.equal(TaskAttachmentRecordSchema.safeParse({ ...attachmentRow, removed }).success, true)
  // An unattended agent run records the agent alone.
  assert.equal(
    TaskAttachmentRecordSchema.safeParse({
      ...attachmentRow,
      removed: { ...removed, byUserId: null, byAgentId: B, reason: null },
    }).success,
    true,
  )
  assert.equal(
    TaskAttachmentRecordSchema.safeParse({
      ...attachmentRow,
      removed: { ...removed, reason: 'x'.repeat(TASK_ATTACHMENT_REMOVE_REASON_MAX_CHARS + 1) },
    }).success,
    false,
  )
  assert.equal(
    TaskAttachmentRecordSchema.safeParse({ ...attachmentRow, removed: { ...removed, byAgentId: undefined } })
      .success,
    false,
    'the agent slot is an explicit null, never absent',
  )
})

test('a removal body is strict, its reason optional, trimmed and bounded', () => {
  assert.deepEqual(RemoveTaskAttachmentBodySchema.parse({}), {})
  assert.deepEqual(RemoveTaskAttachmentBodySchema.parse({ reason: '  wrong file  ' }), { reason: 'wrong file' })
  assert.equal(RemoveTaskAttachmentBodySchema.safeParse({ reason: 'x'.repeat(500) }).success, true)
  assert.equal(RemoveTaskAttachmentBodySchema.safeParse({ reason: 'x'.repeat(501) }).success, false)
  // Surrounding whitespace does not count against the bound.
  assert.equal(RemoveTaskAttachmentBodySchema.safeParse({ reason: `${'x'.repeat(500)}   ` }).success, true)
  assert.equal(RemoveTaskAttachmentBodySchema.safeParse({ reason: 'ok', removedBy: C }).success, false)
  assert.equal(RemoveTaskAttachmentBodySchema.safeParse({ reason: null }).success, false)
  assert.equal(COMMENT_REMOVAL_REASON, 'Removed with the comment.')
})

test('comment bodies are bounded and strict', () => {
  assert.equal(CreateTaskCommentBodySchema.safeParse({ body: '' }).success, false)
  assert.equal(
    CreateTaskCommentBodySchema.safeParse({ body: 'x'.repeat(TASK_COMMENT_MAX_CHARS + 1) }).success,
    false,
  )
  assert.equal(CreateTaskCommentBodySchema.safeParse({ body: 'ok', attachmentIds: [A] }).success, true)
  assert.equal(CreateTaskCommentBodySchema.safeParse({ body: 'ok', authorUserId: A }).success, false)
})

test('native:labels is a board-source field target', () => {
  assert.equal(BoardSourceFieldTargetSchema.safeParse('native:labels').success, true)
})

const activityFrame = (data: Record<string, unknown>) => ({
  type: 'event',
  event: 'task.activity',
  data,
  ts: '2026-09-21T12:00:00.000Z',
})

test('task.activity rides the unchanged event envelope, content-free', () => {
  assert.equal(WsEventNameSchema.safeParse('task.activity').success, true)
  const message = activityFrame({ taskId: A, projectId: B })
  assert.deepEqual(WsEventSchema.parse(message), message)
  assert.equal(WsEventSchema.safeParse(activityFrame({ taskId: A })).success, false)
})

test('task.activity names the parts of the ticket that changed, and never what was written', () => {
  const message = activityFrame({ taskId: A, projectId: B, changes: ['comments', 'files'] })
  assert.deepEqual(WsEventSchema.parse(message), message)
  // At least one part, and only the five there are.
  assert.equal(WsEventSchema.safeParse(activityFrame({ taskId: A, projectId: B, changes: [] })).success, false)
  assert.equal(WsEventSchema.safeParse(activityFrame({ taskId: A, projectId: B, changes: ['title'] })).success, false)
  assert.deepEqual(TaskActivityChangeSchema.options, ['comments', 'files', 'checklist', 'documents', 'grouping'])
})

test('a reader or writer on the previous build still takes a task.activity frame', () => {
  const withChanges = activityFrame({ taskId: A, projectId: B, changes: ['comments'] })
  // The previous build's envelope: it has no `changes`, so it drops the key and keeps the frame —
  // and so refreshes everything, as it did before the key existed. This is what makes the new key
  // inert for a blue-green swap (docs/standards/horizontal-scaling/overview.md).
  const previousBuildReader = z.object({
    type: z.literal('event'),
    event: z.literal('task.activity'),
    data: z.object({ taskId: TaskIdSchema, projectId: z.string().uuid() }),
    ts: TimestampSchema,
  })
  const read = previousBuildReader.parse(withChanges)
  assert.deepEqual(read.data, { taskId: A, projectId: B })
  // A writer on the previous build publishes no key; the current reader takes that too.
  assert.deepEqual(WsEventSchema.parse(activityFrame({ taskId: A, projectId: B })).data, { taskId: A, projectId: B })
})
