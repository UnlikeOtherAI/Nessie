import { collaborationCases } from './cases/collaboration.js'
import { communicationsCases } from './cases/communications.js'
import { contentCases } from './cases/content.js'
import { dynamicCases } from './cases/dynamic.js'
import { operationsCases } from './cases/operations.js'
import type { GroupCase } from './cases/types.js'

export type { GroupCase, GroupVariant } from './cases/types.js'

/** Fictional selection cases; all operation effects must be intercepted by the runner. */
export const CASES: readonly GroupCase[] = [
  ...collaborationCases,
  ...contentCases,
  ...communicationsCases,
  ...operationsCases,
  ...dynamicCases,
]
