import type { ButtonHTMLAttributes, Ref } from 'react'
import { Icon } from '../primitives/icons'

type FocusModeButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  checked: boolean
  label: string
  rail?: boolean
  caption?: string
  ref?: Ref<HTMLButtonElement>
}

/** The same Focus control in the rail and shared bars; its caller owns state. */
export const FocusModeButton = ({
  checked, label, caption = label, rail = false, className, ...props
}: FocusModeButtonProps) => (
  <button {...props} aria-label={label} aria-pressed={checked}
    className={className ?? (rail ? `admin-rail-btn ${checked ? 'active' : ''}` : `admin-page-action inline-flex h-[var(--page-header-action-height)] w-[var(--page-header-action-height)] items-center justify-center ${checked ? 'admin-page-action-selected' : 'admin-page-action-secondary'}`)}
    data-page-header-action={rail ? undefined : 'focus'} title={label} type="button">
    <span className={rail ? 'admin-rail-btn-icon' : undefined}><Icon filled={checked} name="moon" size={rail ? 'lg' : 'md'} /></span>
    {rail ? <span className="admin-rail-btn-label">{caption}</span> : null}
  </button>
)
