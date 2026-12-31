import type { ReactNode } from 'react'
import { FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'

/** The shared search and error state for Members and the two add pickers. */
export const DetailsRosterFrame = ({
  children,
  className = 'grid min-w-0 grid-cols-1 gap-3',
  error,
  intro,
  onSearchChange,
  search,
  searchLabel,
  searchPlaceholder,
  subtext,
}: {
  children: ReactNode
  className?: string
  error?: string
  intro?: ReactNode
  onSearchChange: (value: string) => void
  search: string
  searchLabel: string
  searchPlaceholder: string
  subtext?: ReactNode
}) => (
  <div className={className}>
    {intro}
    <Input
      aria-label={searchLabel}
      onChange={(event) => onSearchChange(event.target.value)}
      placeholder={searchPlaceholder}
      value={search}
    />
    {subtext}
    <FormError>{error}</FormError>
    {children}
  </div>
)
