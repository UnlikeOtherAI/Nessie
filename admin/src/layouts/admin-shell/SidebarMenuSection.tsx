import type { ReactNode } from 'react'
import { SidebarTreeSectionHeader } from '../../components/primitives/SidebarTree'

export { useCookieBackedSidebarSections } from './useCookieBackedSidebarSections'

type SidebarMenuSectionProps = {
  action?: ReactNode
  children: ReactNode
  className?: string
  id: string
  isCollapsed: boolean
  onToggle: () => void
  title: string
  titleIcon?: ReactNode
}

export const SidebarMenuSection = ({
  action,
  children,
  className,
  id,
  isCollapsed,
  onToggle,
  title,
  titleIcon,
}: SidebarMenuSectionProps) => (
  <div className={className}>
    <SidebarTreeSectionHeader action={action} collapsed={isCollapsed} controls={id} onToggle={onToggle}>
      {titleIcon}
      <span className="sidebar-menu-section-title">{title}</span>
    </SidebarTreeSectionHeader>
    {!isCollapsed ? <div id={id}>{children}</div> : null}
  </div>
)
