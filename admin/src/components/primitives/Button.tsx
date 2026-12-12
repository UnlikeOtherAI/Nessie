import { forwardRef, type ButtonHTMLAttributes } from 'react'

export type ButtonVariant = 'danger' | 'primary' | 'secondary'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  compact?: boolean
  loading?: boolean
  variant?: ButtonVariant
  wrap?: boolean
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  danger: 'admin-button-danger',
  primary: 'admin-button-primary',
  secondary: 'admin-button-secondary',
}

/**
 * Thin typed primitive over `.admin-button*`, preserving the unlayered button
 * contract in `styles.css` while removing duplicated class-name strings.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({
  className,
  compact = false,
  disabled,
  loading = false,
  type = 'button',
  variant = 'secondary',
  wrap = false,
  ...rest
}, ref) => (
  <button
    ref={ref}
    className={[
      'admin-button',
      VARIANT_CLASS[variant],
      compact ? 'admin-button-compact' : '',
      wrap ? 'admin-button-wrap' : '',
      className ?? '',
    ].filter(Boolean).join(' ')}
    disabled={Boolean(disabled || loading)}
    type={type}
    {...rest}
  />
))

Button.displayName = 'Button'
