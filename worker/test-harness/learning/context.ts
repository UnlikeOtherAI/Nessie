// What every harness phase shares. Built once by `harness.ts` after the model
// environment is in place (worker modules read `loadConfig()` at import).
import type { createPgPool } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import type { MockModel } from './mock-model.js'
import type { WorldRegistry } from './world-connector.js'

export type HarnessMode = 'mock' | 'live'

export type HarnessContext = {
  retentionTraces?: Array<Record<string, unknown>>
  /** Fixture-only writer settings and answers; never credentials or product telemetry. */
  acquisitionTraces?: Array<{ key: string; status: string; output: string | null; sourceRunId?: string
    requestedParameters?: { model: string | null; provider: string | null; temperature: number | null
      reasoningEffort: string | null; maxOutputTokens: number | null; responseFormat: string | null } }>
  contextWindowTokens?: number
  writerMaxCompletionTokens?: number
  lexicalOnly: boolean
  mode: HarnessMode
  prisma: PrismaClient
  pool: ReturnType<typeof createPgPool>
  /** The pipeline's own dependency bundle plus the world's transport seam. */
  deps: ExecutionDependencies
  worlds: WorldRegistry
  /** The scripted model; absent in a live evaluation, where held-out runs use the real route. */
  model: MockModel | null
}
