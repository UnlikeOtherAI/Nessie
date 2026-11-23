import { Suspense, type ReactNode } from 'react'
import { useLocation, useOutlet } from 'react-router-dom'
import { isReactNativeWebView } from '../../lib/native-shell'
import { useAppViewport } from '../../navigation/app-viewport'
import { useMobileLayout, useNativePhoneApp, useNavigationLayout } from '../../navigation/mobile-shell'
import { SeededRoute, useShellRoutes } from '../../navigation/SeededRoute'
import { SHELL_MAIN_ID, SkipToContentLink } from '../../navigation/SkipToContentLink'
import { AgentIdentityProvider } from '../../providers/AgentIdentityProvider'
import { ToastProvider } from '../../providers/ToastProvider'
import { PhoneNavigationViewport } from '../../layouts/admin-shell/PhoneNavigationViewport'
import { TransientMenuProvider } from '../../layouts/admin-shell/TransientMenuContext'
import { FamilyNativeMore } from './FamilyNativeMore'
import { FamilyRail } from './FamilyRail'
import { FamilyTabBar } from './FamilyTabBar'
import './family-shell.css'

/**
 * The frame every family screen sits in (docs/navigation/overview.md →
 * Family shell). `AdminShellLayout` keeps its session gate, section gate and
 * navigation providers and hands a family team straight to this route, so a
 * family gets none of the work chrome and a work team none of this.
 *
 * Wider than a phone: the rail beside the screen. On a phone: the screen and
 * the bottom tab bar (four sections and More); a native app draws its own
 * tab bar from the same published list. Either way the screen is the shared
 * navigation stack, so push, Back and cold starts behave as in the work shell.
 */
export const FamilyShellLayout = () => (
  // The family words load with the first family screen; nothing else waits.
  <Suspense fallback={null}>
    <FamilyFrame />
  </Suspense>
)

const FamilyFrame = () => {
  const outlet = useOutlet()
  const { pathname } = useLocation()
  const navigationLayout = useNavigationLayout()
  const mobileLayout = useMobileLayout()
  const nativePhoneApp = useNativePhoneApp()
  const routes = useShellRoutes(FamilyShellLayout)
  useAppViewport()
  const phoneLayout = navigationLayout === 'single'
  // A cold start seeds the screens beneath the landed route from the same table.
  const seed = (path: string): ReactNode => <SeededRoute pathname={path} routes={routes} />
  // The agent directory the work shell mounts too: a card in a chat names the helper that asks, not its id.
  return (
    <AgentIdentityProvider>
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
    </AgentIdentityProvider>
  )
}
