import type { FinanceSession } from './finance-records'
import { financeRoutePresentations, financeTaskHome, financeTaskRoutes } from './finance-task-routes'

/** Presentation context only. Financial fields remain in their existing typed domain. */
export type FinanceTaskOrigin = {
  screenId: string; receiptId?: string; reportSourceId?: string; page?: number; pageSize?: number
  retailAccountId?: string; retailReceiptId?: string
  movementId?: string; scheduleId?: string; sourceId?: string; sourcePage?: number; invoiceId?: string
  triggerId?: string; epoch: number; generation: string
}

export const readFinanceTaskOrigin = (state: unknown, epoch: number,
  generation: string): FinanceTaskOrigin | undefined => {
  if (!state || typeof state !== 'object' || !('financeTaskOrigin' in state)) return undefined
  const value = state.financeTaskOrigin
  if (!value || typeof value !== 'object') return undefined
  const origin = value as Partial<FinanceTaskOrigin>
  if (origin.epoch !== epoch || origin.generation !== generation || typeof origin.screenId !== 'string'
    || financeRoutePresentations[origin.screenId]?.kind !== 'page') return undefined
  if (origin.invoiceId !== undefined && typeof origin.invoiceId !== 'string') return undefined
  if (origin.receiptId !== undefined && typeof origin.receiptId !== 'string') return undefined
  if (origin.reportSourceId !== undefined && typeof origin.reportSourceId !== 'string') return undefined
  if (origin.retailAccountId !== undefined && typeof origin.retailAccountId !== 'string') return undefined
  if (origin.retailReceiptId !== undefined && typeof origin.retailReceiptId !== 'string') return undefined
  if (origin.movementId !== undefined && typeof origin.movementId !== 'string') return undefined
  if (origin.scheduleId !== undefined && typeof origin.scheduleId !== 'string') return undefined
  if (origin.sourceId !== undefined && typeof origin.sourceId !== 'string') return undefined
  if (origin.triggerId !== undefined && typeof origin.triggerId !== 'string') return undefined
  if ([origin.page, origin.pageSize, origin.sourcePage]
    .some(n => n !== undefined && (!Number.isInteger(n) || n < 0 || n > 1000000))) {
    return undefined
  }
  return origin as FinanceTaskOrigin
}

export const financeTaskBackground = (screenId: string, session: FinanceSession,
  generation: string, state: unknown): FinanceTaskOrigin =>
  readFinanceTaskOrigin(state, session.epoch, generation)
    ?? { screenId: financeTaskHome(screenId), epoch: session.epoch, generation }

export const financeTaskRouteState = (destination: string, origin: FinanceTaskOrigin) =>
  financeTaskRoutes[destination.split('?')[0]!] ? { financeTaskOrigin: origin } : undefined
