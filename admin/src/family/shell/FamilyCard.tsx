import type { ReactNode } from 'react'
import { FamSection } from '@nessie/family-ui'

/** A part of a family page under its heading: the design system's section. */
export const FamilyCard = ({ className, ...rest }: {
  action?: ReactNode
  children?: ReactNode
  className?: string
  title?: string
}) => <FamSection className={['family-card', className].filter(Boolean).join(' ')} {...rest} />
