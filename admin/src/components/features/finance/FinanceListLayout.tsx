import { createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { FinanceBusinessLine } from './entities/FinanceBusinessLine'

const Slot = createContext<HTMLDivElement | null>(null)

/** Keep the pager beside the scroller while its cursor and read lease belong to the table. */
export function FinanceListLayout({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  return <Slot.Provider value={slot}>
    <PageBody className="[overflow-wrap:anywhere]"><FinanceBusinessLine />{children}</PageBody>
    <PageFooter><div ref={setSlot} /></PageFooter>
  </Slot.Provider>
}

export function FinanceListFooter({ children }: { children: ReactNode }) {
  const slot = useContext(Slot)
  return slot && createPortal(children, slot)
}
