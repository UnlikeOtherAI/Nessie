import { useEffect, useRef } from 'react'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { discardCashTask, returnedFromCashTask } from './cash-handoff'
import { updateFinanceMock } from './mock-store'
import type { FinanceSession } from './finance-records'

/** The shared navigation layer also reveals a retained owner after browser/native Back. */
export const useCashTaskRetirement = (screen: string, session: FinanceSession, active = true): void => {
  const layerCovered = useOverlayLayerCovered(), covered = layerCovered || !active
  const mounted = useRef(false), previousCovered = useRef(covered)
  const task = session.records.receipts.movementTask
  const returned = returnedFromCashTask(session, screen)
  useEffect(() => {
    const arrived = !mounted.current || previousCovered.current && !covered
    mounted.current = true
    previousCovered.current = covered
    if (arrived && !covered && task && returned) updateFinanceMock(current =>
      current.records.receipts.movementTask === task
        ? discardCashTask(current) : current)
  }, [covered, screen, task, returned])
}
