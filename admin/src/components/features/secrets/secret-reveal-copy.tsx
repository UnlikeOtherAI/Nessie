import type { ButtonHTMLAttributes, ComponentType } from 'react'

import type { SignInCodeCopy } from '../../shared/SignInCodeFields'

/**
 * Every word the Show and Copy control says. The work interface gives it the
 * `settings` namespace's words and the family the Safe's, so one control
 * serves both (AGENTS.md → Rule zero, "Reuse the surface").
 */
export type SecretRevealCopy = {
  /** Visible labels. */
  show: string
  hide: string
  copy: string
  copied: string
  /** Accessible names, naming what is shown or copied. */
  showLabel: string
  hideLabel: string
  copyLabel: string
  /** Read out for the dots. */
  hiddenValue: string
  /** Under a shown value: it hides itself. */
  hidesItself: string
  copyFailed: string
  denied: string
  rateLimited: string
  failed: string
  verify: {
    title: string
    /** "To show this password, sign in again." */
    intro: string
    password: string
    confirm: string
    cancel: string
    wrongPassword: string
    wrongCode: string
    unavailable: string
    failed: string
    code: SignInCodeCopy
  }
}

/** The button the surrounding interface draws: the admin's or the family's. */
export type SecretRevealButton = ComponentType<ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'quiet' }>

export const AdminRevealButton: SecretRevealButton = ({ className, tone = 'quiet', type = 'button', ...rest }) => (
  <button
    className={['admin-button admin-button-compact', tone === 'primary' ? 'admin-button-primary' : 'admin-button-secondary',
      className].filter(Boolean).join(' ')}
    type={type}
    {...rest}
  />
)
