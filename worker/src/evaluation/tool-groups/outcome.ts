import type { ToolGroupProviderFailure, ToolGroupTrialResult } from './evaluate.js'
import type { ToolGroupTrialSelector } from './manifest.js'

export type ToolGroupTransportFailure = {
  stage: 'authority' | 'model' | 'budget' | 'capabilities' | 'usage' | 'bounds' | 'journal' | 'evaluation'
  code: string
}
export type ToolGroupUsageUncertainty = { stage: 'usage'; code: string }

/** A local failure may occur before any probe exists. Never fabricate probe fields to persist it. */
export type ToolGroupTransportErrorResult = {
  selector: ToolGroupTrialSelector
  executionId: string
  stop: 'transport_error'
  transportFailure: ToolGroupTransportFailure
  usageUncertainty?: ToolGroupUsageUncertainty | null
  probeStop?: ToolGroupTrialResult['stop']
  probeProviderFailure?: ToolGroupProviderFailure | null
}

export type ToolGroupEvaluationResult = ToolGroupTransportErrorResult | (ToolGroupTrialResult & {
  transportFailure?: ToolGroupTransportFailure | null
  usageUncertainty?: ToolGroupUsageUncertainty | null
})
