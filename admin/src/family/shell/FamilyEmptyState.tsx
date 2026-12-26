import type { ReactNode } from 'react'
import { FamEmpty } from '@nessie/family-ui'

/** Nothing here yet: an optional heading, one sentence and an optional way to start. */
export const FamilyEmptyState = ({ action, body, title }: {
  action?: ReactNode
  body: string
  title?: string
}) => <FamEmpty action={action} title={title}>{body}</FamEmpty>
