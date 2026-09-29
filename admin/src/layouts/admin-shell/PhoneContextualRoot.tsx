import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useNativeScreenBar } from '../../navigation/mobile-shell'
import { getPhoneTabRootPath } from '../../navigation/phone-navigation'

const ROOT_TITLES: Record<string, string> = {
  '/channels': 'channels', '/comms': 'comms', '/admin': 'admin', '/settings': 'settings',
  '/knowledge-base': 'knowledge', '/projects': 'projects',
}

// Contextual lists are root screens. The phone browser keeps its existing
// home header until the shared web item renderer lands in the next tranche.
export const PhoneContextualRoot = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation('common')
  const { pathname } = useLocation()
  const nativeBar = useNativeScreenBar()
  const root = getPhoneTabRootPath(pathname) ?? pathname
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-clip bg-[color:var(--main)] [&>aside]:w-full [&>aside]:border-r-0">
      {nativeBar ? <ScreenHeader title={t(`screenRoots.${ROOT_TITLES[root] ?? 'channels'}`)} /> : null}
      {children}
    </div>
  )
}
