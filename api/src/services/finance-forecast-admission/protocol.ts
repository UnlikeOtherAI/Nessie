import { createHash } from 'node:crypto'
import { stableStringify } from '@nessie/db'
import {
  FinanceForecastProtocolSchema, type FinanceForecastProtocol, type FinanceForecastWithholdReason,
} from '@nessie/schemas'

export class FinanceForecastAdmissionError extends Error {
  constructor(readonly code: FinanceForecastWithholdReason) { super(code); this.name = 'FinanceForecastAdmissionError' }
}
export function requireForecast(value: unknown, code: FinanceForecastWithholdReason): asserts value {
  if (!value) throw new FinanceForecastAdmissionError(code)
}
/** Parsed JSON manifests only. Reuses audit-chain canonical JSON; array order remains significant. */
export function digestFinanceForecastValue(value: unknown): string {
  return 'sha256:' + createHash('sha256').update(stableStringify(value)).digest('hex')
}
export function uniqueForecast(values: string[], code: FinanceForecastWithholdReason = 'manifest_mismatch'): void {
  requireForecast(new Set(values).size === values.length, code)
}
export function sameForecastSet(left: string[], right: string[]): void {
  uniqueForecast(left); uniqueForecast(right)
  const values = new Set(right)
  requireForecast(left.length === right.length && left.every(value => values.has(value)), 'manifest_mismatch')
}
function freezeTree(value: unknown): void {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child)
    Object.freeze(value)
  }
}
export function forecastCellKey(cell: { currency: string; horizon: string }): string {
  return cell.currency + ':' + cell.horizon
}
export function forecastRowKey(row: { origin: string; invoiceId: string }): string {
  return stableStringify([row.origin, row.invoiceId])
}
/** Parses, checks temporal design and recursively freezes a detached copy before labels/metrics may be read. */
export function freezeFinanceForecastProtocol(value: unknown): Readonly<FinanceForecastProtocol> {
  const parsed = FinanceForecastProtocolSchema.safeParse(value)
  requireForecast(parsed.success, 'invalid_protocol')
  const protocol = parsed.data
  uniqueForecast(protocol.sources.map(x => x.sourceId), 'invalid_protocol')
  uniqueForecast(protocol.features.map(x => x.id), 'invalid_protocol')
  uniqueForecast(protocol.cohorts.map(x => x.id), 'invalid_protocol')
  uniqueForecast(protocol.cells.map(forecastCellKey), 'invalid_protocol')
  const { train, validation, holdout } = protocol.partitions
  requireForecast(train.end <= validation.start && validation.end <= holdout.start
    && train.end <= protocol.frozenAt, 'invalid_protocol')
  for (const cell of protocol.cells) {
    uniqueForecast(cell.origins, 'invalid_protocol')
    for (const [index, origin] of cell.origins.entries()) {
      requireForecast(origin >= holdout.start && origin < holdout.end, 'invalid_protocol')
      if (index > 0) requireForecast(Date.parse(origin) - Date.parse(cell.origins[index - 1]!)
        === 168 * 3600000, 'invalid_protocol')
    }
  }
  freezeTree(protocol)
  return protocol
}
