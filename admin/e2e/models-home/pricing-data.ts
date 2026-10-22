import type { ModelCustomerPrice } from '@nessie/schemas'
import type { CatalogueRow } from '../../src/components/features/inference-models/home/models-home-model'

/** Synthetic UOA outputs. Browser proof never claims a live tariff or provider request. */
export const pricedRow = (row: CatalogueRow, state: string | null): CatalogueRow => {
  if (state === 'loading') return { ...row, pricingState: 'loading' }
  if (state === 'error') return { ...row, pricingState: 'unavailable' }
  const reason = ['missing', 'currency', 'non_token', 'dynamic', 'invalid'].includes(state ?? '')
    ? state as ModelCustomerPrice['reason'] : null
  const pricing: ModelCustomerPrice = { provider: row.provider, model: row.model,
    status: reason ? 'unavailable' : 'available', reason,
    input: reason ? null : '65', output: reason ? null : '520', cached_input: reason ? null : '6.5',
    updated_at: '2026-10-22T12:00:00.000Z', dimensions: [] }
  if (state === 'peak') {
    pricing.dimensions = (['offpeak', 'peak'] as const).flatMap((band) =>
      (['input', 'output'] as const).map((direction) => ({
      label: `${band} ${direction}`, direction, unit: 'tokens',
      credits: direction === 'input' ? band === 'peak' ? '130' : '65' : band === 'peak' ? '1040' : '520',
      time_band: band, endpoint: null, service_tier: null, region: null, context_min: null, context_max: null,
      requires_provider_receipt: false, evidence_expires_at: '2099-01-01T00:00:00.000Z',
    })))
  }
  return { ...row, pricing }
}
