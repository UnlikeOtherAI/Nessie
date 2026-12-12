import type { ComponentType, ReactNode } from 'react'
import { useLocation, useOutlet } from 'react-router-dom'
import { isReactNativeWebView } from '../../lib/native-shell'
import { useAppViewport } from '../../navigation/app-viewport'
import { useMobileLayout, useNativePhoneApp, useNavigationLayout } from '../../navigation/mobile-shell'
import { SeededRoute, useShellRoutes } from '../../navigation/SeededRoute'
import { SHELL_MAIN_ID, SkipToContentLink } from '../../navigation/SkipToContentLink'
import { ToastProvider } from '../../providers/ToastProvider'
import { PhoneNavigationViewport } from '../../layouts/admin-shell/PhoneNavigationViewport'
import { TransientMenuProvider } from '../../layouts/admin-shell/TransientMenuContext'
import { FamilyNativeMore } from './FamilyNativeMore'
import { FamilyRail } from './FamilyRail'
import { FamilyTabBar } from './FamilyTabBar'
import './family-shell.css'

export const FamilyShellFrame = ({ layoutComponent }: { layoutComponent: ComponentType }) => {
  const outlet = useOutlet()
  const { pathname } = useLocation()
  const navigationLayout = useNavigationLayout()
  const mobileLayout = useMobileLayout()
  const nativePhoneApp = useNativePhoneApp()
  const routes = useShellRoutes(layoutComponent)
  useAppViewport()
  const phoneLayout = navigationLayout === 'single'
  // A cold start seeds the screens beneath the landed route from the same table.
  const seed = (path: string): ReactNode => <SeededRoute pathname={path} routes={routes} />
  return (
    <ToastProvider>
      <TransientMenuProvider>
        <SkipToContentLink />
        <div className="family-frame" data-family-shell="" data-navigation={navigationLayout}>
          {mobileLayout ? null : <FamilyRail />}
          <main className="family-main" id={SHELL_MAIN_ID} tabIndex={-1}>
            <PhoneNavigationViewport layout={phoneLayout ? 'single' : 'split'} pathname={pathname} seed={seed}>
              {outlet}
            </PhoneNavigationViewport>
          </main>
          {mobileLayout && !isReactNativeWebView() ? <FamilyTabBar /> : null}
        </div>
        {nativePhoneApp ? <FamilyNativeMore /> : null}
      </TransientMenuProvider>
    </ToastProvider>
  )
}
