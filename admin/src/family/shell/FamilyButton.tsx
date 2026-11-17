import type { ButtonHTMLAttributes } from 'react'

/**
 * The family's chunky rounded button. `primary` is the blue one with its
 * pressed edge; `quiet` is the outlined one beside it.
 */
export const FamilyButton = ({ className, tone = 'primary', type = 'button', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'quiet' }) => (
  <button
    className={['family-button', className].filter(Boolean).join(' ')}
    data-tone={tone}
    type={type}
    {...rest}
  />
)
