import type { ReactNode } from 'react'
import type { ExecutorRecordResponse } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'

/** Presence stays attached to the computer's mark in the menu and monitor. */
export const ComputerStatusIcon = ({ children, status }: {
  children?: ReactNode
  status: ExecutorRecordResponse['status']
}) => {
  const online = status === 'online' || status === 'draining'
  return (
    <span aria-hidden="true" className="relative inline-flex shrink-0 items-center justify-center">
      {children ?? <Icon name="computer" size="md" />}
      <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[color:var(--bg)]"
        data-computer-presence={online ? 'online' : 'offline'}
        style={{ background: online ? 'var(--success)' : 'var(--danger)' }} />
    </span>
  )
}
