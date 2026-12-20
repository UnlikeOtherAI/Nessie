import type { DelegatedTicketOwner } from '@nessie/schemas'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { delegatedTicketName, delegatedTicketAccessibleName } from './delegated-ticket-presentation'
import { Popover } from '../overlays/Popover'

export { delegatedTicketName, delegatedTicketAccessibleName } from './delegated-ticket-presentation'

export const DelegatedTicketIdentity = ({ owner, children, label, interactive = true }: {
  owner: Pick<DelegatedTicketOwner, 'name'>
  children?: ReactNode
  label?: string
  /** Attachment file buttons already own the press; never nest a second button. */
  interactive?: boolean
}) => {
  const { t } = useTranslation('common')
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const descriptionId = useId()
  const name = delegatedTicketName(owner)
  const accessibleName = label ?? delegatedTicketAccessibleName(owner)
  if (!interactive) return (
    <span
      aria-label={children ? accessibleName : undefined}
      className={children ? 'relative inline-flex shrink-0' : undefined}
      data-testid="delegated-ticket-identity"
      role={children ? 'img' : undefined}
      title={children ? accessibleName : undefined}
    >
      {children ?? name}
    </span>
  )
  return <>
    <button aria-label={accessibleName} title={accessibleName} aria-expanded={open}
      aria-describedby={open ? descriptionId : undefined}
      className="relative inline-flex max-w-full items-center text-left text-inherit underline decoration-dotted"
      data-testid="delegated-ticket-identity" ref={anchor} type="button"
      onClick={(event) => { event.stopPropagation(); setOpen((value) => !value) }}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() }}>
      {children ?? name}
    </button>
    <Popover anchorRef={anchor} id={descriptionId} label={accessibleName} open={open} onClose={() => setOpen(false)}
      role="tooltip" className="max-w-[18rem] rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3">
      <p className="text-sm text-[color:var(--tx)]">{t('delegatedTicket.explanation', {
        name: owner.name ?? t('delegatedTicket.formerMember'),
      })}</p>
    </Popover>
  </>
}
