import type { ReactNode } from 'react'
import { HelpRail, HelpRailLayout, useHelpRail } from '../../shared/HelpRail'

/** Same Help contribution and automatic Chat owner as the other Nessie pages. */
export const FinanceHelpLayout = ({ children, help, screenId }: {
  children: ReactNode; help: ReactNode; screenId: string
}) => {
  const rail = useHelpRail(`finance-${screenId}`)
  return <HelpRailLayout onOpen={() => rail.setOpen(true)} onClose={() => rail.setOpen(false)}
    open={rail.open} wide={rail.wide}
    rail={<HelpRail id={`finance-${screenId}-help`} onClose={() => rail.setOpen(false)}>{help}</HelpRail>}>
    {children}
  </HelpRailLayout>
}
