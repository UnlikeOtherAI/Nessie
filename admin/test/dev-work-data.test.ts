import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DevEnvironmentsResponseSchema, DevMachinesResponseSchema, DevPlacementViewSchema, DevSessionLogSchema,
  DevWorkDetailSchema, DevWorkListSchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { createDevWorkAnswers } from '../e2e/dev/work-answers.js'

import {
  devDoneWork, devEmptyWork, devEnvironments, devMachines, devOpenWork, devPlacementViews, devSessionLogs,
  devWorkDetails,
} from '../e2e/dev/work-data.js'

const parse = <T>(schema: z.ZodType<T>, value: unknown, label: string): T => {
  const result = schema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]!
    const path = issue.path.length > 0 ? `.${issue.path.join('.')}` : ''
    throw new Error(`${label}${path}: ${issue.message}`)
  }
  return result.data
}

test('every Dev browser fixture satisfies its response schema', () => {
  parse(DevMachinesResponseSchema, devMachines, 'devMachines')
  parse(DevWorkListSchema, devOpenWork, 'devOpenWork')
  parse(DevWorkListSchema, devDoneWork, 'devDoneWork')
  parse(DevWorkListSchema, devEmptyWork, 'devEmptyWork')
  parse(DevEnvironmentsResponseSchema, devEnvironments, 'devEnvironments')

  for (const [taskId, detail] of Object.entries(devWorkDetails)) {
    parse(DevWorkDetailSchema, detail, `devWorkDetails.${taskId}`)
  }
  for (const [sessionId, log] of Object.entries(devSessionLogs)) {
    parse(DevSessionLogSchema, log, `devSessionLogs.${sessionId}`)
  }
  for (const [taskId, placement] of Object.entries(devPlacementViews)) {
    parse(DevPlacementViewSchema, placement, `devPlacementViews.${taskId}`)
  }
})

const answers = () => createDevWorkAnswers({ empty: () => false, machines: () => devMachines.machines, noT3: false })
const base = '/api/v1/executors/dev'

test('each listed Work and Done ticket opens its own detail, placement and T3 logs', () => {
  const read = answers()
  for (const view of ['open', 'done']) {
    const { data } = z.object({ data: DevWorkListSchema }).parse(read(`${base}/work?view=${view}`))
    assert.ok(data.items.length > 0)
    for (const item of data.items) {
      const { data: detail } = z.object({ data: DevWorkDetailSchema }).parse(read(`${base}/work/${item.taskId}`))
      assert.equal(detail.taskId, item.taskId)
      assert.equal(detail.stage, item.stage)
      assert.equal(detail.ticketPath, `/projects/${item.project.id}/board?task=${item.taskId}`)
      assert.deepEqual(detail.sessions, item.sessions)
      assert.deepEqual(read(`${base}/placement/${item.taskId}`), { data: devPlacementViews[item.taskId] })
      for (const session of detail.sessions) {
        if (session.source !== 't3') continue
        const response = read(`${base}/sessions/${encodeURIComponent(session.id)}/log`)
        const { data: log } = z.object({ data: DevSessionLogSchema }).parse(response)
        assert.deepEqual(log.session, session)
      }
    }
  }
  assert.equal((read(`${base}/work/missing`) as Response).status, 404)
  assert.equal((read(`${base}/placement/missing`) as Response).status, 404)
})

test('moving a ticket cannot change another ticket’s machine selection', () => {
  const answer = answers()
  const [first, second] = devOpenWork.items
  assert.ok(first && second)
  const selection = { platform: 'windows', pinnedMachineId: null }
  const update = answer(`${base}/placement/${first.taskId}`, { method: 'PUT', body: JSON.stringify(selection) })
  assert.deepEqual(update, { data: { ...devPlacementViews[first.taskId], placement: selection } })
  assert.deepEqual(answer(`${base}/placement/${second.taskId}`), { data: devPlacementViews[second.taskId] })
})
