import { useCallback, useLayoutEffect, type ComponentType, type ReactNode } from 'react'
import { useLocation, useOutlet } from 'react-router-dom'
import { isReactNativeWebView } from '../../lib/native-shell'
import { NativePhoneChat, NativePhoneDestination } from '../../layouts/admin-shell/NativePhoneChat'
import { PersonPictureContext } from '../../components/shared/person-picture'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAppViewport } from '../../navigation/app-viewport'
import { useMobileLayout, useNativePhoneApp, useNavigationLayout } from '../../navigation/mobile-shell'
import { SeededRoute, useShellRoutes } from '../../navigation/SeededRoute'
import { SHELL_MAIN_ID, SkipToContentLink } from '../../navigation/SkipToContentLink'
import { ToastProvider } from '../../providers/ToastProvider'
import { PhoneNavigationViewport } from '../../layouts/admin-shell/PhoneNavigationViewport'
import { TransientMenuProvider } from '../../layouts/admin-shell/TransientMenuContext'
import { FamilyNativeMore } from './FamilyNativeMore'
import { drawFamilyPerson } from './FamilyPersonPicture'
import { FamilyRail } from './FamilyRail'
import { FamilyTabBar } from './FamilyTabBar'
import { useFamilyNativeScreen } from './useFamilyNativeScreen'
import { useFamilyNavigation } from './useFamilyNavigation'
import './family-shell.css'

export const FamilyShellFrame = ({ layoutComponent }: { layoutComponent: ComponentType }) => {
  const outlet = useOutlet()
  const { pathname } = useLocation()
  const navigationLayout = useNavigationLayout()
  const mobileLayout = useMobileLayout()
  const nativePhoneApp = useNativePhoneApp()
  const routes = useShellRoutes(layoutComponent)
  const { presentation } = useFamilyNavigation()
  useAppViewport()
  // The person's presentation, where the family tokens read it: on the root,
  // so a dialog or a sheet drawn outside this frame is sized the same.
  useLayoutEffect(() => {
    document.documentElement.dataset.familyView = presentation
    return () => { delete document.documentElement.dataset.familyView }
  }, [presentation])
  const phoneLayout = navigationLayout === 'single'
  const nativeScreen = useFamilyNativeScreen(phoneLayout)
  const { logout } = useAuthSession()
  const openRoute = useOpenRoute()
  // A native screen's "Sign out" ends the session here, where it lives, as Me's own button does.
  const signOut = useCallback(() => {
    void logout().then((outcome) => openRoute(outcome === 'switched' ? '/' : '/login', { replace: true }))
  }, [logout, openRoute])
  // A cold start seeds the screens beneath the landed route from the same table.
  const seed = (path: string): ReactNode => <SeededRoute pathname={path} routes={routes} />
  return (
    <PersonPictureContext.Provider value={drawFamilyPerson}><ToastProvider>
      <TransientMenuProvider>
        {/* An installed app is told where the page stands, and handed the screens its build draws itself. */}
        {isReactNativeWebView() ? <NativePhoneDestination kind={nativeScreen.shown ? 'chat' : 'web'} /> : null}
        {nativeScreen.shown ? (
          <NativePhoneChat logout={signOut} path={nativeScreen.address}
            onAndroidPage={nativeScreen.android ? nativeScreen.setPainted : undefined} />
        ) : null}
        <SkipToContentLink />
        <div className="family-frame" data-family-shell="" data-family-view={presentation}
          data-navigation={navigationLayout}>
          {mobileLayout ? null : <FamilyRail />}
          <main className="family-main" id={SHELL_MAIN_ID} tabIndex={-1}>
            {nativeScreen.alone ? null : (
              <PhoneNavigationViewport frozen={nativeScreen.frozen} layout={phoneLayout ? 'single' : 'split'}
                pathname={pathname} seed={seed}>
                {outlet}
              </PhoneNavigationViewport>
            )}
          </main>
          {mobileLayout && !isReactNativeWebView() ? <FamilyTabBar /> : null}
        </div>
        {nativePhoneApp ? <FamilyNativeMore /> : null}
      </TransientMenuProvider>
    </ToastProvider></PersonPictureContext.Provider>
  )
}
