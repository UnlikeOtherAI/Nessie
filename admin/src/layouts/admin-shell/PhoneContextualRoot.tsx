import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { getPhoneTabRootPath } from '../../navigation/phone-navigation'

const ROOT_TITLES: Record<string, string> = {
  '/finance': 'finance',
  '/channels': 'channels', '/comms': 'comms', '/admin': 'admin', '/settings': 'settings',
  '/knowledge-base': 'knowledge', '/projects': 'projects', '/dev': 'dev',
}

// Contextual lists are root screens on every single-column host.
export const PhoneContextualRoot = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation('common')
  const { pathname } = useLocation()
  const root = getPhoneTabRootPath(pathname) ?? pathname
  return (
    <div className="phone-contextual-root flex h-full min-w-0 flex-1 flex-col overflow-clip bg-[color:var(--main)] [&>aside]:w-full [&>aside]:border-r-0">
      <ScreenHeader title={t(`screenRoots.${ROOT_TITLES[root] ?? 'channels'}`)} />
      {children}
    </div>
  )
}
