import {
  FinanceForecastBoundarySchema, type FinanceForecastBoundary, type FinanceForecastProtocol,
} from '@nessie/schemas'
import { digestFinanceForecastValue, requireForecast, sameForecastSet } from './protocol.js'

/** A pure comparison, not verification of a caller's claimed permission or registry receipt. */
export function readForecastBoundary(protocol: FinanceForecastProtocol, value: unknown): FinanceForecastBoundary {
  const parsed = FinanceForecastBoundarySchema.safeParse(value)
  requireForecast(parsed.success, 'invalid_boundary')
  const boundary = parsed.data
  requireForecast(digestFinanceForecastValue(protocol.scope) === digestFinanceForecastValue(boundary.scope), 'scope_mismatch')
  const authority = boundary.authority
  requireForecast(authority.status !== 'unavailable', 'authority_unavailable')
  requireForecast(authority.status === 'verified' && authority.fullTrainingScopePermitted
    && authority.trainingUseGeneration === protocol.trainingUse.generation
    && authority.trainingScopeHash === protocol.trainingUse.scopeHash, 'training_use_revoked')
  sameForecastSet(authority.sources.map(x => x.sourceId), protocol.sources.map(x => x.sourceId))
  for (const source of protocol.sources) {
    const current = authority.sources.find(x => x.sourceId === source.sourceId)!
    requireForecast(current.status !== 'unavailable', 'authority_unavailable')
    requireForecast(current.status === 'permitted', 'training_use_revoked')
    requireForecast(current.generation === source.generation && current.contractHash === source.contractHash,
      'source_generation_changed')
    requireForecast(source.targetSupport === 'opening_portfolio_net_cash_v1', 'target_unsupported')
  }
  const proof = boundary.campaign
  requireForecast(proof?.status === 'verified', 'campaign_proof_missing')
  requireForecast(proof.campaignId === protocol.campaignId && proof.holdoutId === protocol.holdoutId
    && proof.protocolHash === digestFinanceForecastValue(protocol) && proof.candidateHash === protocol.candidateHash,
  'campaign_mismatch')
  requireForecast(proof.candidatesRegistered === 1 && proof.untouchedAtRegistration, 'holdout_consumed')
  requireForecast(protocol.frozenAt <= proof.registeredAt && proof.registeredAt < proof.firstFinalLabelAccessAt
    && proof.registeredAt < proof.firstMetricAccessAt && proof.firstFinalLabelAccessAt <= boundary.checkedAt
    && proof.firstMetricAccessAt <= boundary.checkedAt, 'protocol_not_frozen_before_access')
  if (proof.mode === 'initial') {
    requireForecast(proof.labelVersion === 1 && proof.previousAssessmentHash === null
      && proof.previousLabelHash === null
      && proof.correctionEvidenceHash === null, 'label_restatement_required')
  } else {
    requireForecast(proof.labelVersion > 1 && proof.previousAssessmentHash !== null && proof.previousLabelHash !== null
      && proof.correctionEvidenceHash !== null, 'label_restatement_required')
  }
  return boundary
}
