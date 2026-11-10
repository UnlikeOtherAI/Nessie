import type { ModelCustomerPrice } from '@nessie/schemas'

type Priced<Row> = Row & { pricing?: ModelCustomerPrice; pricingState?: 'loading' | 'unavailable' }

/** Synthetic UOA outputs. Browser proof never claims a live tariff or provider request. */
export const pricedRow = <Row extends { model: string; provider: string }>(
  row: Row,
  state: string | null,
): Priced<Row> => {
  if (state === 'loading') return { ...row, pricingState: 'loading' }
  if (state === 'error') return { ...row, pricingState: 'unavailable' }
  const reason = ['missing', 'currency', 'non_token', 'dynamic', 'invalid'].includes(state ?? '')
    ? state as ModelCustomerPrice['reason'] : null
  const pricing: ModelCustomerPrice = { provider: row.provider, model: row.model,
    status: reason ? 'unavailable' : 'available', reason,
    input: reason ? null : '65', output: reason ? null : '520', cached_input: reason ? null : '6.5',
    updated_at: '2026-10-22T12:00:00.000Z', dimensions: [] }
  if (state === 'partial') { pricing.output = null; pricing.cached_input = null }
  if (state === 'free') { pricing.input = '0'; pricing.output = '0'; pricing.cached_input = null }
  if (state === 'peak' || state === 'expired') {
    pricing.dimensions = (['offpeak', 'peak'] as const).flatMap((band) =>
      (['input', 'output'] as const).map((direction) => ({
      label: `${band} ${direction}`, direction, unit: 'tokens',
      credits: direction === 'input' ? band === 'peak' ? '130' : '65' : band === 'peak' ? '1040' : '520',
      time_band: band, endpoint: null, service_tier: null, region: null, context_min: null, context_max: null,
      requires_provider_receipt: false,
      evidence_expires_at: state === 'expired' ? '2000-01-01T00:00:00.000Z' : '2099-01-01T00:00:00.000Z',
    })))
  }
  if (state === 'conditions') pricing.dimensions = [{
    label: 'Long-context input', direction: 'input', unit: 'tokens', credits: '130', time_band: null,
    endpoint: 'chat/completions', service_tier: 'priority', region: 'EU', context_min: 128000, context_max: 256000,
    requires_provider_receipt: true, evidence_expires_at: null,
  }, { label: 'Image request', direction: 'unit', unit: 'images', credits: null, time_band: null,
    endpoint: 'images', service_tier: null, region: null, context_min: null, context_max: null,
    requires_provider_receipt: false, evidence_expires_at: null }]
  return { ...row, pricing }
}
