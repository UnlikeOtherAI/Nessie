import type { ButtonHTMLAttributes } from 'react'
import { FamButton } from '@nessie/family-ui'

/** The family's button, as `@nessie/family-ui` draws it; `family-button` is the name the pages place it by. */
export const FamilyButton = ({ className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: 'regular' | 'compact'
  tone?: 'primary' | 'strong' | 'quiet' | 'danger'
}) => <FamButton className={['family-button', className].filter(Boolean).join(' ')} {...rest} />
