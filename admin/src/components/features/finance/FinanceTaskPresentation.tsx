import { useLayoutEffect, type ReactNode } from 'react'
import { useLocation, type NavigateOptions } from 'react-router-dom'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { whenStackSettled } from '../../../navigation/transition-state'
import { readTeamContentContext } from '../../../lib/team-content-context'
import { useFinanceMock } from './mock-store'
import { financeTaskHome, financeTaskRoutes, type FinanceTaskRoute } from './finance-task-routes'
import { financeTaskBackground, financeTaskRouteState, readFinanceTaskOrigin,
  type FinanceTaskOrigin } from './finance-task-navigation'
import { resolveFinanceDestination } from './finance-transition'

export type FinanceScreenAddress = {
  screenId: string; receiptId?: string; reportSourceId?: string; page?: number; pageSize?: number
  retailAccountId?: string; retailReceiptId?: string
  movementId?: string; scheduleId?: string; sourceId?: string; sourcePage?: number; invoiceId?: string
}
export type FinanceScreenPresentation = FinanceScreenAddress & {
  active: boolean; task?: FinanceTaskRoute
  open: (path: string, options?: NavigateOptions, triggerId?: string, dismiss?: boolean) => void
}
const originPath = (origin: FinanceTaskOrigin): string => {
  const query = new URLSearchParams()
  if (origin.invoiceId) query.set('invoice', origin.invoiceId)
  if (origin.receiptId) query.set('receipt', origin.receiptId)
  if (origin.reportSourceId) query.set('reportSource', origin.reportSourceId)
  if (origin.retailAccountId) query.set('retailAccount', origin.retailAccountId)
  if (origin.retailReceiptId) query.set('retailReceipt', origin.retailReceiptId)
  if (origin.movementId) query.set('movement', origin.movementId)
  if (origin.scheduleId) query.set('schedule', origin.scheduleId)
  if (origin.sourceId) query.set('source', origin.sourceId)
  if (origin.sourcePage !== undefined) query.set('sourcePage', String(origin.sourcePage + 1))
  if (origin.page !== undefined) query.set('page', String(origin.page + 1))
  if (origin.pageSize !== undefined) query.set('limit', String(origin.pageSize))
  return `/finance/${origin.screenId}${query.size ? `?${query}` : ''}`
}

/** Route state carries only the originating address. Dialog owns overlay/Back; the shell owns history. */
export const FinanceTaskPresentation = ({ address, render }: {
  address: FinanceScreenAddress; render: (props: FinanceScreenPresentation) => ReactNode
}) => {
  const location = useLocation()
  const navigate = useOpenRoute()
  const session = useFinanceMock()
  const generation = readTeamContentContext().generation
  const task = financeTaskRoutes[address.screenId]
  const background = financeTaskBackground(address.screenId, session, generation, location.state)
  const page = task ? { ...background,
    screenId: financeTaskHome(resolveFinanceDestination(background.screenId, session)),
    receiptId: background.receiptId ?? address.receiptId,
    reportSourceId: background.reportSourceId ?? address.reportSourceId,
    retailAccountId: background.retailAccountId ?? address.retailAccountId,
    retailReceiptId: background.retailReceiptId ?? address.retailReceiptId,
    movementId: background.movementId ?? address.movementId,
    scheduleId: background.scheduleId ?? address.scheduleId,
    invoiceId: background.invoiceId ?? address.invoiceId,
    sourceId: background.sourceId ?? address.sourceId,
    sourcePage: background.sourcePage ?? address.sourcePage } : address

  const open: FinanceScreenPresentation['open'] = (path, options, triggerId, dismiss = false) => {
    const origin = task ? background : { ...address, triggerId, epoch: session.epoch, generation }
    const destination = new URL(path, 'https://nessie.invalid').pathname.split('/')[2] ?? ''
    const state = financeTaskRouteState(destination, origin)
    // A nested task's Cancel returns to its authored parent task with the same page origin.
    const exit = Boolean(task && dismiss && !state)
    void navigate(exit ? originPath(origin) : path, {
      ...options, replace: Boolean(task) || options?.replace,
      state: state ?? (task ? { financeTaskFocus: origin } : options?.state),
    })
  }
  useLayoutEffect(() => {
    if (task) return
    const focus = readFinanceTaskOrigin({ financeTaskOrigin: location.state?.financeTaskFocus },
      session.epoch, generation)
    if (!focus?.triggerId || focus.screenId !== address.screenId) return
    let cancelled = false
    const frame = requestAnimationFrame(() => { void whenStackSettled().then(() => {
      if (cancelled) return
      const root = [...document.querySelectorAll(`[data-finance-screen="${CSS.escape(address.screenId)}"]`)]
        .find(element => !element.closest('[hidden], [inert]'))
      const id = CSS.escape(focus.triggerId!)
      const control = root?.querySelector<HTMLElement>(`[data-finance-node="${id}"], [data-page-header-action="${id}"]`)
      const target = control?.matches('button, a, input, select, textarea') ? control
        : control?.querySelector<HTMLElement>('button, a, input, select, textarea')
      target?.focus({ preventScroll: true })
    }) })
    return () => { cancelled = true; cancelAnimationFrame(frame) }
  }, [address.screenId, generation, location.state, session.epoch, task])
  return <>
    <div key={[page.screenId, page.receiptId, page.reportSourceId, page.retailAccountId,
      page.retailReceiptId, page.movementId, page.scheduleId, page.invoiceId, page.sourceId, page.sourcePage, session.epoch].join(':')}

      className="flex h-full min-h-0 min-w-0 flex-1 flex-col" inert={Boolean(task)}
      aria-hidden={task ? true : undefined} data-finance-background={task ? page.screenId : undefined}>
      {render({ ...page, active: !task, open })}
    </div>
    {task ? render({ ...address, active: true, task, open }) : null}
  </>
}
