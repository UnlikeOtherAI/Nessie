import test from 'node:test'

import {
  DevEnvironmentsResponseSchema, DevMachinesResponseSchema, DevPlacementViewSchema, DevSessionLogSchema,
  DevWorkDetailSchema, DevWorkListSchema,
} from '@nessie/schemas'
import { z } from 'zod'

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
