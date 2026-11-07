import type { ReactNode } from 'react'
import type { ExecutorRecordResponse } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'

/** Presence stays attached to the computer's mark in the menu and monitor. */
export const ComputerStatusIcon = ({ children, status, variant = 'menu' }: {
  children?: ReactNode
  status: ExecutorRecordResponse['status']
  variant?: 'menu' | 'header'
}) => {
  const online = status === 'online' || status === 'draining'
  const header = variant === 'header'
  return (
    <span aria-hidden="true" className={`relative inline-flex shrink-0 items-center justify-center ${header ? 'h-5 w-5' : ''}`}>
      {children ?? <Icon name="computer" size="md" />}
      <span className={`absolute rounded-full ${header ? 'bottom-0 right-0 h-1.5 w-1.5' : '-bottom-0.5 -right-0.5 h-2 w-2'}`}
        data-computer-presence={online ? 'online' : 'offline'}
        style={{ background: online ? 'var(--success)' : 'var(--danger)',
          boxShadow: `0 0 0 ${header ? 1.5 : 2}px var(${header ? '--main' : '--sb'})` }} />
    </span>
  )
}
