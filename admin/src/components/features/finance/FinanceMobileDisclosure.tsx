import type { ReactNode } from 'react'
import { useMobileLayout } from '../../../navigation/mobile-shell'
import { Disclosure } from '../../shared/Disclosure'

/** Keep the applied selection in view when the phone's controls are folded. */
export function FinanceMobileDisclosure({ label, detail, children }: {
  label: string
  detail?: string
  children: ReactNode
}) {
  const mobile = useMobileLayout()
  if (!mobile) return <>{children}</>
  return <Disclosure label={<span className="flex min-h-11 flex-col justify-center [overflow-wrap:anywhere]">
    {label}
    {detail && <span className="text-sm font-normal text-[color:var(--tx2)]">{detail}</span>}
  </span>}>{children}</Disclosure>
}
