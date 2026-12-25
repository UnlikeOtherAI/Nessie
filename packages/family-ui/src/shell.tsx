import type { ReactNode } from 'react'

/** One section in the tab bar or the sidebar. */
export const FamTab = ({ children, count = 0, current, icon, onOpen, spoken, ...rest }: {
  'aria-expanded'?: boolean
  'aria-haspopup'?: 'dialog'
  children: string
  /** What waits there. */
  count?: number
  current: boolean
  'data-family-section'?: string
  icon: ReactNode
  onOpen: () => void
  /** The name with what waits, for a screen reader. */
  spoken?: string
}) => (
  <button aria-current={current ? 'page' : undefined} aria-label={spoken} className="fam-tab" onClick={onOpen}
    type="button" {...rest}>
    {icon}
    <span className="fam-tab-word">{children}</span>
    {count > 0 ? <span aria-hidden="true" className="fam-tab-count">{count > 99 ? '99+' : count}</span> : null}
  </button>
)

export const FamTabBar = ({ children, label }: { children: ReactNode; label: string }) => (
  <nav aria-label={label} className="fam-tabs">{children}</nav>
)

/** The sections down the side of a larger screen, with the person at its foot. */
export const FamSidebar = ({ children, foot, label, mark, name }: {
  children: ReactNode
  foot?: ReactNode
  label: string
  /** The product's mark. */
  mark: ReactNode
  /** The family's name. */
  name: string
}) => (
  <nav aria-label={label} className="fam-sidebar">
    <p className="fam-sidebar-mark">{mark}<span>{name}</span></p>
    {children}
    {foot ? <div className="fam-sidebar-foot">{foot}</div> : null}
  </nav>
)
